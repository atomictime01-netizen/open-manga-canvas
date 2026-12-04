/**
 * Every undoable change to the document (spec 3.7). Commands hold ids and plain data, never
 * layer objects from before the change, so they survive undo and redo in any order.
 */
import { parentSpaceMatrix, worldCenter, worldRotation, worldScaleOf } from './geometry';
import { type Layer, cloneData, cloneLayer, cloneTransform } from './layers';
import { matApply, matInvert, matScaleOf } from './math';
import {
	type PanelSnapshot,
	type SplitDirection,
	computeSplit,
	normalizePanel,
	restorePanel,
	snapshotPanel
} from './panels';
import type { Command, EditorState } from './state';
import type {
	ImageLayerData,
	PanelLayerData,
	PoseBody,
	Size,
	SketchBrush,
	TextLayerData,
	Transform,
	Vec
} from './types';

/* ---------- helpers ---------- */

/**
 * Moves a layer to a new container while keeping it where it is on the page.
 * Rewrites its transform into the new parent space.
 */
export function reparentKeepingWorld(layer: Layer, container: Layer, clipped: boolean, index?: number): void {
	const centre = worldCenter(layer);
	const rot = worldRotation(layer);
	const scale = worldScaleOf(layer);
	if (clipped) container.addClipped(layer, index);
	else container.addChild(layer, index);
	const p = parentSpaceMatrix(layer);
	const pScale = matScaleOf(p) || 1;
	const pRot = Math.atan2(p[1], p[0]);
	const width = (layer.width * scale) / pScale;
	const height = (layer.height * scale) / pScale;
	const c = matApply(matInvert(p), centre);
	layer.transform = { x: c.x - width / 2, y: c.y - height / 2, size: { width, height }, rotation: rot - pRot };
	if (layer.type !== 'IMAGE') layer.originalSize = { width, height };
	layer.touch();
}

function afterStructureChange(state: EditorState): void {
	state.refreshNeighbours();
}

/* ---------- composite ---------- */

export class CompositeCommand implements Command {
	constructor(
		readonly label: string,
		readonly commands: Command[]
	) {}
	execute(state: EditorState): void {
		for (const c of this.commands) c.execute(state);
	}
	undo(state: EditorState): void {
		for (let i = this.commands.length - 1; i >= 0; i--) this.commands[i].undo(state);
	}
}

/* ---------- add / remove ---------- */

export interface AddOptions {
	/** Container id. Default: the page root. */
	containerId?: string;
	/** Insert into the container's clipped layers instead of its children. */
	clipped?: boolean;
	index?: number;
	select?: boolean;
}

export class AddLayerCommand implements Command {
	label = 'Add layer';
	private layer: Layer;
	constructor(
		layer: Layer,
		private opts: AddOptions = {}
	) {
		this.layer = layer;
	}
	get layerId(): string {
		return this.layer.id;
	}
	execute(state: EditorState): void {
		const container = state.find(this.opts.containerId) ?? state.root;
		if (this.opts.clipped) container.addClipped(this.layer, this.opts.index);
		else container.addChild(this.layer, this.opts.index);
		afterStructureChange(state);
		if (this.opts.select !== false) state.select(this.layer.id);
		state.emitter.emit('ADDED_LAYER', { id: this.layer.id, type: this.layer.type });
	}
	undo(state: EditorState): void {
		const live = state.find(this.layer.id);
		if (live) {
			if (state.selectedId === live.id) state.select(null);
			live.detach();
			this.layer = live;
		}
		afterStructureChange(state);
		state.emitter.emit('REMOVED_LAYER', { id: this.layer.id });
	}
}

