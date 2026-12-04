/**
 * The editor: owns the canvas, the render loop, pointer and keyboard input and tool logic, and
 * emits events the UI listens to. It never imports UI code. Spec section 3.
 */
import {
	AddPanelCommand,
	AddPoseCommand,
	AddSketchCommand,
	AddTextCommand,
	AddImageCommand,
	AddLayerCommand,
	BubbleTailCommand,
	ChangeVariationCommand,
	ClipIntoCommand,
	CompositeCommand,
	DuplicateCommand,
	LockCommand,
	PanelVerticesCommand,
	PoseJointCommand,
	RearrangeCommand,
	type RearrangeMode,
	RemoveLayerCommand,
	RenameCommand,
	SetDataCommand,
	SketchStrokesCommand,
	SplitPanelCommand,
	type TailState,
	TransformCommand,
	UnclipCommand,
	VisibilityCommand,
	tailStateOf
} from './commands';
import {
	BUBBLE_FONTS,
	CHROME,
	DOUBLE_TAP_MS,
	DOUBLE_TAP_PX,
	MIN_LAYER_SIDE,
	PAGE_MARGIN,
	WHEEL_PAN_FACTOR,
	WHEEL_ZOOM_IN,
	WHEEL_ZOOM_OUT,
	ZOOM_ANIMATION_MS,
	ZOOM_MAX,
	ZOOM_MIN,
	ZOOM_STEPS,
	TOUCH_GRAB_SLOP,
	TOUCH_MAX_DPR
} from './constants';
import { Emitter, type EditorEvent, type Listener, type Notice } from './events';
import {
	coverFit,
	fitView,
	hitOrder,
	hitsLayer,
	parentSpaceMatrix,
	screenToWorld,
	worldBounds,
	worldCenter,
	worldCorners,
	worldDeltaToParent,
	worldMatrix,
	worldRotation,
	worldScaleOf,
	worldToLocal,
	worldToScreen,
	zoomAt
} from './geometry';
import { type Handle, hitHandle } from './handles';
import type { Bitmap, EditorHost, FaceDetector, ImageSource, SceneOptions } from './host';
import {
	type Layer,
	cloneData,
	cloneLayer,
	cloneTransform,
	createImageLayer,
	createPanel,
	createPoseLayer,
	createSketchLayer,
	createTextLayer
} from './layers';
import { clamp, dist, easeOutCubic, matApply, matInvert, normalizeRect, rotate } from './math';
import {
	type PanelSnapshot,
	type SplitDirection,
	buildPresetPanels,
	dragPanelCorner,
	dragPanelEdge,
	restorePanel,
	snapshotPanel
} from './panels';
import { renderScene } from './render';
import { EditorState } from './state';
import { aimPinnedTails } from './tails';
import { fitTextLayer, tailFromPointer } from './text';
import {
	TOOL_ORDER,
	type GenerationParams,
	type ImageLayerData,
	type MaskParams,
	type PanelLayerData,
	type PanelSide,
	type PoseBody,
	type Rect,
	type Size,
	type SketchBrush,
	type TextLayerData,
	type Tool,
	type Transform,
	type Vec,
	type ViewTransform,
	type WorkspaceDoc
} from './types';

const PANEL_SIDES: PanelSide[] = ['top', 'right', 'bottom', 'left'];

/** Text fields that change how big a bubble needs to be. */
const TEXT_SIZING_FIELDS = new Set<string>([
	'text',
	'fontSize',
	'fontName',
	'fontBold',
	'fontItalic',
	'backgroundType',
	'bubbleStyle',
	'backgroundPaddingHorizontal',
	'backgroundPaddingVertical',
	'textPaddingHorizontal',
	'textPaddingVertical',
	'hasTail',
	'tailLength',
	'tailAngle',
	'wobbleAmplitude',
	'vertical',
	'characterSpacing',
	'lineSpacing'
]);

type Drag =
	| { kind: 'pan'; start: Vec; view: ViewTransform }
	| { kind: 'move'; layer: Layer; startWorld: Vec; before: Transform; moved: boolean }
	| { kind: 'resize'; layer: Layer; handle: Handle; before: Transform; fontBefore: number; poseBefore: PoseBody | null }
	| { kind: 'rotate'; layer: Layer; before: Transform }
	| { kind: 'panel'; panel: Layer<PanelLayerData>; handle: Handle; startWorld: Vec; before: PanelSnapshot[]; moved: boolean }
	| { kind: 'tail'; layer: Layer<TextLayerData>; before: TailState }
	| { kind: 'joint'; layer: Layer; index: number; before: PoseBody }
	| { kind: 'marquee'; startWorld: Vec }
	| { kind: 'place-panel'; startWorld: Vec; moved: boolean }
	| { kind: 'mask'; layer: Layer<ImageLayerData>; before: MaskParams | undefined; last: Vec; erase: boolean }
	| { kind: 'sketch'; layer: Layer; before: SketchBrush[]; erase: boolean }
	| { kind: 'pinch'; startDist: number; startMid: Vec; view: ViewTransform };

export interface EditorOptions {
	images: ImageSource;
	faces?: FaceDetector | null;
	/** Canvas background behind the page. */
	background?: string;
}

export class Editor implements EditorHost {
	readonly emitter = new Emitter();
	readonly state: EditorState;
	readonly images: ImageSource;
	faces: FaceDetector | null;

	tool: Tool = 'MOVE';
	canvas: HTMLCanvasElement | null = null;
	/** A layout being previewed in place of the page content. Input is suppressed while set. */
	previewRoot: Layer | null = null;
	previewPresetId: number | null = null;
	background: string;
	/** True on touch-first devices: fewer tools, lower frame rate. */
	coarse = false;

	private ctx: CanvasRenderingContext2D | null = null;
	private raf = 0;
	private lastPaint = 0;
	private dirty = true;
	private cssWidth = 1;
	private cssHeight = 1;
	private dpr = 1;
	private drag: Drag | null = null;
	private spaceHeld = false;
	private pointers = new Map<number, Vec>();
	private lastDown: { at: number; pos: Vec } | null = null;
	private cursor: Vec | null = null;
	private guides: { x: number | null; y: number | null } = { x: null, y: null };
	private zoomAnim: { from: ViewTransform; to: ViewTransform; start: number } | null = null;
	private lastDataEdit: { cmd: SetDataCommand; at: number } | null = null;
	private clipboard: Layer | null = null;
	private unsubs: (() => void)[] = [];
	private resizeObserver: ResizeObserver | null = null;
	private hasFittedView = false;

	constructor(opts: EditorOptions) {
		this.images = opts.images;
		this.faces = opts.faces ?? null;
		this.background = opts.background ?? '#141b20';
		this.state = new EditorState(this.emitter);
		this.unsubs.push(this.emitter.on('*', () => (this.dirty = true)));
		this.unsubs.push(this.images.onLoad(() => (this.dirty = true)));
	}

	/* ================= lifecycle ================= */

	attach(canvas: HTMLCanvasElement): void {
		this.detach();
		this.canvas = canvas;
		this.ctx = canvas.getContext('2d');
		this.coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
		if (this.coarse) this.state.settings.fps = Math.min(this.state.settings.fps, 30);
		if (typeof innerWidth !== 'undefined' && innerWidth < 640) this.state.settings.lockNewPanels = true;
		canvas.style.touchAction = 'none';

		const on = <K extends keyof HTMLElementEventMap>(
			target: HTMLElement | Window,
			type: K | string,
			fn: (e: any) => void,
			options?: AddEventListenerOptions
		) => {
			target.addEventListener(type, fn as EventListener, options);
			this.unsubs.push(() => target.removeEventListener(type, fn as EventListener, options));
		};
		on(canvas, 'pointerdown', this.onPointerDown);
		on(canvas, 'pointermove', this.onPointerMove);
		on(canvas, 'pointerup', this.onPointerUp);
		on(canvas, 'pointercancel', this.onPointerUp);
		on(canvas, 'pointerleave', () => {
			this.cursor = null;
			this.dirty = true;
		});
		on(canvas, 'wheel', this.onWheel, { passive: false });
		on(canvas, 'contextmenu', this.onContextMenu);
		on(window, 'keydown', this.onKeyDown);
		on(window, 'keyup', this.onKeyUp);
		on(window, 'blur', () => (this.spaceHeld = false));

		// Load the bubble fonts up front so the first bubble is measured with its real font, and
		// repaint once they arrive (text drawn before that used a fallback font).
		if (typeof document !== 'undefined' && document.fonts) {
			for (const font of BUBBLE_FONTS) {
				void document.fonts.load(`16px "${font}"`).catch(() => undefined);
				void document.fonts.load(`bold 16px "${font}"`).catch(() => undefined);
			}
			const repaint = () => (this.dirty = true);
			document.fonts.addEventListener('loadingdone', repaint);
			this.unsubs.push(() => document.fonts.removeEventListener('loadingdone', repaint));
		}

		this.resizeObserver = new ResizeObserver(() => this.resize());
		this.resizeObserver.observe(canvas);
		this.resize();
		this.raf = requestAnimationFrame(this.tick);
	}

