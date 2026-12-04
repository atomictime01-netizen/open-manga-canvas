/**
 * Generation actions: every operation that sends pictures or prompts to the server and turns the
 * reply into layers (spec 4.6, 6, 8, and the quirk fixes in 12).
 *
 * Two shapes of result:
 *  - a NEW layer. A placeholder layer is added up front through an undoable command; the result
 *    is written into that same layer object. Because the object lives inside the command, undo
 *    and redo move the finished picture in and out without asking the server again. When the job
 *    fails, the placeholder and its command are removed so undo never brings back an empty layer.
 *  - the SAME layer (extra variations, edits, erase, background). The layer is snapshotted before
 *    and after, and the pair is recorded as one undo step.
 *
 * Jobs keep working when the user switches page: each one remembers the page it belongs to.
 */
import {
	ROUTES,
	type BackgroundRequest,
	type EditRequest,
	type EraseRequest,
	type GeneratedImage,
	type GenerationRequestBase,
	type ImageInput,
	type Img2ImgRequest,
	type InpaintRequest,
	type ModelInfo,
	type ModelsResponse,
	type Txt2ImgRequest,
	type UpscaleRequest
} from '../../api/contract';
import { GenerationError, type GenerationResult, runGeneration } from '../../api/generation';
import { detectFacesCached } from '../../ml/face';
import { estimatePose } from '../../ml/pose';
import {
	type AddOptions,
	AddGeneratedImageCommand,
	AddPoseCommand,
	CompositeCommand,
	ReplaceClippedCommand,
	ReplaceImageDataCommand,
	SetDataCommand,
	imageStateOf
} from '../commands';
import { DEFAULT_GENERATION_SIZE, MAX_PARALLEL_GENERATIONS } from '../constants';
import { Editor } from '../Editor';
import { coverFit, faceAwareCover, localToWorld, worldToLocal } from '../geometry';
import {
	bitmapToDataUrl,
	buildOutpaintInputs,
	clampRect,
	context2d,
	createCanvas,
	cropLayerRegion,
	dataUrlToBitmap,
	isLocalImageId,
	maskToDataUrl
} from '../image';
import { bitmapSize } from '../image/pixels';
import { type Layer, cloneData, cloneTransform, createImageLayer, createPoseLayer, newId, newImageRuntime } from '../layers';
import { pickGenerationSize } from '../panels';
import { drawPoseSkeleton, getSketchCanvas } from '../render';
import type { Command, PageState } from '../state';
import { aimPinnedTails, facesOf } from '../tails';
import type {
	FaceBox,
	GenerationOp,
	GenerationParams,
	ImageLayerData,
	LoraRef,
	MaskParams,
	PanelLayerData,
	PoseLayerData,
	Rect,
	Size,
	SketchLayerData,
	Transform
} from '../types';

export interface PromptParams {
	model: string;
	prompt: string;
	negativePrompt: string;
	steps: number;
	guidance: number;
	/** -1 = random. */
	seed: number;
	count: number;
	loras: LoraRef[];
	referenceImageIds: string[];
	qualityTags: boolean;
	width?: number;
	height?: number;
}

export interface JobInfo {
	id: string;
	layerId: string;
	label: string;
	status: 'queued' | 'running';
	/** 0 to 1. */
	progress: number;
	queuePosition: number | null;
}

export interface GenerateTarget {
	/** A panel id, or null for a free layer. Omitted: the selected panel, else a free layer. */
	panelId?: string | null;
	/** Select the new layer (default true). */
	select?: boolean;
	/** Called once when the result arrives, with the server's charge. */
	onReceipt?: (debitId: string | null, cost: number | null) => void;
}

export interface GenerationManagerOptions {
	workspaceId: string;
	models: ModelsResponse;
	onCreditsChanged?: () => void;
}

/** Display estimates for operations that are not priced per model. The server decides the real charge. */
export const FLAT_COSTS = { erase: 2, upscale: 2, backgroundRemove: 2, backgroundReplace: 4 } as const;

type Img = Layer<ImageLayerData>;
type Panel = Layer<PanelLayerData>;
type Refit = 'cover' | 'centre' | 'keep' | 'fixed';

interface Job {
	info: JobInfo;
	layer: Img;
	page: PageState;
	controller: AbortController;
	creditsAnnounced: boolean;
}

/** A reason to stop that is not a failure ("nothing to do"). Shown as plain information. */
class Stop extends Error {}

/* ---------- small pure helpers ---------- */

/** A fresh 31-bit seed when `seed` is negative or not a number. */
export function resolveSeed(seed: number | undefined): number {
	if (typeof seed === 'number' && Number.isFinite(seed) && seed >= 0) return Math.floor(seed);
	if (typeof crypto !== 'undefined' && crypto.getRandomValues) return crypto.getRandomValues(new Uint32Array(1))[0] >>> 1;
	return Math.floor(Math.random() * 0x7fffffff);
}

/** Scales a size down to fit `maxSide` and snaps both sides to multiples of 8 (at least 64). */
export function snapSize(width: number, height: number, maxSide = 1536): Size {
	const w = width > 0 ? width : DEFAULT_GENERATION_SIZE.width;
	const h = height > 0 ? height : DEFAULT_GENERATION_SIZE.height;
	const k = Math.min(1, maxSide / Math.max(w, h));
	const snap = (v: number) => Math.max(64, Math.round((v * k) / 8) * 8);
	return { width: snap(w), height: snap(h) };
}

/** What to send for a source picture: its stored id, or inline pixels for one that only exists locally. */
export function imageInputFor(id: string, inline: () => string): ImageInput {
	return isLocalImageId(id) ? { dataUrl: inline() } : { id };
}

const clampCount = (count: number | undefined): number => Math.min(4, Math.max(1, Math.round(count ?? 1) || 1));

function toGenerationParams(op: GenerationOp, p: PromptParams, size: Size, seed: number, strength?: number): GenerationParams {
	const out: GenerationParams = {
		op,
		model: p.model,
		prompt: p.prompt,
		negativePrompt: p.negativePrompt,
		width: size.width,
		height: size.height,
		steps: p.steps,
		guidance: p.guidance,
		seed,
		count: clampCount(p.count),
		loras: cloneData(p.loras ?? []),
		referenceImageIds: [...(p.referenceImageIds ?? [])],
		qualityTags: !!p.qualityTags
	};
	if (strength !== undefined) out.strength = strength;
	return out;
}

function blankParams(op: GenerationOp, layer: Img, patch: Partial<GenerationParams> = {}): GenerationParams {
	const base = layer.data.params;
	return {
		model: base?.model ?? '',
		prompt: base?.prompt ?? '',
		negativePrompt: base?.negativePrompt ?? '',
		width: Math.round(layer.originalSize.width),
		height: Math.round(layer.originalSize.height),
		steps: base?.steps ?? 0,
		guidance: base?.guidance ?? 0,
		seed: base?.seed ?? 0,
		loras: cloneData(base?.loras ?? []),
		referenceImageIds: [...(base?.referenceImageIds ?? [])],
		qualityTags: base?.qualityTags ?? false,
		...patch,
		op,
		count: 1
	};
}

const sameAspect = (w1: number, h1: number, w2: number, h2: number): boolean =>
	w1 > 0 && h1 > 0 && w2 > 0 && h2 > 0 && Math.abs(Math.log((w1 * h2) / (h1 * w2))) < 0.012;