export class AddImageCommand extends AddLayerCommand {
	label = 'Add image';
}
export class AddGeneratedImageCommand extends AddLayerCommand {
	label = 'Generate image';
}
export class AddPanelCommand extends AddLayerCommand {
	label = 'Add panel';
}
export class AddPoseCommand extends AddLayerCommand {
	label = 'Add pose';
}
export class AddTextCommand extends AddLayerCommand {
	label = 'Add text';
}
export class AddSketchCommand extends AddLayerCommand {
	label = 'Add sketch';
}

export class RemoveLayerCommand implements Command {
	label = 'Delete layer';
	private removed: Layer | null = null;
	private containerId = 'root';
	private clipped = false;
	private index = 0;
	constructor(private layerId: string) {}
	execute(state: EditorState): void {
		const layer = state.find(this.layerId);
		if (!layer || !layer.container) return;
		this.containerId = layer.container.id;
		this.clipped = layer.clipped;
		if (state.selectedId && (state.selectedId === layer.id || layer.find(state.selectedId))) state.select(null);
		this.index = layer.detach();
		this.removed = layer;
		afterStructureChange(state);
		state.emitter.emit('REMOVED_LAYER', { id: this.layerId });
	}
	undo(state: EditorState): void {
		if (!this.removed) return;
		const container = state.find(this.containerId) ?? state.root;
		if (this.clipped) container.addClipped(this.removed, this.index);
		else container.addChild(this.removed, this.index);
		this.removed = null;
		afterStructureChange(state);
		state.emitter.emit('ADDED_LAYER', { id: this.layerId, restored: true });
	}
}

export class DuplicateCommand implements Command {
	label = 'Duplicate layer';
	private copy: Layer | null = null;
	constructor(
		private layerId: string,
		private offset: Vec = { x: 30, y: 30 }
	) {}
	get copyId(): string | null {
		return this.copy?.id ?? null;
	}
	execute(state: EditorState): void {
		const src = state.find(this.layerId);
		if (!src || !src.container) return;
		if (!this.copy) {
			this.copy = cloneLayer(src, true);
			this.copy.name = `${src.name} copy`;
			this.copy.transform.x += this.offset.x;
			this.copy.transform.y += this.offset.y;
			if (this.copy.isPanel()) this.copy.data.position = -1;
		}
		const index = src.indexInContainer() + 1;
		if (src.clipped) src.container.addClipped(this.copy, index);
		else src.container.addChild(this.copy, index);
		afterStructureChange(state);
		state.select(this.copy.id);
		state.emitter.emit('ADDED_LAYER', { id: this.copy.id, type: this.copy.type });
	}
	undo(state: EditorState): void {
		if (!this.copy) return;
		const live = state.find(this.copy.id);
		if (live) {
			if (state.selectedId === live.id) state.select(this.layerId);
			live.detach();
			this.copy = live;
		}
		afterStructureChange(state);
		state.emitter.emit('REMOVED_LAYER', { id: this.copy.id });
	}
}

/* ---------- order ---------- */

export type RearrangeMode = 'front' | 'back' | 'forward' | 'backward' | { toIndex: number };

export class RearrangeCommand implements Command {
	label = 'Reorder layer';
	private from = -1;
	private to = -1;
	constructor(
		private layerId: string,
		private mode: RearrangeMode
	) {}
	private move(state: EditorState, index: number): void {
		const layer = state.find(this.layerId);
		if (!layer || !layer.container) return;
		const list = layer.siblings();
		const i = list.indexOf(layer);
		list.splice(i, 1);
		list.splice(Math.max(0, Math.min(index, list.length)), 0, layer);
	}
	execute(state: EditorState): void {
		const layer = state.find(this.layerId);
		if (!layer || !layer.container) return;
		const list = layer.siblings();
		this.from = list.indexOf(layer);
		const last = list.length - 1;
		if (this.mode === 'front') this.to = last;
		else if (this.mode === 'back') this.to = 0;
		else if (this.mode === 'forward') this.to = Math.min(last, this.from + 1);
		else if (this.mode === 'backward') this.to = Math.max(0, this.from - 1);
		else this.to = Math.max(0, Math.min(last, this.mode.toIndex));
		this.move(state, this.to);
	}
	undo(state: EditorState): void {
		if (this.from >= 0) this.move(state, this.from);
	}
}