	detach(): void {
		if (this.raf) cancelAnimationFrame(this.raf);
		this.raf = 0;
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		// Keep the two listeners registered in the constructor (indices 0 and 1).
		for (const u of this.unsubs.splice(2)) u();
		this.canvas = null;
		this.ctx = null;
		this.drag = null;
		this.pointers.clear();
	}

	destroy(): void {
		this.detach();
		for (const u of this.unsubs.splice(0)) u();
		this.emitter.clear();
	}

	/** Re-reads the canvas size and the device pixel ratio. */
	resize(): void {
		const c = this.canvas;
		if (!c) return;
		const rect = c.getBoundingClientRect();
		this.cssWidth = Math.max(1, rect.width);
		this.cssHeight = Math.max(1, rect.height);
		const ratio = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;
		// Phones report 3 or more. Past 2 the page looks no sharper but every frame costs twice as much.
		this.dpr = this.coarse ? Math.min(ratio, TOUCH_MAX_DPR) : ratio;
		const w = Math.ceil(this.cssWidth * this.dpr);
		const h = Math.ceil(this.cssHeight * this.dpr);
		if (c.width !== w) c.width = w;
		if (c.height !== h) c.height = h;
		if (!this.hasFittedView && rect.width > 1) {
			this.hasFittedView = true;
			this.fitPage(false);
		}
		this.dirty = true;
		this.emit('VIEW_CHANGED');
	}

	/* ================= events ================= */

	on(event: EditorEvent | '*', fn: Listener): () => void {
		return this.emitter.on(event, fn);
	}
	emit(event: EditorEvent, payload?: unknown): void {
		this.emitter.emit(event, payload);
	}
	notify(notice: Notice): void {
		this.emit('NOTICE', notice);
	}
	invalidate(): void {
		this.dirty = true;
	}
	aimPinnedTails(): void {
		if (aimPinnedTails(this.state.root)) this.dirty = true;
	}

	/* ================= document ================= */

	load(doc: WorkspaceDoc): void {
		this.state.load(doc);
		this.hasFittedView = false;
		this.lastDataEdit = null;
		for (const l of this.state.root.walk()) if (l.isText()) l.textRuntime!.userResized = true;
		if (this.canvas) this.resize();
	}
	toDoc(): WorkspaceDoc {
		return this.state.toDoc();
	}

	get selected(): Layer | null {
		return this.state.selected;
	}

	select(id: string | null, announce = true): void {
		this.state.select(id);
		const l = this.state.selected;
		if (l && announce) {
			this.emit('CLICKED_ON_LAYER', { id: l.id, type: l.type });
			this.emit('SHOW_LAYER_OPTIONS', { id: l.id });
		}
		this.dirty = true;
	}

	/* ================= render loop ================= */

	private tick = (now: number): void => {
		this.raf = requestAnimationFrame(this.tick);
		const interval = 1000 / Math.max(1, this.state.settings.fps);
		if (now - this.lastPaint < interval - 1) return;
		if (this.zoomAnim) this.stepZoom(now);
		if (!this.dirty && !this.isBusy()) return;
		this.lastPaint = now;
		this.dirty = false;
		this.paint(now);
	};

	/** Something on the page is loading or generating, so overlays are animating. */
	private isBusy(): boolean {
		for (const l of this.state.root.walk()) if (l.runtime && l.runtime.status !== 'idle' && l.runtime.status !== 'error') return true;
		return false;
	}

	private paint(now: number): void {
		const ctx = this.ctx;
		if (!ctx) return;
		const view = this.state.view;
		const brushTool = this.tool === 'BRUSH' || this.tool === 'ERASER' || this.tool === 'MULTIPEN';
		const opts: SceneOptions = {
			images: this.images,
			showUi: true,
			selectedId: this.previewRoot ? null : this.state.selectedId,
			zoom: view.zoom,
			tool: this.tool,
			now,
			width: this.cssWidth,
			height: this.cssHeight,
			dpr: this.dpr,
			marquee: this.state.marquee,
			brushCursor:
				brushTool && this.cursor
					? {
							at: this.cursor,
							radius: this.state.settings.brushSize * view.zoom,
							color: this.tool === 'ERASER' ? '#ffffff' : this.state.settings.brushColor
						}
					: null,
			previewRoot: this.previewRoot,
			background: this.background
		};
		renderScene(ctx, this.state, opts);
		this.paintGuides(ctx);
	}

	private paintGuides(ctx: CanvasRenderingContext2D): void {
		if (this.guides.x === null && this.guides.y === null) return;
		const view = this.state.view;
		ctx.save();
		ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
		ctx.strokeStyle = '#f43f5e';
		ctx.lineWidth = 1;
		ctx.setLineDash([4, 4]);
		ctx.beginPath();
		if (this.guides.x !== null) {
			const x = Math.round(this.guides.x * view.zoom + view.x) + 0.5;
			ctx.moveTo(x, 0);
			ctx.lineTo(x, this.cssHeight);
		}
		if (this.guides.y !== null) {
			const y = Math.round(this.guides.y * view.zoom + view.y) + 0.5;
			ctx.moveTo(0, y);
			ctx.lineTo(this.cssWidth, y);
		}
		ctx.stroke();
		ctx.restore();
	}

	/* ================= view ================= */

	get zoom(): number {
		return this.state.view.zoom;
	}
	get viewportSize(): Size {
		return { width: this.cssWidth, height: this.cssHeight };
	}

	toWorld(screen: Vec): Vec {
		return screenToWorld(this.state.view, screen);
	}
	toScreen(world: Vec): Vec {
		return worldToScreen(this.state.view, world);
	}

	/** Bounding box of a layer in canvas CSS pixels (for floating menus). */
	layerScreenBounds(id: string): Rect | null {
		const layer = this.state.find(id);
		if (!layer) return null;
		const b = worldBounds(layer);
		const a = this.toScreen({ x: b.x, y: b.y });
		return { x: a.x, y: a.y, width: b.width * this.zoom, height: b.height * this.zoom };
	}

	private setView(v: ViewTransform): void {
		this.state.view = { x: v.x, y: v.y, zoom: clamp(v.zoom, ZOOM_MIN, ZOOM_MAX) };
		this.emit('VIEW_CHANGED');
	}

	private animateView(to: ViewTransform): void {
		this.zoomAnim = { from: { ...this.state.view }, to, start: performance.now() };
		this.dirty = true;
	}

	private stepZoom(now: number): void {
		const a = this.zoomAnim!;
		const t = clamp((now - a.start) / ZOOM_ANIMATION_MS, 0, 1);
		const e = easeOutCubic(t);
		this.setView({
			x: a.from.x + (a.to.x - a.from.x) * e,
			y: a.from.y + (a.to.y - a.from.y) * e,
			zoom: a.from.zoom + (a.to.zoom - a.from.zoom) * e
		});
		if (t >= 1) this.zoomAnim = null;
	}

	/** Zooms to an exact level about the middle of the viewport. */
	zoomTo(zoom: number, animated = true): void {
		const centre = { x: this.cssWidth / 2, y: this.cssHeight / 2 };
		const target = zoomAt(this.state.view, centre, clamp(zoom, ZOOM_MIN, ZOOM_MAX));
		if (animated) this.animateView(target);
		else this.setView(target);
	}
	zoomIn(): void {
		const z = this.zoomAnim?.to.zoom ?? this.zoom;
		this.zoomTo(ZOOM_STEPS.find((s) => s > z + 1e-6) ?? ZOOM_MAX);
	}
	zoomOut(): void {
		const z = this.zoomAnim?.to.zoom ?? this.zoom;
		this.zoomTo([...ZOOM_STEPS].reverse().find((s) => s < z - 1e-6) ?? ZOOM_STEPS[0]);
	}
	/** Fits the page (or all content on an infinite canvas) in the viewport. */
	fitPage(animated = true): void {
		const target = fitView(this.state.contentBounds(), this.cssWidth, this.cssHeight, this.cssWidth < 640 ? 16 : 56);
		if (animated) this.animateView(target);
		else this.setView(target);
	}
	centerView(): void {
		this.fitPage(true);
	}