/** Bounding box of a sketch's strokes in layer-local units (ignoring erase strokes), or null when empty. */
function strokeBounds(layer: Layer<SketchLayerData>): Rect | null {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const brush of layer.data.brushes ?? []) {
		for (const stroke of brush.strokes ?? []) {
			if (stroke.erase) continue;
			for (const p of stroke.points) {
				minX = Math.min(minX, p.x - brush.radius);
				minY = Math.min(minY, p.y - brush.radius);
				maxX = Math.max(maxX, p.x + brush.radius);
				maxY = Math.max(maxY, p.y + brush.radius);
			}
		}
	}
	return maxX > minX && maxY > minY ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null;
}

/** Grows a rectangle about its centre until it has the aspect ratio of `size`. */
function matchAspect(rect: Rect, size: Size): Rect {
	const want = size.width / size.height;
	let { width, height } = rect;
	if (width / height < want) width = height * want;
	else height = width / want;
	return { x: rect.x + (rect.width - width) / 2, y: rect.y + (rect.height - height) / 2, width, height };
}

function describe(err: unknown, label: string): { kind: 'error' | 'info'; message: string } | null {
	if (err instanceof Stop) return { kind: 'info', message: err.message };
	if (err instanceof GenerationError) {
		if (err.cancelled) return null;
		const refund = err.refunded ? ' Your credits were refunded.' : '';
		switch (err.code) {
			case 'insufficient_credits':
				return { kind: 'error', message: 'You do not have enough credits for this. Top up, or pick a cheaper model.' };
			case 'blocked':
				return { kind: 'error', message: `The request was stopped by the content filter. Try wording the prompt differently.${refund}` };
			case 'unauthorized':
				return { kind: 'error', message: 'You are signed out. Sign in again and retry.' };
			case 'not_configured':
				return { kind: 'error', message: `${err.message || 'Image generation is not set up on this server.'}${refund}` };
			default:
				return { kind: 'error', message: `${label} did not finish: ${err.message}${refund}` };
		}
	}
	const message = err instanceof Error && err.message ? err.message : 'Something went wrong.';
	return { kind: 'error', message: `${label} did not finish: ${message}` };
}

/* ---------- the manager ---------- */

export class GenerationManager {
	readonly editor: Editor;
	readonly workspaceId: string;
	readonly models: ModelsResponse;
	/** Live list of running jobs. `GENERATION_CHANGED` is emitted whenever it changes. */
	readonly jobs: JobInfo[] = [];

	private readonly onCreditsChanged?: () => void;
	private readonly active: Job[] = [];

	constructor(editor: Editor, opts: GenerationManagerOptions) {
		this.editor = editor;
		this.workspaceId = opts.workspaceId;
		this.models = opts.models;
		this.onCreditsChanged = opts.onCreditsChanged;
	}

	/* ----- catalogue ----- */

	modelInfo(id: string): ModelInfo | undefined {
		return this.models.models.find((m) => m.id === id);
	}

	/** Credits an operation is expected to cost. For display only; the server decides the real charge. */
	estimateCost(op: GenerationOp, params: { model?: string; count?: number; mode?: 'remove' | 'replace' } = {}): number {
		const n = clampCount(params.count);
		const per = (id: string | undefined, fallback: string) => (this.modelInfo(id || fallback) ?? this.modelInfo(fallback))?.cost ?? 0;
		switch (op) {
			case 'import':
				return 0;
			case 'erase':
				return FLAT_COSTS.erase;
			case 'upscale':
				return FLAT_COSTS.upscale;
			case 'background':
				return params.mode === 'replace' ? FLAT_COSTS.backgroundReplace : FLAT_COSTS.backgroundRemove;
			case 'edit':
				return per(params.model, this.models.defaultEditModel) * n;
			case 'face':
				return per(params.model, this.models.defaultModel);
			default:
				return per(params.model, this.models.defaultModel) * n;
		}
	}

	/* ----- capacity ----- */

	/** How many more generations may start right now. */
	get freeSlots(): number {
		return Math.max(0, MAX_PARALLEL_GENERATIONS - this.active.length);
	}

	/** Resolves as soon as a generation slot is free. */
	whenSlotFree(): Promise<void> {
		if (this.freeSlots > 0) return Promise.resolve();
		return new Promise((resolve) => {
			const off = this.editor.on('GENERATION_CHANGED', () => {
				if (this.freeSlots <= 0) return;
				off();
				resolve();
			});
		});
	}

	isBusy(layerId: string): boolean {
		return this.active.some((j) => j.layer.id === layerId);
	}

	cancel(layerId: string): void {
		for (const job of this.active.filter((j) => j.layer.id === layerId)) job.controller.abort();
	}

	cancelAll(): void {
		for (const job of [...this.active]) job.controller.abort();
	}

	private hasRoom(): boolean {
		if (this.freeSlots > 0) return true;
		this.editor.notify({
			kind: 'info',
			message: `${MAX_PARALLEL_GENERATIONS} generations are already running. Wait for one to finish, then try again.`
		});
		return false;
	}

	/* ----- job bookkeeping ----- */

	private begin(layer: Img, label: string, page: PageState): Job {
		const info: JobInfo = { id: newId(), layerId: layer.id, label, status: 'queued', progress: 0, queuePosition: null };
		const job: Job = { info, layer, page, controller: new AbortController(), creditsAnnounced: false };
		this.active.push(job);
		this.jobs.push(info);
		layer.runtime = { ...newImageRuntime(), status: 'generating', label, jobId: info.id };
		this.editor.emit('GENERATION_CHANGED');
		this.editor.invalidate();
		return job;
	}

	private update(job: Job, patch: Partial<JobInfo>): void {
		const i = this.jobs.indexOf(job.info);
		job.info = { ...job.info, ...patch };
		if (i >= 0) this.jobs[i] = job.info;
		this.editor.emit('GENERATION_CHANGED');
		this.editor.invalidate();
	}

	private finish(job: Job): void {
		const a = this.active.indexOf(job);
		if (a < 0) return;
		this.active.splice(a, 1);
		const i = this.jobs.indexOf(job.info);
		if (i >= 0) this.jobs.splice(i, 1);
		if (job.layer.runtime?.jobId === job.info.id) job.layer.runtime = newImageRuntime();
		this.editor.emit('GENERATION_CHANGED');
		this.refreshCredits();
		this.editor.invalidate();
	}

	/** Tells listeners the credit balance may have changed (for callers that spend credits themselves). */
	creditsChanged(): void {
		this.refreshCredits();
	}

	/** Marks the document changed for a page, whether or not it is the one on screen. */
	pageChanged(page: PageState): void {
		this.touch(page);
	}

	private refreshCredits(): void {
		try {
			this.onCreditsChanged?.();
		} catch (err) {
			console.error('[generation] credits listener failed', err);
		}
		this.editor.emit('CREDITS_CHANGED');
	}

	private creditsOnce(job: Job): void {
		if (job.creditsAnnounced) return;
		job.creditsAnnounced = true;
		this.refreshCredits();
	}