/* ---------- transform ---------- */

export class TransformCommand implements Command {
	label = 'Transform layer';
	constructor(
		private layerId: string,
		private before: Transform,
		private after: Transform,
		/** For unstyled text, whose font size scales with its width. */
		private font?: { before: number; after: number }
	) {
		this.before = cloneTransform(before);
		this.after = cloneTransform(after);
	}
	private apply(state: EditorState, t: Transform, fontSize?: number): void {
		const layer = state.find(this.layerId);
		if (!layer) return;
		layer.transform = cloneTransform(t);
		if (fontSize !== undefined && layer.isText()) layer.data.fontSize = fontSize;
		layer.touch();
	}
	execute(state: EditorState): void {
		this.apply(state, this.after, this.font?.after);
	}
	undo(state: EditorState): void {
		this.apply(state, this.before, this.font?.before);
	}
}

/** Deep-copies a patch but keeps keys whose value is undefined (they mean "remove this field"). */
function clonePatch(patch: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(patch)) out[k] = v === undefined ? undefined : cloneData(v);
	return out;
}

/** Generic patch of a layer's data fields, optionally with a transform change. Used by the sidebar. */
export class SetDataCommand implements Command {
	label: string;
	constructor(
		private layerId: string,
		private before: Record<string, unknown>,
		private after: Record<string, unknown>,
		private transforms?: { before: Transform; after: Transform },
		label = 'Edit layer'
	) {
		this.label = label;
		this.before = clonePatch(before);
		this.after = clonePatch(after);
		if (transforms) this.transforms = { before: cloneTransform(transforms.before), after: cloneTransform(transforms.after) };
	}
	private apply(state: EditorState, patch: Record<string, unknown>, t?: Transform): void {
		const layer = state.find(this.layerId);
		if (!layer || !layer.data) return;
		const data = layer.data as Record<string, unknown>;
		for (const [k, v] of Object.entries(clonePatch(patch))) {
			if (v === undefined) delete data[k];
			else data[k] = v;
		}
		if (t) layer.transform = cloneTransform(t);
		layer.touch();
		state.emitter.emit('EDIT_LAYER', { id: layer.id });
	}
	execute(state: EditorState): void {
		this.apply(state, this.after, this.transforms?.after);
	}
	undo(state: EditorState): void {
		this.apply(state, this.before, this.transforms?.before);
	}
	/** Folds a later edit of the same fields into this command (for slider drags). */
	absorb(after: Record<string, unknown>, afterTransform?: Transform): void {
		for (const [k, v] of Object.entries(clonePatch(after))) this.after[k] = v;
		if (afterTransform && this.transforms) this.transforms.after = cloneTransform(afterTransform);
	}
	sameTarget(layerId: string, keys: string[]): boolean {
		const mine = Object.keys(this.after);
		return layerId === this.layerId && keys.length === mine.length && keys.every((k) => mine.includes(k));
	}
}

export class RenameCommand implements Command {
	label = 'Rename layer';
	constructor(
		private layerId: string,
		private before: string,
		private after: string
	) {}
	execute(state: EditorState): void {
		const l = state.find(this.layerId);
		if (l) l.name = this.after;
	}
	undo(state: EditorState): void {
		const l = state.find(this.layerId);
		if (l) l.name = this.before;
	}
}

export class VisibilityCommand implements Command {
	label = 'Show or hide layer';
	private before = true;
	constructor(
		private layerId: string,
		private visible: boolean
	) {}
	execute(state: EditorState): void {
		const l = state.find(this.layerId);
		if (!l) return;
		this.before = l.visible;
		l.visible = this.visible;
	}
	undo(state: EditorState): void {
		const l = state.find(this.layerId);
		if (l) l.visible = this.before;
	}
}