	/* ================= tools ================= */

	setTool(tool: Tool): void {
		if (this.tool === tool) return;
		this.tool = tool;
		this.updateCursor(null);
		this.emit('TOOL_CHANGED', { tool });
	}

	setBrushSize(size: number): void {
		this.state.settings.brushSize = clamp(Math.round(size), 1, 100);
		this.emit('BRUSH_SIZE_CHANGED', { size: this.state.settings.brushSize });
	}

	updateSettings(patch: Partial<EditorState['settings']>): void {
		Object.assign(this.state.settings, patch);
		this.emit('SETTINGS_CHANGED');
	}

	clearMarquee(): void {
		if (!this.state.marquee) return;
		this.state.marquee = null;
		this.emit('SELECTION_MARQUEE_CHANGED', { marquee: null });
	}

	/* ================= history ================= */

	undo(): void {
		this.lastDataEdit = null;
		if (this.state.undo()) this.afterHistoryJump();
	}
	redo(): void {
		this.lastDataEdit = null;
		if (this.state.redo()) this.afterHistoryJump();
	}
	private afterHistoryJump(): void {
		this.aimPinnedTails();
		const l = this.state.selected;
		if (l) this.emit('EDIT_LAYER', { id: l.id });
	}

	/* ================= layer operations ================= */

	deleteLayer(id: string | null = this.state.selectedId): void {
		const l = this.state.find(id);
		if (!l) return;
		this.state.execute(new RemoveLayerCommand(l.id));
		if (l.isPanel() && l.data.position !== -1) this.state.renumberPanels();
		this.emit('CLICKED_NOTHING');
	}

	duplicateLayer(id: string | null = this.state.selectedId): string | null {
		const l = this.state.find(id);
		if (!l) return null;
		const cmd = new DuplicateCommand(l.id);
		this.state.execute(cmd);
		if (cmd.copyId) this.select(cmd.copyId);
		return cmd.copyId;
	}

	rearrange(mode: RearrangeMode, id: string | null = this.state.selectedId): void {
		if (this.state.find(id)) this.state.execute(new RearrangeCommand(id!, mode));
	}

	setVisible(id: string, visible: boolean): void {
		if (this.state.find(id)) this.state.execute(new VisibilityCommand(id, visible));
	}
	setLocked(id: string, locked: boolean): void {
		if (this.state.find(id)) this.state.execute(new LockCommand(id, locked));
	}
	rename(id: string, name: string): void {
		const l = this.state.find(id);
		const next = name.trim().slice(0, 80);
		if (l && next && next !== l.name) this.state.execute(new RenameCommand(id, l.name, next));
	}

	/** Scales the selected layer about its centre (Ctrl + minus / equals). */
	scaleLayer(factor: number, id: string | null = this.state.selectedId): void {
		const l = this.state.find(id);
		if (!l || l.locked || l.isPanel() || l.isGroup()) return;
		const before = cloneTransform(l.transform);
		const w = Math.max(MIN_LAYER_SIDE, l.width * factor);
		const h = Math.max(MIN_LAYER_SIDE, l.height * factor);
		const after: Transform = {
			x: l.transform.x + (l.width - w) / 2,
			y: l.transform.y + (l.height - h) / 2,
			size: { width: w, height: h },
			rotation: l.transform.rotation
		};
		const font = l.isText() ? { before: l.data.fontSize, after: l.data.fontSize * factor } : undefined;
		if (l.isText()) l.textRuntime!.userResized = true;
		this.state.execute(new TransformCommand(l.id, before, after, font));
		this.emit('ENDED_RESIZE_LAYER', { id: l.id });
	}

	nudge(dx: number, dy: number): void {
		const l = this.state.selected;
		if (!l || l.locked) return;
		const before = cloneTransform(l.transform);
		const d = worldDeltaToParent(l, { x: dx, y: dy });
		const after = cloneTransform(before);
		after.x += d.x;
		after.y += d.y;
		this.state.execute(new TransformCommand(l.id, before, after));
		if (l.isPanel()) this.state.refreshNeighbours();
		this.aimPinnedTails();
	}

	clipInto(layerId: string, hostId: string): void {
		this.state.execute(new ClipIntoCommand(layerId, hostId));
	}
	unclip(layerId: string | null = this.state.selectedId): void {
		const l = this.state.find(layerId);
		if (l?.clipped) this.state.execute(new UnclipCommand(l.id));
	}

	copy(): void {
		const l = this.state.selected;
		if (l) this.clipboard = cloneLayer(l, false);
	}
	paste(): void {
		if (!this.clipboard) return;
		const copy = cloneLayer(this.clipboard, true);
		copy.transform.x += 30;
		copy.transform.y += 30;
		this.clipboard = cloneLayer(copy, false);
		if (copy.isPanel()) copy.data.position = -1;
		const host = this.state.selected;
		const intoPanel = host?.isPanel() && !copy.isPanel() ? host.id : undefined;
		this.state.execute(new AddLayerCommand(copy, { containerId: intoPanel, clipped: !!intoPanel }));
		this.select(copy.id);
	}

	/**
	 * Changes fields of a layer's data as one undo step. Rapid edits of the same fields (a slider
	 * drag, typing) fold into the previous step. Text layers are re-fitted to their text unless the
	 * user sized them by hand.
	 */
	updateLayerData(id: string, patch: Record<string, unknown>, label = 'Edit layer'): void {
		const layer = this.state.find(id);
		if (!layer || !layer.data) return;
		// Turning the tail by hand unpins it from its face.
		if (layer.isText() && 'tailAngle' in patch && !('pinToFace' in patch) && layer.data.pinToFace) patch = { ...patch, pinToFace: false };
		const keys = Object.keys(patch);
		if (!keys.length) return;
		const data = layer.data as Record<string, unknown>;
		const before: Record<string, unknown> = {};
		for (const k of keys) before[k] = cloneData(data[k]);
		const transformBefore = cloneTransform(layer.transform);

		const now = Date.now();
		const last = this.lastDataEdit;
		const fold =
			last &&
			now - last.at < 1200 &&
			last.cmd.sameTarget(id, keys) &&
			this.state.history.undoStack[this.state.history.undoStack.length - 1] === last.cmd;

		for (const k of keys) {
			if (patch[k] === undefined) delete data[k];
			else data[k] = cloneData(patch[k]);
		}
		if (layer.isText() && keys.some((k) => TEXT_SIZING_FIELDS.has(k))) fitTextLayer(layer);
		layer.touch();
		const transformAfter = cloneTransform(layer.transform);

		if (fold) {
			last!.cmd.absorb(patch, transformAfter);
			last!.at = now;
			this.state.changed();
		} else {
			const cmd = new SetDataCommand(id, before, patch, { before: transformBefore, after: transformAfter }, label);
			this.state.record(cmd);
			this.lastDataEdit = { cmd, at: now };
		}
		if (layer.isText() && layer.data.pinToFace) this.aimPinnedTails();
		this.emit('EDIT_LAYER', { id });
	}

	/* ----- adding things ----- */

	private viewCentreWorld(): Vec {
		return this.toWorld({ x: this.cssWidth / 2, y: this.cssHeight / 2 });
	}

	/** Topmost panel under a world point. */
	panelAt(world: Vec): Layer<PanelLayerData> | null {
		for (const l of hitOrder(this.state.root)) if (l.isPanel() && hitsLayer(l, world, null, 0)) return l;
		return null;
	}

	addPanel(size: Size = this.state.settings.panelToolSize, centre: Vec = this.viewCentreWorld()): string {
		const panel = createPanel(centre.x - size.width / 2, centre.y - size.height / 2, size.width, size.height);
		panel.locked = this.state.settings.lockNewPanels;
		panel.data.position = 0;
		this.state.execute(new AddPanelCommand(panel));
		this.state.renumberPanels();
		panel.name = `Panel ${panel.data.position}`;
		this.select(panel.id);
		return panel.id;
	}