	/** Sends the request and follows its stream, mirroring progress onto the layer and the job list. */
	private stream(job: Job, route: string, body: unknown, slow: boolean): Promise<GenerationResult> {
		const live = () => this.active.includes(job) && job.layer.runtime?.jobId === job.info.id;
		return runGeneration(
			route,
			body,
			{
				onDebit: () => this.creditsOnce(job),
				onQueue: (position) => {
					if (!live()) return;
					job.layer.runtime!.queuePosition = position;
					this.update(job, { status: 'queued', queuePosition: position });
				},
				onStart: () => {
					this.creditsOnce(job);
					if (!live()) return;
					job.layer.runtime!.queuePosition = null;
					this.update(job, { status: 'running', queuePosition: null });
				},
				onProgress: (fraction) => {
					if (!live()) return;
					job.layer.runtime!.queuePosition = null;
					job.layer.runtime!.progress = fraction;
					this.update(job, { status: 'running', queuePosition: null, progress: fraction });
				},
				onPreview: (dataUrl) => {
					void dataUrlToBitmap(dataUrl).then(
						(bitmap) => {
							if (!live()) return;
							job.layer.runtime!.preview = bitmap;
							this.editor.invalidate();
						},
						() => {}
					);
				}
			},
			{ signal: job.controller.signal, slow }
		);
	}

	private report(err: unknown, label: string): void {
		const notice = describe(err, label);
		if (notice) this.editor.notify(notice);
	}

	/* ----- document helpers that work on any page ----- */

	private pageOf(layer: Layer): PageState | null {
		let top: Layer = layer;
		while (top.container) top = top.container;
		return this.editor.state.pages.find((p) => p.root === top) ?? null;
	}

	/** Marks the document changed for a page that may not be the one on screen. */
	private touch(page: PageState): void {
		const s = this.editor.state;
		if (!s.pages.includes(page)) return;
		if (page === s.page) {
			s.changed();
		} else {
			page.thumbDirty = true;
			s.dirty = true;
			s.revision++;
			this.editor.emit('DOCUMENT_CHANGED');
		}
		this.editor.invalidate();
	}

	/** Records an already-applied command in the history of the page it belongs to. */
	private record(page: PageState, cmd: Command): void {
		const s = this.editor.state;
		if (!s.pages.includes(page)) return;
		if (page === s.page) s.record(cmd);
		else {
			page.history.push(cmd);
			this.touch(page);
		}
	}

	private aim(page: PageState): void {
		if (page === this.editor.state.page) this.editor.aimPinnedTails();
		else aimPinnedTails(page.root);
	}

	private image(layerId: string, what: string): Img | null {
		const layer = this.editor.state.find(layerId);
		if (!layer?.isImage()) {
			this.editor.notify({ kind: 'error', message: `Select an image layer to ${what}.` });
			return null;
		}
		if (this.isBusy(layer.id)) {
			this.editor.notify({ kind: 'info', message: 'That layer is still being worked on.' });
			return null;
		}
		return layer;
	}

	private withPicture(layerId: string, what: string): Img | null {
		const layer = this.image(layerId, what);
		if (!layer) return null;
		if (!layer.imageId) {
			this.editor.notify({ kind: 'error', message: 'That layer has no picture yet.' });
			return null;
		}
		return layer;
	}

	/** The layer's picture for a request: the stored id when it has one and nothing is drawn over it. */
	private async source(layer: Img): Promise<ImageInput> {
		const id = layer.imageId;
		if (!id) throw new Error('That layer has no picture yet.');
		const overlays = layer.clippedLayers.some((l) => l.isImage() && l.visible && !!l.imageId);
		if (overlays) {
			// Earlier inpaint, erase or face results sit on top: send what the user actually sees.
			const canvas = await cropLayerRegion(layer, this.editor.images, {
				x: 0,
				y: 0,
				width: layer.originalSize.width,
				height: layer.originalSize.height
			});
			if (canvas) return { dataUrl: bitmapToDataUrl(canvas, 'image/png') };
		}
		if (!isLocalImageId(id)) return { id };
		const bitmap = await this.editor.images.load(id);
		return { dataUrl: bitmapToDataUrl(bitmap, 'image/png') };
	}

	/** The area to repaint: the painted mask when there is one, otherwise the marquee. */
	private maskFor(layer: Img): { dataUrl: string; overlay: MaskParams; marquee?: boolean } | null {
		const width = Math.max(1, Math.round(layer.originalSize.width));
		const height = Math.max(1, Math.round(layer.originalSize.height));
		const painted = layer.data.maskParams;
		if (painted?.mask?.length) {
			const mask: MaskParams = { mask: painted.mask, blurRadius: painted.blurRadius, feathering: painted.feathering, fullImage: true };
			return {
				dataUrl: maskToDataUrl(mask, width, height),
				overlay: { mask: cloneData(painted.mask), blurRadius: 10, feathering: 0, fullImage: false }
			};
		}
		if (this.pageOf(layer) !== this.editor.state.page) return null;
		const rect = this.editor.marqueeInImagePixels(layer);
		if (!rect) return null;
		const canvas = createCanvas(width, height);
		const ctx = context2d(canvas);
		ctx.fillStyle = '#000000';
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
		const dataUrl = canvas.toDataURL('image/png');
		return { dataUrl, marquee: true, overlay: { mask: [], maskImage: dataUrl, blurRadius: 10, feathering: 0, fullImage: false } };
	}

	private requestBase(p: PromptParams, size: Size, seed: number): GenerationRequestBase {
		const info = this.modelInfo(p.model);
		const body: GenerationRequestBase = {
			model: p.model,
			prompt: p.prompt,
			width: size.width,
			height: size.height,
			steps: p.steps,
			guidance: p.guidance,
			seed,
			count: clampCount(p.count),
			qualityTags: !!p.qualityTags
		};
		if (p.negativePrompt && info?.supportsNegativePrompt !== false) body.negativePrompt = p.negativePrompt;
		if (p.loras?.length && info?.supportsLoras !== false) body.loras = p.loras;
		const refs = (p.referenceImageIds ?? []).filter((id) => id && !isLocalImageId(id));
		const limit = info ? info.referenceLimit : refs.length;
		if (refs.length && limit > 0) body.referenceImageIds = refs.slice(0, limit);
		if (this.workspaceId) body.workspaceId = this.workspaceId;
		return body;
	}

	/** Fills in the model when the caller left it empty. Null (with a notice) when the model is unknown. */
	private checked(p: PromptParams, needPrompt: boolean): PromptParams | null {
		const model = p.model || this.models.defaultModel;
		if (!this.modelInfo(model)) {
			this.editor.notify({ kind: 'error', message: 'Pick a model first.' });
			return null;
		}
		if (needPrompt && !p.prompt.trim()) {
			this.editor.notify({ kind: 'info', message: 'Write a prompt first.' });
			return null;
		}
		return { ...p, model };
	}

	/* ----- sizes and placement ----- */

	/**
	 * Gives a layer the pixel size of its new picture. Layers clipped into it live in its pixel
	 * space, so they are scaled along.
	 */
	private adopt(layer: Img, width: number, height: number, refit: Refit): void {
		if (!(width > 0) || !(height > 0) || refit === 'fixed') return;
		const old = { ...layer.originalSize };
		const t = layer.transform;
		const panel = layer.clipped && layer.container?.isPanel() ? (layer.container as Panel) : null;
		if (refit === 'cover' && panel && sameAspect(old.width, old.height, width, height) && sameAspect(t.size.width, t.size.height, width, height)) {
			// Same shape as before: the picture stays where the user (or cover-fit) put it.
		} else if (refit === 'cover' && panel) {
			const fit = coverFit(panel, width, height);
			layer.transform = { x: fit.x, y: fit.y, size: { width: fit.width, height: fit.height }, rotation: t.rotation };
		} else if (refit !== 'keep' && !sameAspect(t.size.width, t.size.height, width, height)) {
			// Keep the centre and the width; take the picture's shape.
			const w = t.size.width;
			const h = (w * height) / width;
			layer.transform = { x: t.x, y: t.y + (t.size.height - h) / 2, size: { width: w, height: h }, rotation: t.rotation };
		}
		layer.originalSize = { width, height };
		if (old.width > 0 && old.height > 0 && (old.width !== width || old.height !== height)) {
			const kx = width / old.width;
			const ky = height / old.height;
			for (const child of layer.clippedLayers) {
				child.transform.x *= kx;
				child.transform.y *= ky;
				child.transform.size = { width: child.width * kx, height: child.height * ky };
				child.touch();
			}
		}
		layer.touch();
	}