export class LockCommand implements Command {
	label = 'Lock or unlock layer';
	private before = false;
	constructor(
		private layerId: string,
		private locked: boolean
	) {}
	execute(state: EditorState): void {
		const l = state.find(this.layerId);
		if (!l) return;
		this.before = l.locked;
		l.locked = this.locked;
	}
	undo(state: EditorState): void {
		const l = state.find(this.layerId);
		if (l) l.locked = this.before;
	}
}

/* ---------- text ---------- */

export interface TailState {
	tailAngle: number;
	tailLength: number;
	pinToFace: boolean;
	tailTargetLayerId?: string;
	tailTargetFaceIdx?: number;
}

export const tailStateOf = (d: TextLayerData): TailState => ({
	tailAngle: d.tailAngle,
	tailLength: d.tailLength,
	pinToFace: d.pinToFace,
	tailTargetLayerId: d.tailTargetLayerId,
	tailTargetFaceIdx: d.tailTargetFaceIdx
});

export class BubbleTailCommand implements Command {
	label = 'Move bubble tail';
	constructor(
		private layerId: string,
		private before: TailState,
		private after: TailState
	) {}
	private apply(state: EditorState, t: TailState): void {
		const l = state.find(this.layerId);
		if (!l || !l.isText()) return;
		l.data.tailAngle = t.tailAngle;
		l.data.tailLength = t.tailLength;
		l.data.pinToFace = t.pinToFace;
		l.data.tailTargetLayerId = t.tailTargetLayerId;
		l.data.tailTargetFaceIdx = t.tailTargetFaceIdx;
		l.touch();
		state.emitter.emit('EDIT_LAYER', { id: l.id });
	}
	execute(state: EditorState): void {
		this.apply(state, this.after);
	}
	undo(state: EditorState): void {
		this.apply(state, this.before);
	}
}

/* ---------- clipping ---------- */

interface Placement {
	containerId: string;
	clipped: boolean;
	index: number;
	transform: Transform;
	originalSize: Size;
}

const placementOf = (layer: Layer): Placement => ({
	containerId: layer.container?.id ?? 'root',
	clipped: layer.clipped,
	index: layer.indexInContainer(),
	transform: cloneTransform(layer.transform),
	originalSize: { ...layer.originalSize }
});

function restorePlacement(state: EditorState, layer: Layer, p: Placement): void {
	const container = state.find(p.containerId) ?? state.root;
	if (p.clipped) container.addClipped(layer, p.index);
	else container.addChild(layer, p.index);
	layer.transform = cloneTransform(p.transform);
	layer.originalSize = { ...p.originalSize };
	layer.touch();
}

/** Puts a layer inside another layer's shape (a panel or an image), keeping its place on the page. */
export class ClipIntoCommand implements Command {
	label = 'Clip into layer';
	private before: Placement | null = null;
	constructor(
		private layerId: string,
		private hostId: string,
		private index?: number
	) {}
	execute(state: EditorState): void {
		const layer = state.find(this.layerId);
		const host = state.find(this.hostId);
		if (!layer || !host || layer === host || host.isDescendantOf(layer)) return;
		this.before = placementOf(layer);
		reparentKeepingWorld(layer, host, true, this.index);
		afterStructureChange(state);
	}
	undo(state: EditorState): void {
		const layer = state.find(this.layerId);
		if (layer && this.before) restorePlacement(state, layer, this.before);
		afterStructureChange(state);
	}
}