	/** Index in a panel's clipped layers that sits just below its first text layer. */
	static indexBelowText(host: Layer): number {
		const i = host.clippedLayers.findIndex((l) => l.type === 'TEXT');
		return i === -1 ? host.clippedLayers.length : i;
	}

	addText(at: Vec = this.viewCentreWorld(), patch: Partial<TextLayerData> = {}, panelId?: string): string {
		const s = this.state.settings;
		const layer = createTextLayer(0, 0, {
			backgroundType: s.textToolBackground,
			bubbleStyle: s.textToolBubbleStyle,
			...patch
		});
		fitTextLayer(layer, { force: true });
		const panel = panelId ? this.state.find(panelId) : this.panelAt(at);
		if (panel?.isPanel()) {
			const local = worldToLocal(panel, at);
			layer.transform.x = local.x - layer.width / 2;
			layer.transform.y = local.y - layer.height / 2;
			this.state.execute(new AddTextCommand(layer, { containerId: panel.id, clipped: true }));
		} else {
			layer.transform.x = at.x - layer.width / 2;
			layer.transform.y = at.y - layer.height / 2;
			this.state.execute(new AddTextCommand(layer));
		}
		this.select(layer.id);
		this.emit('EDIT_LAYER', { id: layer.id, focusText: true });
		return layer.id;
	}

	addPose(at: Vec = this.viewCentreWorld()): string {
		const w = 384;
		const h = 640;
		const layer = createPoseLayer(at.x - w / 2, at.y - h / 2, w, h);
		this.state.execute(new AddPoseCommand(layer));
		this.select(layer.id);
		return layer.id;
	}

	/**
	 * Adds a stored image as a new layer. Inside a panel it covers the panel, sits below any text
	 * and is locked; otherwise it lands in the middle of the view.
	 */
	addImage(
		image: { id: string; width: number; height: number },
		opts: { panelId?: string | null; params?: GenerationParams | null; name?: string; lock?: boolean; select?: boolean } = {}
	): string {
		const panel = opts.panelId ? this.state.find(opts.panelId) : null;
		let layer: Layer<ImageLayerData>;
		if (panel?.isPanel()) {
			const fit = coverFit(panel, image.width, image.height);
			layer = createImageLayer({
				...fit,
				originalWidth: image.width,
				originalHeight: image.height,
				imageIds: [image.id],
				params: opts.params ?? null,
				name: opts.name
			});
			layer.locked = opts.lock ?? true;
			this.state.execute(
				new AddImageCommand(layer, {
					containerId: panel.id,
					clipped: true,
					index: Editor.indexBelowText(panel),
					select: opts.select
				})
			);
		} else {
			const b = this.state.contentBounds();
			const max = this.state.isComic ? Math.min(b.width, b.height) * 0.7 : 1024;
			const k = Math.min(1, max / Math.max(image.width, image.height));
			const w = image.width * k;
			const h = image.height * k;
			const c = this.viewCentreWorld();
			layer = createImageLayer({
				x: c.x - w / 2,
				y: c.y - h / 2,
				width: w,
				height: h,
				originalWidth: image.width,
				originalHeight: image.height,
				imageIds: [image.id],
				params: opts.params ?? null,
				name: opts.name
			});
			layer.locked = opts.lock ?? false;
			this.state.execute(new AddImageCommand(layer, { select: opts.select }));
		}
		if (opts.select !== false) this.select(layer.id);
		return layer.id;
	}

	/** Uploads a file and adds it as an image layer (into the given or selected panel when there is one). */
	async importImage(file: Blob, panelId?: string | null): Promise<string | null> {
		try {
			const stored = await this.images.upload(file);
			const target = panelId === undefined ? (this.state.selected?.isPanel() ? this.state.selectedId : null) : panelId;
			return this.addImage(stored, { panelId: target, name: 'Imported image', lock: !!target });
		} catch (err) {
			this.notify({ kind: 'error', message: err instanceof Error ? err.message : 'Could not import that image.' });
			return null;
		}
	}

	/* ----- variations ----- */

	setVariation(id: string, index: number): void {
		const l = this.state.find(id);
		if (!l?.isImage() || index === l.data.variationsIdx || index < 0 || index >= l.data.variations.length) return;
		this.state.execute(new ChangeVariationCommand(id, index));
		this.aimPinnedTails();
	}
	stepVariation(step: number): void {
		const l = this.state.selected;
		if (!l?.isImage() || l.data.variations.length < 2) return;
		const n = l.data.variations.length;
		this.setVariation(l.id, (l.data.variationsIdx + step + n) % n);
	}

	/* ----- panels ----- */

	splitPanel(direction: SplitDirection, id: string | null = this.state.selectedId): void {
		const p = this.state.find(id);
		if (!p?.isPanel()) return;
		this.state.execute(new SplitPanelCommand(p.id, direction));
	}

	togglePanelBorder(id: string | null = this.state.selectedId): void {
		const p = this.state.find(id);
		if (p?.isPanel()) this.updateLayerData(p.id, { border: !p.data.border }, 'Toggle panel border');
	}

	/** Does the current page hold anything a new layout would replace? */
	pageHasPanels(): boolean {
		return this.state.panels().length > 0;
	}
	pageHasContent(): boolean {
		return this.state.root.children.length > 0;
	}

	/** Shows a layout in place of the page without changing the document. Pass null to stop. */
	previewPreset(presetId: number | null): void {
		if (presetId === null) {
			this.previewRoot = null;
			this.previewPresetId = null;
		} else {
			const root = cloneLayer(this.state.root, false);
			for (const c of [...root.children]) c.detach();
			for (const p of buildPresetPanels(presetId, this.state.config.readingOrder)) root.addChild(p);
			this.previewRoot = root;
			this.previewPresetId = presetId;
		}
		this.emit('PREVIEW_PANEL_PRESET', { presetId });
	}

	/**
	 * Replaces the page's panels with a layout. Loose layers that are not panels stay.
	 * Clears this page's undo history, as a layout change is a fresh start for the page.
	 */
	applyPreset(presetId: number): void {
		this.previewRoot = null;
		this.previewPresetId = null;
		this.state.select(null);
		const root = this.state.root;
		for (const p of root.children.filter((c) => c.isPanel())) p.detach();
		const panels = buildPresetPanels(presetId, this.state.config.readingOrder, this.state.settings.lockNewPanels);
		panels.forEach((p, i) => root.addChild(p, i));
		this.state.history.clear();
		this.state.page.generatedStory = undefined;
		this.state.page.generationReceipt = undefined;
		this.state.changed();
		this.emit('ACCEPTED_PANEL_PRESET', { presetId });
	}

	setPanelPosition(id: string, position: number): void {
		const p = this.state.find(id);
		if (!p?.isPanel()) return;
		this.updateLayerData(id, { position: Math.round(position) }, 'Change reading order');
	}

	setReadingOrder(order: 'LEFT_TO_RIGHT' | 'RIGHT_TO_LEFT'): void {
		if (this.state.config.readingOrder === order) return;
		this.state.config.readingOrder = order;
		this.state.renumberPanels();
		this.state.changed();
	}

	/* ----- bubble tails ----- */

	flipTail(id: string | null = this.state.selectedId): void {
		const l = this.state.find(id);
		if (!l?.isText()) return;
		const before = tailStateOf(l.data);
		const after: TailState = { ...before, tailAngle: (Math.PI - before.tailAngle + Math.PI * 2) % (Math.PI * 2), pinToFace: false };
		this.state.execute(new BubbleTailCommand(l.id, before, after));
	}

	/** Pins a bubble's tail to a face on an image layer, or unpins it with faceIdx = null. */
	pinTail(id: string, imageLayerId: string | null, faceIdx: number | null): void {
		const l = this.state.find(id);
		if (!l?.isText()) return;
		const before = tailStateOf(l.data);
		const after: TailState =
			imageLayerId && faceIdx !== null
				? { ...before, pinToFace: true, tailTargetLayerId: imageLayerId, tailTargetFaceIdx: faceIdx }
				: { ...before, pinToFace: false };
		this.state.execute(new BubbleTailCommand(l.id, before, after));
		this.aimPinnedTails();
		this.emit('EDIT_LAYER', { id });
	}