	private fill(layer: Img, images: GeneratedImage[], params: GenerationParams, refit: Refit): void {
		const d = layer.data;
		d.variations = images.map((i) => i.id);
		d.variationsIdx = 0;
		images.forEach((img, i) => (d.variationParams[img.id] = { ...params, seed: params.seed + i }));
		d.params = d.variationParams[images[0].id];
		this.adopt(layer, images[0].width, images[0].height, refit);
		layer.touch();
	}

	private append(layer: Img, images: GeneratedImage[], params: GenerationParams): void {
		const d = layer.data;
		const first = d.variations.length;
		images.forEach((img, i) => {
			d.variations.push(img.id);
			d.variationParams[img.id] = { ...params, seed: params.seed + i };
		});
		d.variationsIdx = first;
		d.params = d.variationParams[images[0].id];
		this.adopt(layer, images[0].width, images[0].height, 'cover');
	}

	/** Swaps the current picture for a processed version of itself (erase, background). */
	private replaceCurrent(layer: Img, image: GeneratedImage, params: GenerationParams, keepFaces: boolean): void {
		const d = layer.data;
		const old = d.variations[d.variationsIdx];
		if (old === undefined) {
			d.variations.push(image.id);
			d.variationsIdx = d.variations.length - 1;
		} else {
			d.variations[d.variationsIdx] = image.id;
			if (keepFaces && d.faceStore[old]) d.faceStore[image.id] = d.faceStore[old];
			delete d.variationParams[old];
			delete d.faceStore[old];
		}
		d.variationParams[image.id] = params;
		d.params = params;
		const same = sameAspect(layer.originalSize.width, layer.originalSize.height, image.width, image.height);
		this.adopt(layer, image.width, image.height, same ? 'keep' : 'centre');
	}

	private panelPlaceholder(panel: Panel, size: Size, params: GenerationParams, name: string, index?: number): { layer: Img; add: AddOptions } {
		const fit = coverFit(panel, size.width, size.height);
		const layer = createImageLayer({ ...fit, originalWidth: size.width, originalHeight: size.height, params, name });
		layer.locked = true;
		return { layer, add: { containerId: panel.id, clipped: true, index: index ?? Editor.indexBelowText(panel) } };
	}

	private freePlaceholder(size: Size, params: GenerationParams, name: string): { layer: Img; add: AddOptions } {
		const s = this.editor.state;
		const b = s.contentBounds();
		const max = s.isComic ? Math.min(b.width, b.height) * 0.7 : 1024;
		const k = Math.min(1, max / Math.max(size.width, size.height));
		const view = this.editor.viewportSize;
		const c = view.width > 1 ? this.editor.toWorld({ x: view.width / 2, y: view.height / 2 }) : { x: b.x + b.width / 2, y: b.y + b.height / 2 };
		const layer = createImageLayer({
			x: c.x - (size.width * k) / 2,
			y: c.y - (size.height * k) / 2,
			width: size.width * k,
			height: size.height * k,
			originalWidth: size.width,
			originalHeight: size.height,
			params,
			name
		});
		return { layer, add: {} };
	}

	/** A placeholder in the same container as `ref`, `offset` places above it (0 = just below it). */
	private siblingPlaceholder(ref: Layer, transform: Transform, original: Size, params: GenerationParams, name: string, offset: number): { layer: Img; add: AddOptions } {
		const layer = createImageLayer({
			x: transform.x,
			y: transform.y,
			width: transform.size.width,
			height: transform.size.height,
			originalWidth: original.width,
			originalHeight: original.height,
			params,
			name
		});
		layer.transform.rotation = transform.rotation;
		return {
			layer,
			add: { containerId: ref.container?.id ?? 'root', clipped: ref.clipped, index: Math.max(0, ref.indexInContainer()) + offset }
		};
	}

	/* ----- faces ----- */

	/**
	 * Finds the faces of the layer's current picture and stores them. For panel art that still sits
	 * where cover-fit put it, the picture is shifted so the faces are centred. Pinned tails are re-aimed.
	 */
	private async findFaces(layer: Img, page: PageState, frame: boolean): Promise<FaceBox[]> {
		const detector = this.editor.faces;
		if (!detector || !layer.imageId) return [];
		const id = layer.imageId;
		const known = Array.isArray(layer.data.faceStore?.[id]);
		let faces: FaceBox[];
		try {
			faces = await detectFacesCached(layer, this.editor.images, detector);
		} catch {
			return [];
		}
		if (layer.imageId !== id) return faces;
		const panel = layer.clipped && layer.container?.isPanel() ? (layer.container as Panel) : null;
		let moved = false;
		if (frame && panel && faces.length) {
			const { width, height } = layer.originalSize;
			const plain = coverFit(panel, width, height);
			const t = layer.transform;
			const untouched =
				Math.abs(t.x - plain.x) < 0.5 && Math.abs(t.y - plain.y) < 0.5 && Math.abs(t.size.width - plain.width) < 0.5 && Math.abs(t.size.height - plain.height) < 0.5;
			if (untouched) {
				const fit = faceAwareCover(panel, width, height, faces);
				if (Math.abs(fit.x - t.x) > 0.01 || Math.abs(fit.y - t.y) > 0.01) {
					t.x = fit.x;
					t.y = fit.y;
					layer.touch();
					moved = true;
				}
			}
		}
		this.aim(page);
		if (!known || moved) this.touch(page);
		else this.editor.invalidate();
		return faces;
	}

	/** Detects (or reads the stored) faces of an image layer and re-aims pinned tails. */
	async detectFaces(layerId: string): Promise<FaceBox[]> {
		const layer = this.editor.state.find(layerId);
		if (!layer?.isImage() || !layer.imageId) return [];
		if (!this.editor.faces) {
			this.editor.notify({ kind: 'info', message: 'Face detection is not available in this browser.' });
			return facesOf(layer);
		}
		return this.findFaces(layer, this.pageOf(layer) ?? this.editor.state.page, false);
	}

	/* ----- the two job shapes ----- */

	private async intoNewLayer(o: {
		place: { layer: Img; add: AddOptions };
		label: string;
		route: string;
		slow: boolean;
		params: GenerationParams;
		refit: Refit;
		/** Detect faces afterwards; 'frame' also centres panel art on them. */
		faces: false | 'detect' | 'frame';
		select: boolean;
		body: () => Promise<unknown> | unknown;
		onReceipt?: (debitId: string | null, cost: number | null) => void;
		/** Runs right after the result is in the layer, before the job is released. */
		done?: (layer: Img, page: PageState) => void;
	}): Promise<string | null> {
		const state = this.editor.state;
		const page = state.page;
		const { layer, add } = o.place;
		const cmd = new AddGeneratedImageCommand(layer, { ...add, select: o.select });
		state.execute(cmd);
		if (o.select && state.selectedId === layer.id) {
			this.editor.emit('CLICKED_ON_LAYER', { id: layer.id, type: layer.type });
			this.editor.emit('SHOW_LAYER_OPTIONS', { id: layer.id });
		}
		const job = this.begin(layer, o.label, page);
		let result: GenerationResult;
		try {
			result = await this.stream(job, o.route, await o.body(), o.slow);
		} catch (err) {
			this.finish(job);
			this.discard(layer, cmd, page);
			this.report(err, o.label);
			return null;
		}
		this.fill(layer, result.images, o.params, o.refit);
		o.done?.(layer, page);
		this.finish(job);
		this.touch(page);
		this.editor.emit('CHANGED_LAYER_VARIATION', { id: layer.id, index: 0 });
		try {
			o.onReceipt?.(result.debitId, result.cost);
		} catch (err) {
			console.error('[generation] receipt listener failed', err);
		}
		if (o.faces) await this.findFaces(layer, page, o.faces === 'frame');
		return layer.id;
	}