/** Takes a clipped layer out of its host and places it just above the host. */
export class UnclipCommand implements Command {
	label = 'Release from clip';
	private before: Placement | null = null;
	constructor(private layerId: string) {}
	execute(state: EditorState): void {
		const layer = state.find(this.layerId);
		if (!layer || !layer.clipped || !layer.container) return;
		this.before = placementOf(layer);
		// Climb to the first host that is a plain child of a group.
		let host: Layer = layer.container;
		while (host.clipped && host.container) host = host.container;
		const group = host.container ?? state.root;
		reparentKeepingWorld(layer, group, false, host.indexInContainer() + 1);
		afterStructureChange(state);
	}
	undo(state: EditorState): void {
		const layer = state.find(this.layerId);
		if (layer && this.before) restorePlacement(state, layer, this.before);
		afterStructureChange(state);
	}
}

/* ---------- images ---------- */

export class ChangeVariationCommand implements Command {
	label = 'Change variation';
	private before = 0;
	constructor(
		private layerId: string,
		private index: number
	) {}
	private apply(state: EditorState, idx: number): void {
		const l = state.find(this.layerId);
		if (!l || !l.isImage()) return;
		l.data.variationsIdx = Math.max(0, Math.min(idx, l.data.variations.length - 1));
		const id = l.imageId;
		if (id && l.data.variationParams[id]) l.data.params = l.data.variationParams[id];
		l.touch();
		state.emitter.emit('CHANGED_LAYER_VARIATION', { id: l.id, index: l.data.variationsIdx });
	}
	execute(state: EditorState): void {
		const l = state.find(this.layerId);
		if (l?.isImage()) this.before = l.data.variationsIdx;
		this.apply(state, this.index);
	}
	undo(state: EditorState): void {
		this.apply(state, this.before);
	}
}

export interface ImageDataState {
	data: ImageLayerData;
	originalSize: Size;
	transform: Transform;
}

export const imageStateOf = (layer: Layer<ImageLayerData>): ImageDataState => ({
	data: cloneData(layer.data),
	originalSize: { ...layer.originalSize },
	transform: cloneTransform(layer.transform)
});

/** Swaps an image layer's whole data block: new variations, a merged erase, a removed background. */
export class ReplaceImageDataCommand implements Command {
	label: string;
	constructor(
		private layerId: string,
		private before: ImageDataState,
		private after: ImageDataState,
		label = 'Change image'
	) {
		this.label = label;
	}
	private apply(state: EditorState, s: ImageDataState): void {
		const l = state.find(this.layerId);
		if (!l || !l.isImage()) return;
		l.data = cloneData(s.data);
		l.originalSize = { ...s.originalSize };
		l.transform = cloneTransform(s.transform);
		l.touch();
		state.emitter.emit('CHANGED_LAYER_VARIATION', { id: l.id, index: l.data.variationsIdx });
	}
	execute(state: EditorState): void {
		this.apply(state, this.after);
	}
	undo(state: EditorState): void {
		this.apply(state, this.before);
	}
}

/* ---------- pose and sketch ---------- */

export class PoseJointCommand implements Command {
	label = 'Move pose joint';
	constructor(
		private layerId: string,
		private before: PoseBody,
		private after: PoseBody
	) {
		this.before = cloneData(before);
		this.after = cloneData(after);
	}
	private apply(state: EditorState, body: PoseBody): void {
		const l = state.find(this.layerId);
		if (!l || !l.isPose()) return;
		l.data.body = cloneData(body);
		l.touch();
	}
	execute(state: EditorState): void {
		this.apply(state, this.after);
	}
	undo(state: EditorState): void {
		this.apply(state, this.before);
	}
}

export class SketchStrokesCommand implements Command {
	label = 'Draw';
	constructor(
		private layerId: string,
		private before: SketchBrush[],
		private after: SketchBrush[]
	) {
		this.before = cloneData(before);
		this.after = cloneData(after);
	}
	private apply(state: EditorState, brushes: SketchBrush[]): void {
		const l = state.find(this.layerId);
		if (!l || !l.isSketch()) return;
		l.data.brushes = cloneData(brushes);
		l.touch();
	}
	execute(state: EditorState): void {
		this.apply(state, this.after);
	}
	undo(state: EditorState): void {
		this.apply(state, this.before);
	}
}