	/* ----- pages ----- */

	setPage(index: number): void {
		this.previewPreset(null);
		this.state.setPage(index);
		this.lastDataEdit = null;
		if (this.state.view.zoom === 1 && this.state.view.x === 0 && this.state.view.y === 0) this.fitPage(false);
	}
	addPage(afterIndex?: number): void {
		this.previewPreset(null);
		this.state.addPage(afterIndex);
		this.fitPage(false);
	}
	duplicatePage(index?: number): void {
		this.state.duplicatePage(index);
	}
	removePage(index?: number): void {
		this.previewPreset(null);
		this.state.removePage(index);
	}
	movePage(from: number, to: number): void {
		this.state.movePage(from, to);
	}

	/* ================= pointer input ================= */

	private pos(e: PointerEvent | WheelEvent | MouseEvent): Vec {
		const r = this.canvas!.getBoundingClientRect();
		return { x: e.clientX - r.left, y: e.clientY - r.top };
	}

	private modifier(e: { altKey: boolean; metaKey: boolean; ctrlKey: boolean }): boolean {
		const apple = typeof navigator !== 'undefined' && /Mac|iP(hone|ad|od)/.test(navigator.platform ?? '');
		return e.altKey || e.metaKey || (!apple && e.ctrlKey);
	}

	/**
	 * The layer a click lands on. Descendants of the selection are tried first. A locked layer
	 * clipped into a panel lets the click through to the panel unless `deep` is set.
	 */
	private pick(world: Vec, deep: boolean): Layer | null {
		const order = hitOrder(this.state.root);
		const sel = this.state.selected;
		const list = sel ? [...order.filter((l) => l.isDescendantOf(sel)), ...order.filter((l) => !l.isDescendantOf(sel))] : order;
		for (const l of list) {
			if (!hitsLayer(l, world, this.state.selectedId)) continue;
			if (!deep && l.clipped && l.locked && l.container?.type === 'PANEL') continue;
			return l;
		}
		return null;
	}

	private onPointerDown = (e: PointerEvent): void => {
		if (!this.canvas) return;
		this.canvas.setPointerCapture?.(e.pointerId);
		const p = this.pos(e);
		this.pointers.set(e.pointerId, p);
		this.cursor = p;
		this.zoomAnim = null;
		this.lastDataEdit = null;

		// Two fingers: pinch zoom and pan. Cancels whatever one finger started.
		if (this.pointers.size === 2) {
			this.cancelDrag();
			const [a, b] = [...this.pointers.values()];
			this.drag = {
				kind: 'pinch',
				startDist: Math.max(1, dist(a, b)),
				startMid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
				view: { ...this.state.view }
			};
			return;
		}
		if (this.pointers.size > 2) return;

		const world = this.toWorld(p);
		const now = performance.now();
		const isDouble = !!this.lastDown && now - this.lastDown.at < DOUBLE_TAP_MS && dist(this.lastDown.pos, p) < DOUBLE_TAP_PX;
		this.lastDown = { at: now, pos: p };

		// 1. View pan.
		if (e.button === 1 || this.spaceHeld) {
			this.drag = { kind: 'pan', start: p, view: { ...this.state.view } };
			this.updateCursor(null);
			return;
		}
		if (e.button === 2) return;
		// While a layout is being previewed, the page does not take input.
		if (this.previewRoot) return;

		// 2. Tool one-shots.
		if (this.tool === 'SELECT') {
			this.drag = { kind: 'marquee', startWorld: world };
			this.state.marquee = null;
			return;
		}
		if (this.tool === 'POSE') {
			this.addPose(world);
			this.setTool('MOVE');
			return;
		}
		if (this.tool === 'PANEL') {
			this.drag = { kind: 'place-panel', startWorld: world, moved: false };
			return;
		}
		if (this.tool === 'BRUSH' || this.tool === 'ERASER' || this.tool === 'MULTIPEN') {
			this.startStroke(world);
			return;
		}

		// 3. Handles of the current selection.
		const sel = this.state.selected;
		if (sel && !sel.locked) {
			const h = hitHandle(sel, world, this.zoom, e.pointerType === 'touch' ? TOUCH_GRAB_SLOP : 1);
			if (h && this.startHandleDrag(sel, h, world)) return;
		}

		// 4. Double-click selects the inner layer directly.
		const hit = this.pick(world, isDouble || this.modifier(e));

		// 5. Text tool: clicking empty space or a panel creates a text layer.
		if (this.tool === 'TEXT' && (!hit || hit.isPanel())) {
			this.addText(world);
			this.setTool('MOVE');
			return;
		}

		// 6. Topmost hit layer.
		if (hit) {
			if (hit.id !== this.state.selectedId) this.select(hit.id);
			else this.emit('CLICKED_ON_LAYER', { id: hit.id, type: hit.type });
			if (isDouble && hit.isText()) this.emit('EDIT_LAYER', { id: hit.id, focusText: true });
			if (!hit.locked) {
				this.drag = { kind: 'move', layer: hit, startWorld: world, before: cloneTransform(hit.transform), moved: false };
			}
			return;
		}

		// 7. Clicked nothing: deselect, and let a drag pan the view.
		if (this.state.selectedId) this.state.select(null);
		this.emit('CLICKED_NOTHING');
		if (e.pointerType === 'touch') this.drag = { kind: 'pan', start: p, view: { ...this.state.view } };
		this.dirty = true;
	};

	private startHandleDrag(layer: Layer, h: Handle, world: Vec): boolean {
		switch (h.kind) {
			case 'tail':
				if (!layer.isText()) return false;
				this.drag = { kind: 'tail', layer, before: tailStateOf(layer.data) };
				return true;
			case 'joint':
				if (!layer.isPose()) return false;
				this.drag = { kind: 'joint', layer, index: h.index, before: cloneData(layer.data.body) };
				return true;
			case 'vertex':
			case 'panel-edge':
				if (!layer.isPanel()) return false;
				this.drag = {
					kind: 'panel',
					panel: layer,
					handle: h,
					startWorld: world,
					before: this.state.panels().map(snapshotPanel),
					moved: false
				};
				return true;
			case 'rotate':
				this.drag = { kind: 'rotate', layer, before: cloneTransform(layer.transform) };
				return true;
			case 'corner':
			case 'edge':
				if (layer.isSketch() || layer.isGroup()) return false;
				this.drag = {
					kind: 'resize',
					layer,
					handle: h,
					before: cloneTransform(layer.transform),
					fontBefore: layer.isText() ? layer.data.fontSize : 0,
					poseBefore: layer.isPose() ? cloneData(layer.data.body) : null
				};
				return true;
		}
		return false;
	}