	/** Removes a placeholder whose job failed, together with the command that added it. */
	private discard(layer: Img, cmd: Command, page: PageState): void {
		const s = this.editor.state;
		const onScreen = page === s.page;
		if (onScreen && s.selectedId && (s.selectedId === layer.id || layer.find(s.selectedId))) s.select(null);
		const attached = this.pageOf(layer) === page;
		layer.detach();
		for (const stack of [page.history.undoStack, page.history.redoStack]) {
			const i = stack.indexOf(cmd);
			if (i >= 0) stack.splice(i, 1);
		}
		if (attached && onScreen) this.editor.emit('REMOVED_LAYER', { id: layer.id });
		this.touch(page);
	}

	private async ontoSameLayer(o: {
		layer: Img;
		label: string;
		undoLabel: string;
		route: string;
		slow: boolean;
		body: () => Promise<unknown> | unknown;
		apply: (images: GeneratedImage[]) => void;
		faces: false | 'detect' | 'frame';
		/** Extra commands already applied together with `apply` (kept in the same undo step). */
		extra?: () => Command[];
	}): Promise<string | null> {
		const { layer } = o;
		const page = this.pageOf(layer) ?? this.editor.state.page;
		const job = this.begin(layer, o.label, page);
		let result: GenerationResult;
		try {
			result = await this.stream(job, o.route, await o.body(), o.slow);
		} catch (err) {
			this.finish(job);
			this.report(err, o.label);
			return null;
		}
		const attached = this.pageOf(layer) === page;
		const before = imageStateOf(layer);
		const extra = attached && page === this.editor.state.page ? (o.extra?.() ?? []) : [];
		o.apply(result.images);
		layer.touch();
		const after = imageStateOf(layer);
		this.finish(job);
		if (attached) {
			const replace = new ReplaceImageDataCommand(layer.id, before, after, o.undoLabel);
			this.record(page, extra.length ? new CompositeCommand(o.undoLabel, [...extra, replace]) : replace);
		} else {
			// The layer was deleted meanwhile; it keeps the result in case the delete is undone.
			this.touch(page);
		}
		this.editor.emit('CHANGED_LAYER_VARIATION', { id: layer.id, index: layer.data.variationsIdx });
		if (o.faces) {
			const id = layer.imageId;
			await this.findFaces(layer, page, o.faces === 'frame');
			// Keep the recorded "after" in step with what face detection added, so redo restores it too.
			if (id && layer.imageId === id && layer.data.faceStore[id]) {
				after.data.faceStore[id] = cloneData(layer.data.faceStore[id]);
				if (after.transform.size.width === layer.transform.size.width && after.transform.size.height === layer.transform.size.height) {
					after.transform = cloneTransform(layer.transform);
				}
			}
		}
		return layer.id;
	}

	/* ================= operations ================= */

	/**
	 * Text to image. Goes into the given panel (or the selected one) as locked, cover-fitted art
	 * below any text; without a panel it becomes a free layer in the middle of the view.
	 */
	async generate(params: PromptParams, target: GenerateTarget = {}): Promise<string | null> {
		const p = this.checked(params, true);
		if (!p || !this.hasRoom()) return null;
		const state = this.editor.state;
		const wanted = target.panelId === undefined ? (state.selected?.isPanel() ? state.selectedId : null) : target.panelId;
		const found = wanted ? state.find(wanted) : null;
		const panel = found?.isPanel() ? found : null;
		if (typeof target.panelId === 'string' && !panel) {
			this.editor.notify({ kind: 'error', message: 'That panel is not on this page any more.' });
			return null;
		}
		const size =
			p.width && p.height
				? { width: Math.round(p.width), height: Math.round(p.height) }
				: panel
					? pickGenerationSize(panel.width, panel.height)
					: { ...DEFAULT_GENERATION_SIZE };
		const seed = resolveSeed(p.seed);
		const gp = toGenerationParams('txt2img', p, size, seed);
		const place = panel ? this.panelPlaceholder(panel, size, gp, 'Generated image') : this.freePlaceholder(size, gp, 'Generated image');
		const body: Txt2ImgRequest = this.requestBase(p, size, seed);
		return this.intoNewLayer({
			place,
			label: 'Generating',
			route: ROUTES.txt2img,
			slow: !!this.modelInfo(p.model)?.slow,
			params: gp,
			refit: panel ? 'cover' : 'centre',
			faces: 'frame',
			select: target.select !== false,
			body: () => body,
			onReceipt: target.onReceipt
		});
	}

	/** More pictures from the layer's own settings, added to the same layer as variations. */
	async moreVariations(layerId: string, overrides: Partial<PromptParams> = {}): Promise<string | null> {
		const layer = this.image(layerId, 'make variations');
		if (!layer) return null;
		const base = layer.data.params;
		if (!base || !(overrides.prompt ?? base.prompt).trim()) {
			this.editor.notify({ kind: 'info', message: 'This picture was not made from a prompt. Use image to image to make variations of it.' });
			return null;
		}
		if (base.op === 'edit' && overrides.prompt === undefined && layer.imageId) return this.edit(layerId, base.prompt, overrides.model ?? base.model);
		const p = this.checked(
			{
				model: base.model,
				prompt: base.prompt,
				negativePrompt: base.negativePrompt,
				steps: base.steps,
				guidance: base.guidance,
				count: base.count,
				loras: base.loras,
				referenceImageIds: base.referenceImageIds,
				qualityTags: base.qualityTags,
				width: base.width,
				height: base.height,
				...overrides,
				// Walk the seed forward so the new pictures differ from the ones already there.
				seed: overrides.seed === undefined ? base.seed + Math.max(1, layer.data.variations.length) : overrides.seed
			},
			true
		);
		if (!p || !this.hasRoom()) return null;
		const size = snapSize(p.width ?? base.width, p.height ?? base.height);
		const seed = resolveSeed(p.seed);
		const gp = toGenerationParams('txt2img', p, size, seed);
		const body: Txt2ImgRequest = this.requestBase(p, size, seed);
		return this.ontoSameLayer({
			layer,
			label: 'Generating',
			undoLabel: 'Add variations',
			route: ROUTES.txt2img,
			slow: !!this.modelInfo(p.model)?.slow,
			body: () => body,
			apply: (images) => this.append(layer, images, gp),
			faces: 'frame'
		});
	}