/* ---------- panels ---------- */

/** One undo step for a panel edge or corner drag, covering every neighbour that moved. */
export class PanelVerticesCommand implements Command {
	label = 'Reshape panel';
	constructor(
		private before: PanelSnapshot[],
		private after: PanelSnapshot[]
	) {}
	private apply(state: EditorState, snaps: PanelSnapshot[]): void {
		for (const s of snaps) {
			const p = state.find(s.id);
			if (p?.isPanel()) restorePanel(p, s);
		}
	}
	execute(state: EditorState): void {
		this.apply(state, this.after);
	}
	undo(state: EditorState): void {
		this.apply(state, this.before);
	}
}

/**
 * Cuts a panel in two with a gutter between the halves. The original keeps the first half and a
 * copy takes the second. Both halves keep every clipped layer at the same place on the page, so
 * each shows its part of the same picture. Reading-order numbers are stored and restored on undo.
 */
export class SplitPanelCommand implements Command {
	label = 'Split panel';
	private snapshots: PanelSnapshot[] = [];
	private secondId: string | null = null;
	private second: Layer<PanelLayerData> | null = null;
	constructor(
		private panelId: string,
		private direction: SplitDirection
	) {}
	get newPanelId(): string | null {
		return this.secondId;
	}
	execute(state: EditorState): void {
		const panel = state.find(this.panelId);
		if (!panel || !panel.isPanel() || !panel.container) return;
		this.snapshots = state.panels().map(snapshotPanel);
		const { first, second } = computeSplit(panel.data.vertices, this.direction);
		const copy = (this.second ?? cloneLayer(panel, true)) as Layer<PanelLayerData>;
		if (!this.second) {
			copy.name = `${panel.name} b`;
			this.secondId = copy.id;
			copy.data.vertices = second;
			normalizePanel(copy);
		}
		panel.data.vertices = first;
		normalizePanel(panel);
		const index = panel.indexInContainer() + 1;
		if (panel.clipped) panel.container.addClipped(copy, index);
		else panel.container.addChild(copy, index);
		this.second = copy;
		afterStructureChange(state);
		if (panel.data.position !== -1) {
			copy.data.position = 0;
			state.renumberPanels();
		}
		state.emitter.emit('ADDED_LAYER', { id: copy.id, type: 'PANEL' });
	}
	undo(state: EditorState): void {
		const live = this.secondId ? state.find(this.secondId) : null;
		if (live) {
			if (state.selectedId === live.id) state.select(this.panelId);
			live.detach();
			this.second = live as Layer<PanelLayerData>;
		}
		for (const s of this.snapshots) {
			const p = state.find(s.id);
			if (p?.isPanel()) restorePanel(p, s);
		}
		afterStructureChange(state);
		for (const s of this.snapshots) {
			const p = state.find(s.id);
			if (p?.isPanel()) p.data.position = s.position;
		}
		state.emitter.emit('REMOVED_LAYER', { id: this.secondId });
	}
}

/** Replaces the children of a group in one step (used for "clear panel", merge down and similar). */
export class ReplaceClippedCommand implements Command {
	label: string;
	private before: Layer[] = [];
	constructor(
		private hostId: string,
		private next: Layer[],
		label = 'Replace panel content'
	) {
		this.label = label;
	}
	private swap(state: EditorState, incoming: Layer[]): Layer[] {
		const host = state.find(this.hostId);
		if (!host) return [];
		const old = [...host.clippedLayers];
		if (state.selectedId && old.some((l) => l.id === state.selectedId || l.find(state.selectedId!))) state.select(null);
		for (const l of old) l.detach();
		for (const l of incoming) host.addClipped(l);
		host.touch();
		return old;
	}
	execute(state: EditorState): void {
		this.before = this.swap(state, this.next);
	}
	undo(state: EditorState): void {
		this.next = this.swap(state, this.before);
	}
}