	private onPointerMove = (e: PointerEvent): void => {
		if (!this.canvas) return;
		const p = this.pos(e);
		if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, p);
		this.cursor = p;
		const world = this.toWorld(p);
		const d = this.drag;
		if (!d) {
			this.updateCursor(world);
			if (this.tool === 'BRUSH' || this.tool === 'ERASER' || this.tool === 'MULTIPEN') this.dirty = true;
			return;
		}
		this.dirty = true;
		switch (d.kind) {
			case 'pinch': {
				if (this.pointers.size < 2) return;
				const [a, b] = [...this.pointers.values()];
				const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
				const zoom = clamp((d.view.zoom * dist(a, b)) / d.startDist, ZOOM_MIN, ZOOM_MAX);
				// Keep the world point under the starting midpoint under the moving midpoint.
				const w = screenToWorld(d.view, d.startMid);
				this.setView({ zoom, x: mid.x - w.x * zoom, y: mid.y - w.y * zoom });
				return;
			}
			case 'pan':
				this.setView({ zoom: d.view.zoom, x: d.view.x + p.x - d.start.x, y: d.view.y + p.y - d.start.y });
				return;
			case 'marquee':
				this.state.marquee = normalizeRect(d.startWorld, world);
				return;
			case 'place-panel':
				if (dist(this.toScreen(d.startWorld), p) > 8) d.moved = true;
				if (d.moved) this.state.marquee = normalizeRect(d.startWorld, world);
				return;
			case 'move':
				this.dragMove(d, world, e.shiftKey);
				return;
			case 'resize':
				this.dragResize(d, world, e.shiftKey);
				return;
			case 'rotate':
				this.dragRotate(d, world, e.shiftKey);
				return;
			case 'panel':
				this.dragPanel(d, world);
				return;
			case 'tail': {
				const local = worldToLocal(d.layer, world);
				const t = tailFromPointer(d.layer.transform.size, d.layer.data, local);
				d.layer.data.tailAngle = t.tailAngle;
				d.layer.data.tailLength = t.tailLength;
				d.layer.data.pinToFace = false;
				d.layer.touch();
				return;
			}
			case 'joint': {
				if (!d.layer.isPose()) return;
				const local = worldToLocal(d.layer, world);
				d.layer.data.body.candidate[d.index] = [local.x, local.y];
				d.layer.touch();
				return;
			}
			case 'mask':
				this.continueMask(d, world);
				return;
			case 'sketch':
				this.continueSketch(d, world);
				return;
		}
	};

	private onPointerUp = (e: PointerEvent): void => {
		if (!this.canvas) return;
		this.canvas.releasePointerCapture?.(e.pointerId);
		const p = this.pointers.get(e.pointerId) ?? this.pos(e);
		this.pointers.delete(e.pointerId);
		const d = this.drag;
		if (!d) return;
		if (d.kind === 'pinch') {
			if (this.pointers.size < 2) this.drag = null;
			return;
		}
		this.drag = null;
		this.guides = { x: null, y: null };
		this.dirty = true;
		const world = this.toWorld(p);
		switch (d.kind) {
			case 'pan':
				this.updateCursor(world);
				return;
			case 'marquee': {
				const m = this.state.marquee;
				if (m && (m.width < 4 || m.height < 4)) this.state.marquee = null;
				this.emit('SELECTION_MARQUEE_CHANGED', { marquee: this.state.marquee });
				return;
			}
			case 'place-panel': {
				const m = d.moved ? this.state.marquee : null;
				this.state.marquee = null;
				if (m && m.width > 24 && m.height > 24) {
					this.addPanel({ width: m.width, height: m.height }, { x: m.x + m.width / 2, y: m.y + m.height / 2 });
				} else {
					this.addPanel(this.state.settings.panelToolSize, d.startWorld);
				}
				this.setTool('MOVE');
				return;
			}
			case 'move': {
				if (!d.moved) return;
				const l = d.layer;
				if (l.isText()) l.textRuntime!.userPositioned = true;
				this.state.record(new TransformCommand(l.id, d.before, l.transform));
				if (l.isPanel()) this.state.refreshNeighbours();
				this.aimPinnedTails();
				return;
			}
			case 'rotate':
				this.state.record(new TransformCommand(d.layer.id, d.before, d.layer.transform));
				this.aimPinnedTails();
				return;
			case 'resize': {
				const l = d.layer;
				const cmd = new TransformCommand(l.id, d.before, l.transform, l.isText() ? { before: d.fontBefore, after: l.data.fontSize } : undefined);
				if (l.isPose() && d.poseBefore) {
					this.state.record(new CompositeCommand('Resize pose', [cmd, new PoseJointCommand(l.id, d.poseBefore, l.data.body)]));
				} else {
					this.state.record(cmd);
				}
				if (l.isText()) l.textRuntime!.userResized = true;
				this.aimPinnedTails();
				this.emit('ENDED_RESIZE_LAYER', { id: l.id });
				return;
			}
			case 'panel': {
				if (!d.moved) return;
				const changed = d.before.filter((s) => {
					const p2 = this.state.find(s.id);
					return p2?.isPanel() && JSON.stringify(snapshotPanel(p2)) !== JSON.stringify(s);
				});
				const after = changed.map((s) => snapshotPanel(this.state.find(s.id) as Layer<PanelLayerData>));
				if (changed.length) this.state.record(new PanelVerticesCommand(changed, after));
				this.state.refreshNeighbours();
				this.aimPinnedTails();
				this.emit('ENDED_RESIZE_LAYER', { id: d.panel.id });
				return;
			}
			case 'tail':
				this.state.record(new BubbleTailCommand(d.layer.id, d.before, tailStateOf(d.layer.data)));
				this.emit('EDIT_LAYER', { id: d.layer.id });
				return;
			case 'joint':
				if (d.layer.isPose()) this.state.record(new PoseJointCommand(d.layer.id, d.before, d.layer.data.body));
				return;
			case 'mask':
				this.state.record(
					new SetDataCommand(d.layer.id, { maskParams: d.before }, { maskParams: d.layer.data.maskParams }, undefined, d.erase ? 'Erase mask' : 'Paint mask')
				);
				this.emit('EDIT_LAYER', { id: d.layer.id });
				return;
			case 'sketch':
				if (d.layer.isSketch()) this.state.record(new SketchStrokesCommand(d.layer.id, d.before, d.layer.data.brushes));
				return;
		}
	};

	private cancelDrag(): void {
		const d = this.drag;
		this.drag = null;
		this.guides = { x: null, y: null };
		if (!d) return;
		if (d.kind === 'move' || d.kind === 'rotate' || d.kind === 'resize') {
			d.layer.transform = cloneTransform(d.before);
			if (d.kind === 'resize' && d.layer.isText()) d.layer.data.fontSize = d.fontBefore;
			if (d.kind === 'resize' && d.layer.isPose() && d.poseBefore) d.layer.data.body = d.poseBefore;
			d.layer.touch();
		} else if (d.kind === 'panel') {
			for (const s of d.before) {
				const p = this.state.find(s.id);
				if (p?.isPanel()) restorePanel(p, s);
			}
		} else if (d.kind === 'marquee' || d.kind === 'place-panel') {
			this.state.marquee = null;
		}
	}

	/* ----- drags ----- */

	private dragMove(d: Extract<Drag, { kind: 'move' }>, world: Vec, noSnap: boolean): void {
		const l = d.layer;
		const total = { x: world.x - d.startWorld.x, y: world.y - d.startWorld.y };
		if (!d.moved && Math.hypot(total.x, total.y) * this.zoom < 3) return;
		d.moved = true;
		const delta = worldDeltaToParent(l, total);
		l.transform.x = d.before.x + delta.x;
		l.transform.y = d.before.y + delta.y;
		this.guides = { x: null, y: null };
		if (this.state.settings.snapping && !noSnap && !l.clipped && l.transform.rotation === 0) this.snap(l);
		l.touch();
		if (l.isText() ? l.data.pinToFace : true) this.aimPinnedTails();
	}

	/** Snaps a top-level layer's edges and centre to the page, its margins and other layers. */
	private snap(l: Layer): void {
		const tol = 6 / this.zoom;
		const xs: number[] = [];
		const ys: number[] = [];
		if (this.state.isComic) {
			const { width, height } = this.state.config;
			xs.push(0, PAGE_MARGIN, width / 2, width - PAGE_MARGIN, width);
			ys.push(0, PAGE_MARGIN, height / 2, height - PAGE_MARGIN, height);
		}
		for (const o of this.state.root.children) {
			if (o === l || !o.visible || o.transform.rotation !== 0) continue;
			xs.push(o.transform.x, o.transform.x + o.width);
			ys.push(o.transform.y, o.transform.y + o.height);
		}
		const best = (candidates: number[], targets: number[]): { shift: number; at: number } | null => {
			let out: { shift: number; at: number } | null = null;
			for (const c of candidates)
				for (const t of targets) {
					const s = t - c;
					if (Math.abs(s) <= tol && (!out || Math.abs(s) < Math.abs(out.shift))) out = { shift: s, at: t };
				}
			return out;
		};
		const sx = best([l.transform.x, l.transform.x + l.width / 2, l.transform.x + l.width], xs);
		const sy = best([l.transform.y, l.transform.y + l.height / 2, l.transform.y + l.height], ys);
		if (sx) {
			l.transform.x += sx.shift;
			this.guides.x = sx.at;
		}
		if (sy) {
			l.transform.y += sy.shift;
			this.guides.y = sy.at;
		}
	}

	private dragResize(d: Extract<Drag, { kind: 'resize' }>, world: Vec, shift: boolean): void {
		const l = d.layer;
		const b = d.before;
		const w0 = b.size.width;
		const h0 = b.size.height;
		// Pointer in the layer's un-rotated frame, measured from the original top-left corner.
		const parent = matApply(matInvert(parentSpaceMatrix(l)), world);
		const c0 = { x: b.x + w0 / 2, y: b.y + h0 / 2 };
		const r = rotate({ x: parent.x - c0.x, y: parent.y - c0.y }, -b.rotation);
		const px = r.x + w0 / 2;
		const py = r.y + h0 / 2;

		let left = 0;
		let top = 0;
		let right = w0;
		let bottom = h0;
		const i = d.handle.index;
		if (d.handle.kind === 'corner') {
			const movesLeft = i === 0 || i === 3;
			const movesTop = i === 0 || i === 1;
			let w = Math.max(MIN_LAYER_SIDE, movesLeft ? w0 - px : px);
			let h = Math.max(MIN_LAYER_SIDE, movesTop ? h0 - py : py);
			const free = shift || l.isText();
			if (!free) {
				const s = Math.max(w / w0, h / h0);
				w = Math.max(MIN_LAYER_SIDE, w0 * s);
				h = Math.max(MIN_LAYER_SIDE, h0 * s);
			}
			if (movesLeft) left = w0 - w;
			else right = w;
			if (movesTop) top = h0 - h;
			else bottom = h;
		} else {
			if (i === 0) top = Math.min(h0 - MIN_LAYER_SIDE, py);
			if (i === 2) bottom = Math.max(MIN_LAYER_SIDE, py);
			if (i === 3) left = Math.min(w0 - MIN_LAYER_SIDE, px);
			if (i === 1) right = Math.max(MIN_LAYER_SIDE, px);
		}
		const w = right - left;
		const h = bottom - top;
		// New centre back in parent space.
		const lc = rotate({ x: (left + right) / 2 - w0 / 2, y: (top + bottom) / 2 - h0 / 2 }, b.rotation);
		l.transform = {
			x: c0.x + lc.x - w / 2,
			y: c0.y + lc.y - h / 2,
			size: { width: w, height: h },
			rotation: b.rotation
		};
		if (l.isText() && l.data.backgroundType === 'NONE' && d.fontBefore > 0) {
			// Unstyled text: the font follows the width.
			l.data.fontSize = Math.max(4, d.fontBefore * (w / w0));
		}
		if (l.isPose() && d.poseBefore) {
			const kx = w / w0;
			const ky = h / h0;
			l.data.body.candidate = d.poseBefore.candidate.map(([x, y]) => (x < 0 && y < 0 ? [x, y] : [x * kx, y * ky])) as [number, number][];
			l.originalSize = { width: w, height: h };
		}
		if (l.isText() || l.isPose()) l.originalSize = { width: w, height: h };
		l.touch();
	}

	private dragRotate(d: Extract<Drag, { kind: 'rotate' }>, world: Vec, shift: boolean): void {
		const l = d.layer;
		const c = worldCenter(l);
		const containerRot = worldRotation(l) - l.transform.rotation;
		let angle = Math.atan2(world.y - c.y, world.x - c.x) + Math.PI / 2 - containerRot;
		if (shift) {
			const step = Math.PI / 12;
			angle = Math.round(angle / step) * step;
		}
		l.transform.rotation = angle;
		l.touch();
	}

	private dragPanel(d: Extract<Drag, { kind: 'panel' }>, world: Vec): void {
		const total = { x: world.x - d.startWorld.x, y: world.y - d.startWorld.y };
		if (!d.moved && Math.hypot(total.x, total.y) * this.zoom < 2) return;
		d.moved = true;
		// Always start again from the state at pointer-down, then apply the whole drag.
		for (const s of d.before) {
			const p = this.state.find(s.id);
			if (p?.isPanel()) restorePanel(p, s);
		}
		const lookup = (id: string) => this.state.find(id);
		if (d.handle.kind === 'vertex') {
			dragPanelCorner(d.panel, d.handle.index, total, lookup);
		} else {
			const side = PANEL_SIDES[d.handle.index];
			dragPanelEdge(d.panel, side, side === 'top' || side === 'bottom' ? total.y : total.x, lookup);
		}
	}

	/* ----- brush, eraser, multi-pen ----- */

	private startStroke(world: Vec): void {
		const erase = this.tool === 'ERASER';
		let target = this.state.selected;
		// The brush paints an inpainting mask on a selected image; otherwise it draws on a sketch layer.
		if (target?.isImage() && this.tool !== 'MULTIPEN') {
			const before = target.data.maskParams ? cloneData(target.data.maskParams) : undefined;
			if (!target.data.maskParams) target.data.maskParams = { mask: [], blurRadius: 8, feathering: 0, fullImage: true };
			this.drag = { kind: 'mask', layer: target, before, last: { x: Infinity, y: Infinity }, erase };
			this.continueMask(this.drag, world);
			return;
		}
		if (!target?.isSketch()) {
			if (erase) return;
			const b = this.state.contentBounds();
			const sketch = createSketchLayer(b.x, b.y, b.width, b.height);
			this.state.execute(new AddSketchCommand(sketch));
			this.select(sketch.id);
			target = sketch;
		}
		const before = cloneData(target.data.brushes) as SketchBrush[];
		const s = this.state.settings;
		const radius = s.brushSize / (worldScaleOf(target) || 1);
		const brushes = target.data.brushes as SketchBrush[];
		let brush = brushes[brushes.length - 1];
		const color = erase ? '#000000' : s.brushColor;
		if (!brush || brush.color !== color || brush.radius !== radius) {
			brush = { color, radius, strokes: [] };
			brushes.push(brush);
		}
		brush.strokes.push({ points: [], ...(erase ? { erase: true } : {}) });
		this.drag = { kind: 'sketch', layer: target, before, erase };
		this.continueSketch(this.drag, world);
	}

	private continueSketch(d: Extract<Drag, { kind: 'sketch' }>, world: Vec): void {
		if (!d.layer.isSketch()) return;
		const brushes = d.layer.data.brushes;
		const stroke = brushes[brushes.length - 1].strokes.at(-1)!;
		const p = worldToLocal(d.layer, world);
		const last = stroke.points.at(-1);
		if (last && dist(last, p) < 0.75) return;
		stroke.points.push({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
		d.layer.touch();
	}

	private continueMask(d: Extract<Drag, { kind: 'mask' }>, world: Vec): void {
		const l = d.layer;
		const local = worldToLocal(l, world);
		const kx = (l.originalSize.width || l.width) / (l.width || 1);
		const ky = (l.originalSize.height || l.height) / (l.height || 1);
		const p = { x: local.x * kx, y: local.y * ky };
		const radius = (this.state.settings.brushSize / (worldScaleOf(l) || 1)) * kx;
		const mask = l.data.maskParams!;
		// Pointer events arrive far apart on a fast stroke, so walk the segment from the last
		// position in steps small enough for the dabs to overlap into one continuous line.
		const first = !Number.isFinite(d.last.x);
		const gap = first ? 0 : dist(d.last, p);
		const spacing = Math.max(1, radius / 2);
		if (!first && gap < spacing) return;
		const steps = first ? 1 : Math.min(400, Math.floor(gap / spacing));
		const from = first ? p : d.last;
		const reach = first ? 0 : (steps * spacing) / gap;
		const r = Math.round(radius * 10) / 10;
		let changed = false;
		for (let i = 1; i <= steps; i++) {
			const t = (i / steps) * reach;
			const q = first ? p : { x: from.x + (p.x - from.x) * t, y: from.y + (p.y - from.y) * t };
			if (d.erase) {
				const n = mask.mask.length;
				mask.mask = mask.mask.filter((m) => Math.hypot(m.x - q.x, m.y - q.y) > radius + m.radius * 0.5);
				if (mask.mask.length !== n) changed = true;
			} else {
				mask.mask.push({ x: Math.round(q.x), y: Math.round(q.y), radius: r });
				changed = true;
			}
			d.last = q;
		}
		if (changed) l.touch();
	}

	/** Removes the painted mask from an image layer. */
	clearMask(id: string | null = this.state.selectedId): void {
		const l = this.state.find(id);
		if (!l?.isImage() || !l.data.maskParams) return;
		this.state.execute(new SetDataCommand(l.id, { maskParams: l.data.maskParams }, { maskParams: undefined }, undefined, 'Clear mask'));
	}

	/* ----- wheel, context menu, cursor ----- */

	private onWheel = (e: WheelEvent): void => {
		e.preventDefault();
		this.zoomAnim = null;
		const view = this.state.view;
		if (e.ctrlKey || e.metaKey) {
			const factor = e.deltaY < 0 ? WHEEL_ZOOM_IN : WHEEL_ZOOM_OUT;
			this.setView(zoomAt(view, this.pos(e), clamp(view.zoom * factor, ZOOM_MIN, ZOOM_MAX)));
			return;
		}
		const unit = e.deltaMode === 1 ? 16 : 1;
		let dx = e.deltaX * unit;
		let dy = e.deltaY * unit;
		if (e.shiftKey && dx === 0) {
			dx = dy;
			dy = 0;
		}
		// A mouse wheel notch pans by delta x 2.5; fine trackpad deltas are used as they are.
		const k = e.deltaMode === 1 || Math.abs(e.deltaY) >= 50 || Math.abs(e.deltaX) >= 50 ? WHEEL_PAN_FACTOR : 1;
		this.setView({ zoom: view.zoom, x: view.x - dx * k, y: view.y - dy * k });
	};

	private onContextMenu = (e: MouseEvent): void => {
		e.preventDefault();
		if (this.previewRoot) return;
		const hit = this.pick(this.toWorld(this.pos(e)), this.modifier(e));
		if (!hit) return;
		if (hit.id !== this.state.selectedId) this.select(hit.id);
		this.emit('SHOW_LAYER_CONTEXT_MENU', { id: hit.id, x: e.clientX, y: e.clientY });
	};

	private updateCursor(world: Vec | null): void {
		const c = this.canvas;
		if (!c) return;
		let cursor = 'default';
		if (this.drag?.kind === 'pan') cursor = 'grabbing';
		else if (this.spaceHeld) cursor = 'grab';
		else if (this.tool === 'BRUSH' || this.tool === 'ERASER' || this.tool === 'MULTIPEN') cursor = 'none';
		else if (this.tool !== 'MOVE') cursor = 'crosshair';
		else if (world && !this.previewRoot) {
			const sel = this.state.selected;
			const h = sel && !sel.locked ? hitHandle(sel, world, this.zoom) : null;
			if (h) {
				if (h.kind === 'rotate') cursor = 'alias';
				else if (h.kind === 'tail' || h.kind === 'joint' || h.kind === 'vertex') cursor = 'move';
				else if (h.kind === 'panel-edge') cursor = h.index % 2 === 0 ? 'ns-resize' : 'ew-resize';
				else if (h.kind === 'edge') cursor = h.index % 2 === 0 ? 'ns-resize' : 'ew-resize';
				else cursor = h.index % 2 === 0 ? 'nwse-resize' : 'nesw-resize';
			} else if (this.pick(world, false)) cursor = 'pointer';
		}
		if (c.style.cursor !== cursor) c.style.cursor = cursor;
	}

	/* ================= keyboard ================= */

	private static typing(target: EventTarget | null): boolean {
		const el = target as HTMLElement | null;
		if (!el || !el.tagName) return false;
		if (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(el.tagName)) return true;
		if (el.isContentEditable) return true;
		return !!el.closest?.('[role="dialog"], [role="menu"], [data-no-shortcuts]');
	}

	private onKeyUp = (e: KeyboardEvent): void => {
		if (e.code === 'Space') {
			this.spaceHeld = false;
			this.updateCursor(null);
		}
	};

	private onKeyDown = (e: KeyboardEvent): void => {
		if (Editor.typing(e.target)) return;
		const mod = e.ctrlKey || e.metaKey;
		const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
		const done = () => e.preventDefault();

		if (e.code === 'Space') {
			this.spaceHeld = true;
			this.updateCursor(null);
			return done();
		}
		if (key === 'Escape') {
			if (this.previewRoot) this.previewPreset(null);
			else if (this.drag) this.cancelDrag();
			else if (this.state.marquee) this.clearMarquee();
			else if (this.tool !== 'MOVE') this.setTool('MOVE');
			else if (this.state.selectedId) {
				this.state.select(null);
				this.emit('CLICKED_NOTHING');
			}
			this.dirty = true;
			return done();
		}
		if (this.previewRoot) return;

		if (mod) {
			if (key === 'z') {
				if (e.shiftKey) this.redo();
				else this.undo();
				return done();
			}
			if (key === 'y') {
				this.redo();
				return done();
			}
			if (key === 'd') {
				this.clearMarquee();
				return done();
			}
			if (key === '-' || key === '_') {
				this.scaleLayer(0.9);
				return done();
			}
			if (key === '=' || key === '+') {
				this.scaleLayer(1.1);
				return done();
			}
			if (key === 'c') {
				this.copy();
				return;
			}
			if (key === 'v') {
				if (this.clipboard) {
					this.paste();
					return done();
				}
				return;
			}
			if (key === 's') {
				this.emit('SHORTCUT', { name: 'save' });
				return done();
			}
			return;
		}
		if (e.altKey) return;

		if (/^[1-8]$/.test(key)) {
			const tool = TOOL_ORDER[Number(key) - 1];
			if (!this.coarse || tool === 'MOVE' || tool === 'PANEL' || tool === 'TEXT') this.setTool(tool);
			return done();
		}
		switch (key) {
			case 'Delete':
			case 'Backspace':
				this.deleteLayer();
				return done();
			case 'ArrowLeft':
			case 'ArrowRight':
			case 'ArrowUp':
			case 'ArrowDown': {
				const sel = this.state.selected;
				if (!sel) return;
				if (sel.isImage() && (key === 'ArrowLeft' || key === 'ArrowRight')) {
					this.stepVariation(key === 'ArrowLeft' ? -1 : 1);
				} else {
					const step = e.shiftKey ? 10 : 1;
					this.nudge(key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0, key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0);
				}
				return done();
			}
			case '[':
				this.setBrushSize(this.state.settings.brushSize - 5);
				return done();
			case ']':
				this.setBrushSize(this.state.settings.brushSize + 5);
				return done();
			case '-':
				this.zoomOut();
				return done();
			case '=':
			case '+':
				this.zoomIn();
				return done();
			case 'f':
				this.rearrange('front');
				return done();
			case 'b':
				this.rearrange('back');
				return done();
			case 'c':
				this.centerView();
				return done();
			case 'n':
				this.addPanel({ width: 512, height: 512 });
				return done();
			case 'm':
				this.togglePanelBorder();
				return done();
			case 't':
				this.setTool('TEXT');
				return done();
			case 'g':
				this.emit('SHORTCUT', { name: 'generate' });
				return done();
			case 'v':
				this.emit('SHORTCUT', { name: 'generateFromControl' });
				return done();
			case 'e':
				this.emit('SHORTCUT', { name: 'estimatePose' });
				return done();
		}
	};

	/* ================= misc helpers for the UI ================= */

	/** Corner points of a layer in canvas CSS pixels: TL, TR, BR, BL. */
	layerScreenCorners(id: string): Vec[] | null {
		const l = this.state.find(id);
		return l ? worldCorners(l).map((p) => this.toScreen(p)) : null;
	}

	/** The marquee converted to a layer's original pixel space (for region inpainting). */
	marqueeInImagePixels(layer: Layer<ImageLayerData>): Rect | null {
		const m = this.state.marquee;
		if (!m) return null;
		const inv = matInvert(worldMatrix(layer));
		const a = matApply(inv, { x: m.x, y: m.y });
		const b = matApply(inv, { x: m.x + m.width, y: m.y + m.height });
		const kx = (layer.originalSize.width || layer.width) / (layer.width || 1);
		const ky = (layer.originalSize.height || layer.height) / (layer.height || 1);
		const r = normalizeRect({ x: a.x * kx, y: a.y * ky }, { x: b.x * kx, y: b.y * ky });
		const x = clamp(r.x, 0, layer.originalSize.width);
		const y = clamp(r.y, 0, layer.originalSize.height);
		const w = clamp(r.x + r.width, 0, layer.originalSize.width) - x;
		const h = clamp(r.y + r.height, 0, layer.originalSize.height) - y;
		return w > 1 && h > 1 ? { x, y, width: w, height: h } : null;
	}

	/** Adds a bitmap that only exists in memory (no upload) as an image layer. Used for previews in tests. */
	addLocalBitmap(bitmap: Bitmap, panelId?: string | null): string {
		const id = `local:${Math.random().toString(36).slice(2, 11)}`;
		this.images.put(id, bitmap);
		return this.addImage({ id, width: bitmap.width, height: bitmap.height }, { panelId });
	}
}