	/** Redraws a picture from itself and a prompt. `strength` 0 to 1: how far it may move from the source. */
	async imageToImage(layerId: string, params: PromptParams, strength: number, asNewLayer = false): Promise<string | null> {
		const layer = this.withPicture(layerId, 'use image to image');
		const p = layer ? this.checked(params, false) : null;
		if (!layer || !p || !this.hasRoom()) return null;
		const size = p.width && p.height ? snapSize(p.width, p.height, 4096) : snapSize(layer.originalSize.width, layer.originalSize.height);
		const seed = resolveSeed(p.seed);
		const k = Math.min(1, Math.max(0, Number.isFinite(strength) ? strength : 0.7));
		const gp = toGenerationParams('img2img', p, size, seed, k);
		const body = async (): Promise<Img2ImgRequest> => ({ ...this.requestBase(p, size, seed), image: await this.source(layer), strength: k });
		const slow = !!this.modelInfo(p.model)?.slow;
		if (!asNewLayer) {
			return this.ontoSameLayer({
				layer,
				label: 'Redrawing',
				undoLabel: 'Image to image',
				route: ROUTES.img2img,
				slow,
				body,
				apply: (images) => this.append(layer, images, gp),
				faces: 'detect'
			});
		}
		const t = cloneTransform(layer.transform);
		if (!layer.clipped) {
			t.x += 10;
			t.y += 10;
		}
		const place = this.siblingPlaceholder(layer, t, layer.originalSize, gp, `${layer.name} (redrawn)`, 1);
		place.layer.locked = layer.locked;
		return this.intoNewLayer({ place, label: 'Redrawing', route: ROUTES.img2img, slow, params: gp, refit: 'keep', faces: 'detect', select: true, body });
	}

	/** Redraws one face at high resolution. The result is a "Face" layer clipped into the image over the face box. */
	async enhanceFace(layerId: string, faceIdx: number, prompt: string, strength: number): Promise<string | null> {
		const layer = this.withPicture(layerId, 'enhance a face');
		if (!layer || !this.hasRoom()) return null;
		let faces = facesOf(layer);
		if (!faces.length) faces = await this.detectFaces(layerId);
		const face = faces[faceIdx];
		if (!face) {
			this.editor.notify({ kind: 'info', message: faces.length ? 'Pick one of the faces first.' : 'No face was found in this picture.' });
			return null;
		}
		if (!this.hasRoom() || this.isBusy(layer.id)) return null;
		// A square around the face with room for hair and chin.
		const [fx, fy, fw, fh] = face.bbox;
		const side = Math.max(fw, fh) * 1.6;
		const region = clampRect({ x: fx + fw / 2 - side / 2, y: fy + fh / 2 - side / 2, width: side, height: side }, layer.originalSize);
		if (!region) {
			this.editor.notify({ kind: 'error', message: 'That face is outside the picture.' });
			return null;
		}
		const size = snapSize(region.width * (1024 / Math.max(region.width, region.height)), region.height * (1024 / Math.max(region.width, region.height)), 1024);
		const base = layer.data.params;
		const info = this.modelInfo(base?.model ?? '') ?? this.modelInfo(this.models.defaultModel);
		if (!info) {
			this.editor.notify({ kind: 'error', message: 'Pick a model first.' });
			return null;
		}
		const p: PromptParams = {
			model: info.id,
			prompt: prompt.trim() || base?.prompt || 'detailed face',
			negativePrompt: base?.negativePrompt ?? '',
			steps: info.defaultSteps,
			guidance: info.defaultGuidance,
			seed: -1,
			count: 1,
			loras: base?.loras ?? [],
			referenceImageIds: [],
			qualityTags: true
		};
		const seed = resolveSeed(p.seed);
		const k = Math.min(1, Math.max(0, Number.isFinite(strength) ? strength : 0.5));
		const gp = toGenerationParams('face', p, size, seed, k);
		// Clipped into an image, a layer lives in that image's pixel space.
		const faceLayer = createImageLayer({
			x: region.x,
			y: region.y,
			width: region.width,
			height: region.height,
			originalWidth: size.width,
			originalHeight: size.height,
			params: gp,
			name: 'Face'
		});
		faceLayer.locked = true;
		// A soft edge so the redrawn face blends into the picture around it.
		faceLayer.data.maskParams = { mask: [], blurRadius: 50, feathering: 0.1, fullImage: false };
		return this.intoNewLayer({
			place: { layer: faceLayer, add: { containerId: layer.id, clipped: true } },
			label: 'Enhancing face',
			route: ROUTES.img2img,
			slow: info.slow,
			params: gp,
			refit: 'keep',
			faces: false,
			select: false,
			body: async (): Promise<Img2ImgRequest> => {
				const crop = await cropLayerRegion(layer, this.editor.images, region);
				if (!crop) throw new Error('The picture could not be read.');
				const canvas = createCanvas(size.width, size.height);
				const ctx = context2d(canvas);
				ctx.imageSmoothingQuality = 'high';
				ctx.drawImage(crop, 0, 0, canvas.width, canvas.height);
				return { ...this.requestBase(p, size, seed), image: { dataUrl: canvas.toDataURL('image/jpeg', 0.92) }, strength: k };
			}
		});
	}

	/**
	 * Repaints the masked part of a picture from a prompt. The mask is what was painted on the layer,
	 * or the marquee when nothing was painted. The result is an "Inpaint" layer clipped into the
	 * source at the same place, showing only the repainted area.
	 */
	async inpaint(layerId: string, params: PromptParams): Promise<string | null> {
		const layer = this.withPicture(layerId, 'inpaint');
		const p = layer ? this.checked(params, true) : null;
		if (!layer || !p) return null;
		const mask = this.maskFor(layer);
		if (!mask) {
			this.editor.notify({ kind: 'info', message: 'Paint over the area to change with the brush, or drag a selection around it.' });
			return null;
		}
		if (!this.hasRoom()) return null;
		const original = { width: Math.round(layer.originalSize.width), height: Math.round(layer.originalSize.height) };
		const seed = resolveSeed(p.seed);
		const gp = toGenerationParams('inpaint', p, original, seed, 1);
		const result = createImageLayer({ x: 0, y: 0, width: original.width, height: original.height, params: gp, name: 'Inpaint' });
		result.locked = true;
		result.data.maskParams = mask.overlay;
		const painted = layer.data.maskParams;
		return this.intoNewLayer({
			place: { layer: result, add: { containerId: layer.id, clipped: true } },
			label: 'Inpainting',
			route: ROUTES.inpaint,
			slow: !!this.modelInfo(p.model)?.slow,
			params: gp,
			// The result stays in the source's pixel space so the mask lines up whatever size comes back.
			refit: 'fixed',
			faces: false,
			select: false,
			body: async (): Promise<InpaintRequest> => ({
				...this.requestBase(p, original, seed),
				image: await this.source(layer),
				mask: { dataUrl: mask.dataUrl },
				strength: 1
			}),
			done: (_result, page) => {
				// The selection box has done its job too.
				if (mask.marquee && page === this.editor.state.page) this.editor.clearMarquee();
				// The painted mask has done its job; clear it so it does not cover the result.
				if (!painted || layer.data.maskParams !== painted || this.pageOf(layer) !== page) return;
				delete layer.data.maskParams;
				layer.touch();
				this.record(page, new SetDataCommand(layer.id, { maskParams: painted }, { maskParams: undefined }, undefined, 'Clear mask'));
			}
		});
	}

	/** Removes whatever is under the mask (painted, or the marquee) and fills the hole. Replaces the picture. */
	async erase(layerId: string): Promise<string | null> {
		const layer = this.withPicture(layerId, 'erase');
		if (!layer) return null;
		const mask = this.maskFor(layer);
		if (!mask) {
			this.editor.notify({ kind: 'info', message: 'Paint over what should disappear with the brush, or drag a selection around it.' });
			return null;
		}
		if (!this.hasRoom()) return null;
		return this.ontoSameLayer({
			layer,
			label: 'Erasing',
			undoLabel: 'Erase',
			route: ROUTES.erase,
			slow: false,
			body: async (): Promise<EraseRequest> => {
				const body: EraseRequest = { image: await this.source(layer), mask: { dataUrl: mask.dataUrl } };
				if (this.workspaceId) body.workspaceId = this.workspaceId;
				return body;
			},
			extra: () => this.mergeOverlays(layer),
			apply: (images) => {
				this.replaceCurrent(layer, images[0], blankParams('erase', layer), true);
				delete layer.data.maskParams;
				if (mask.marquee && this.pageOf(layer) === this.editor.state.page) this.editor.clearMarquee();
			},
			faces: false
		});
	}

	/**
	 * Earlier results clipped into the layer were part of the picture that was sent, so they are
	 * now part of what came back. Takes them out (as an undoable step) so they do not cover it.
	 */
	private mergeOverlays(layer: Img): Command[] {
		const overlays = layer.clippedLayers.filter((l) => l.isImage() && l.visible && !!l.imageId);
		if (!overlays.length) return [];
		const cmd = new ReplaceClippedCommand(
			layer.id,
			layer.clippedLayers.filter((l) => !overlays.includes(l)),
			'Merge into picture'
		);
		cmd.execute(this.editor.state);
		return [cmd];
	}

	/** A sharper copy at twice the pixel size, as a new layer above the source with the same size on the page. */
	async upscale(layerId: string): Promise<string | null> {
		const layer = this.withPicture(layerId, 'upscale');
		if (!layer || !this.hasRoom()) return null;
		const scale = 2;
		const original = { width: Math.round(layer.originalSize.width * scale), height: Math.round(layer.originalSize.height * scale) };
		const gp = blankParams('upscale', layer, original);
		const place = this.siblingPlaceholder(layer, cloneTransform(layer.transform), original, gp, `${layer.name} (upscaled)`, 1);
		place.layer.locked = layer.locked;
		place.layer.data.filterParams = { ...layer.data.filterParams };
		return this.intoNewLayer({
			place,
			label: 'Upscaling',
			route: ROUTES.upscale,
			slow: false,
			params: gp,
			refit: 'keep',
			faces: false,
			select: true,
			body: async (): Promise<UpscaleRequest> => {
				const body: UpscaleRequest = { image: await this.source(layer), scale };
				if (this.workspaceId) body.workspaceId = this.workspaceId;
				return body;
			}
		});
	}

	/** Changes the picture by a written instruction. The results are variations on the same layer. */
	async edit(layerId: string, instruction: string, model: string): Promise<string | null> {
		const layer = this.withPicture(layerId, 'edit');
		if (!layer) return null;
		const text = instruction.trim();
		if (!text) {
			this.editor.notify({ kind: 'info', message: 'Describe the change you want first.' });
			return null;
		}
		const info = this.modelInfo(model || this.models.defaultEditModel);
		if (!info || !info.canEdit) {
			this.editor.notify({ kind: 'error', message: 'Pick a model that can edit pictures.' });
			return null;
		}
		if (!this.hasRoom()) return null;
		const gp = blankParams('edit', layer, { model: info.id, prompt: text, negativePrompt: '', seed: resolveSeed(-1), loras: [], referenceImageIds: [] });
		return this.ontoSameLayer({
			layer,
			label: 'Editing',
			undoLabel: 'Edit picture',
			route: ROUTES.edit,
			slow: info.slow,
			body: async (): Promise<EditRequest> => {
				const body: EditRequest = { image: await this.source(layer), instruction: text, model: info.id, count: 1 };
				if (this.workspaceId) body.workspaceId = this.workspaceId;
				return body;
			},
			apply: (images) => {
				this.append(layer, images, gp);
				layer.data.lastEditPrompt = text;
				layer.data.lastEditModel = info.id;
			},
			faces: 'detect'
		});
	}

	/** Cuts out the background, or swaps it for one described by `prompt`. Replaces the picture. */
	async background(layerId: string, mode: 'remove' | 'replace', prompt?: string): Promise<string | null> {
		const layer = this.withPicture(layerId, 'change the background');
		if (!layer) return null;
		const text = (prompt ?? '').trim();
		if (mode === 'replace' && !text) {
			this.editor.notify({ kind: 'info', message: 'Describe the new background first.' });
			return null;
		}
		if (!this.hasRoom()) return null;
		return this.ontoSameLayer({
			layer,
			label: mode === 'remove' ? 'Removing background' : 'Changing background',
			undoLabel: mode === 'remove' ? 'Remove background' : 'Change background',
			route: ROUTES.background,
			slow: false,
			body: async (): Promise<BackgroundRequest> => {
				const body: BackgroundRequest = { image: await this.source(layer), mode };
				if (mode === 'replace') body.prompt = text;
				if (this.workspaceId) body.workspaceId = this.workspaceId;
				return body;
			},
			extra: () => this.mergeOverlays(layer),
			apply: (images) => this.replaceCurrent(layer, images[0], blankParams('background', layer, mode === 'replace' ? { prompt: text } : {}), true),
			faces: false
		});
	}

	/** Paints the parts of a panel its picture does not reach. The result is a new layer covering the panel. */
	async outpaintToPanel(layerId: string, params: PromptParams): Promise<string | null> {
		const layer = this.withPicture(layerId, 'fill the panel');
		const p = layer ? this.checked(params, false) : null;
		if (!layer || !p) return null;
		const panel = layer.clipped && layer.container?.isPanel() ? (layer.container as Panel) : null;
		if (!panel) {
			this.editor.notify({ kind: 'info', message: 'Put the picture in a panel first.' });
			return null;
		}
		if (!this.hasRoom()) return null;
		const size = p.width && p.height ? snapSize(p.width, p.height) : pickGenerationSize(panel.width, panel.height);
		const seed = resolveSeed(p.seed);
		const steps = Math.max(p.steps, 30);
		const gp = toGenerationParams('outpaint', { ...p, steps, count: 1 }, size, seed, 1);
		const place = this.panelPlaceholder(panel, size, gp, 'Outpaint', layer.indexInContainer() + 1);
		return this.intoNewLayer({
			place,
			label: 'Filling the panel',
			route: ROUTES.inpaint,
			slow: !!this.modelInfo(p.model)?.slow,
			params: gp,
			refit: 'cover',
			// The new picture has to stay lined up with the old one, so it is not re-framed on faces.
			faces: 'detect',
			select: true,
			body: async (): Promise<InpaintRequest> => {
				const inputs = await buildOutpaintInputs(panel, layer, this.editor.images, size);
				if (!inputs) throw new Stop('The picture already fills the panel.');
				return {
					...this.requestBase({ ...p, steps, count: 1 }, { width: inputs.width, height: inputs.height }, seed),
					image: { dataUrl: inputs.image },
					mask: { dataUrl: inputs.mask },
					strength: 1
				};
			}
		});
	}

	/** Text to image that follows a pose. The picture takes the pose layer's place, just below it. */
	async fromPose(poseLayerId: string, params: PromptParams): Promise<string | null> {
		const found = this.editor.state.find(poseLayerId);
		const pose = found?.isPose() ? (found as Layer<PoseLayerData>) : null;
		if (!pose) {
			this.editor.notify({ kind: 'error', message: 'Select a pose layer first.' });
			return null;
		}
		const checked = this.checked(params, true);
		if (!checked || !this.hasRoom()) return null;
		const p = { ...checked };
		if (pose.data.forceFullBody) p.prompt = `${p.prompt.replace(/,?\s*upper body/gi, '').trim()}, full body`;
		const size = p.width && p.height ? snapSize(p.width, p.height) : pickGenerationSize(pose.width, pose.height);
		const seed = resolveSeed(p.seed);
		const gp = toGenerationParams('pose2img', p, size, seed);
		const place = this.siblingPlaceholder(pose, cloneTransform(pose.transform), size, gp, 'Generated image', 0);
		return this.intoNewLayer({
			place,
			label: 'Generating from pose',
			route: ROUTES.txt2img,
			slow: !!this.modelInfo(p.model)?.slow,
			params: gp,
			refit: 'keep',
			faces: 'detect',
			select: false,
			body: (): Txt2ImgRequest => {
				// The control picture: the skeleton on black.
				const canvas = createCanvas(size.width, size.height);
				const ctx = context2d(canvas);
				ctx.fillStyle = '#000000';
				ctx.fillRect(0, 0, canvas.width, canvas.height);
				ctx.scale(canvas.width / Math.max(1, pose.width), canvas.height / Math.max(1, pose.height));
				drawPoseSkeleton(ctx, pose, { lineWidth: Math.max(2, pose.width / 128), background: '#000000' });
				return { ...this.requestBase(p, size, seed), controlImage: { dataUrl: canvas.toDataURL('image/png') }, controlType: 'pose' };
			}
		});
	}

	/**
	 * Text to image that follows a sketch. When the drawing sits over a panel the picture goes into
	 * that panel; otherwise it becomes a layer under the drawing, around the strokes.
	 */
	async fromSketch(sketchLayerId: string, params: PromptParams): Promise<string | null> {
		const found = this.editor.state.find(sketchLayerId);
		const sketch = found?.isSketch() ? (found as Layer<SketchLayerData>) : null;
		if (!sketch) {
			this.editor.notify({ kind: 'error', message: 'Select a sketch layer first.' });
			return null;
		}
		const bounds = strokeBounds(sketch);
		if (!bounds) {
			this.editor.notify({ kind: 'info', message: 'Draw something first.' });
			return null;
		}
		const p = this.checked(params, true);
		if (!p || !this.hasRoom()) return null;

		const middle = localToWorld(sketch, { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
		const panel = sketch.clipped ? null : this.editor.panelAt(middle);

		let size: Size;
		let region: Rect;
		let place: { layer: Img; add: AddOptions };
		const seed = resolveSeed(p.seed);
		let gp: GenerationParams;
		if (panel) {
			size = p.width && p.height ? snapSize(p.width, p.height) : pickGenerationSize(panel.width, panel.height);
			gp = toGenerationParams('sketch2img', p, size, seed);
			place = this.panelPlaceholder(panel, size, gp, 'Generated image');
			// The part of the sketch that the cover-fitted picture will occupy, in sketch units.
			const fit = coverFit(panel, size.width, size.height);
			const origin = worldToLocal(sketch, localToWorld(panel, { x: fit.x, y: fit.y }));
			const far = worldToLocal(sketch, localToWorld(panel, { x: fit.x + fit.width, y: fit.y + fit.height }));
			region = { x: origin.x, y: origin.y, width: far.x - origin.x, height: far.y - origin.y };
		} else {
			const pad = Math.max(16, Math.max(bounds.width, bounds.height) * 0.1);
			const padded = { x: bounds.x - pad, y: bounds.y - pad, width: bounds.width + pad * 2, height: bounds.height + pad * 2 };
			size = p.width && p.height ? snapSize(p.width, p.height) : pickGenerationSize(padded.width, padded.height);
			region = matchAspect(padded, size);
			gp = toGenerationParams('sketch2img', p, size, seed);
			const t: Transform = {
				x: sketch.transform.x + region.x,
				y: sketch.transform.y + region.y,
				size: { width: region.width, height: region.height },
				rotation: 0
			};
			place = this.siblingPlaceholder(sketch, t, size, gp, 'Generated image', 0);
		}
		if (!(region.width > 1) || !(region.height > 1)) {
			this.editor.notify({ kind: 'error', message: 'The sketch is too small to work from.' });
			return null;
		}
		return this.intoNewLayer({
			place,
			label: 'Generating from sketch',
			route: ROUTES.txt2img,
			slow: !!this.modelInfo(p.model)?.slow,
			params: gp,
			refit: panel ? 'cover' : 'keep',
			faces: panel ? 'frame' : 'detect',
			select: false,
			body: (): Txt2ImgRequest => {
				// The control picture: the strokes on white.
				const canvas = createCanvas(size.width, size.height);
				const ctx = context2d(canvas);
				ctx.fillStyle = '#ffffff';
				ctx.fillRect(0, 0, canvas.width, canvas.height);
				const kx = canvas.width / region.width;
				const ky = canvas.height / region.height;
				ctx.setTransform(kx, 0, 0, ky, -region.x * kx, -region.y * ky);
				ctx.drawImage(getSketchCanvas(sketch), 0, 0, sketch.width, sketch.height);
				ctx.setTransform(1, 0, 0, 1, 0, 0);
				return { ...this.requestBase(p, size, seed), controlImage: { dataUrl: canvas.toDataURL('image/png') }, controlType: 'sketch' };
			}
		});
	}

	/** Reads the pose of the person in a picture and adds it as a pose layer over the image. */
	async estimatePoseFor(imageLayerId: string): Promise<string | null> {
		const layer = this.withPicture(imageLayerId, 'read a pose from');
		if (!layer) return null;
		const page = this.pageOf(layer) ?? this.editor.state.page;
		const marker = newId();
		layer.runtime = { ...newImageRuntime(), status: 'loading', label: 'Reading pose', jobId: marker };
		this.editor.invalidate();
		let body: Awaited<ReturnType<typeof estimatePose>> = null;
		let size: Size = { width: 0, height: 0 };
		try {
			const bitmap = await this.editor.images.load(layer.imageId!);
			size = bitmapSize(bitmap);
			body = await estimatePose(bitmap);
		} catch (err) {
			this.report(err, 'Reading the pose');
			return null;
		} finally {
			if (layer.runtime?.jobId === marker) layer.runtime = newImageRuntime();
			this.editor.invalidate();
		}
		if (!body || !(size.width > 0) || !(size.height > 0)) {
			this.editor.notify({ kind: 'info', message: 'No person was found in this picture.' });
			return null;
		}
		if (this.pageOf(layer) !== page || !layer.container) return null;
		// Bitmap pixels -> the layer's own units.
		const kx = layer.width / size.width;
		const ky = layer.height / size.height;
		const candidate = body.candidate.map(([x, y]) => (x < 0 && y < 0 ? [x, y] : [x * kx, y * ky])) as [number, number][];
		const t = layer.transform;
		const pose = createPoseLayer(t.x, t.y, layer.width, layer.height, { candidate, subset: body.subset });
		pose.transform.rotation = t.rotation;
		pose.data.pairedLayerId = layer.id;
		const add: AddOptions = { containerId: layer.container.id, clipped: layer.clipped, index: layer.indexInContainer() + 1 };
		if (page === this.editor.state.page) {
			this.editor.state.execute(new AddPoseCommand(pose, add));
			this.editor.select(pose.id);
		} else {
			if (layer.clipped) layer.container.addClipped(pose, add.index);
			else layer.container.addChild(pose, add.index);
			this.touch(page);
		}
		return pose.id;
	}
}
