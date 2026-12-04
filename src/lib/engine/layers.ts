import { DEFAULT_FILTERS, DEFAULT_TEXT_DATA } from './constants';
import type {
	GenerationParams,
	ImageLayerData,
	LayerDoc,
	LayerType,
	PanelLayerData,
	PoseBody,
	PoseLayerData,
	Size,
	SketchLayerData,
	TextLayerData,
	Transform,
	Vec
} from './types';

const ID_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';

/** 9 random base-36 characters. */
export function newId(): string {
	let out = '';
	const buf = new Uint8Array(9);
	if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(buf);
	else for (let i = 0; i < 9; i++) buf[i] = Math.floor(Math.random() * 256);
	for (let i = 0; i < 9; i++) out += ID_CHARS[buf[i] % 36];
	return out;
}

export function newUuid(): string {
	if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
	return `${newId()}-${newId()}-${Date.now().toString(36)}`;
}

/** Runtime-only state of an image layer. Never saved. */
export interface ImageRuntime {
	status: 'idle' | 'loading' | 'generating' | 'error';
	/** 0 to 1. */
	progress: number;
	queuePosition: number | null;
	/** Live preview frame while generating. */
	preview: CanvasImageSource | null;
	error: string | null;
	/** Label shown on the overlay ("Upscaling", "Queued" ...). */
	label: string | null;
	jobId: string | null;
}

export const newImageRuntime = (): ImageRuntime => ({
	status: 'idle',
	progress: 0,
	queuePosition: null,
	preview: null,
	error: null,
	label: null,
	jobId: null
});

/** Runtime-only state of a text layer. Never saved. */
export interface TextRuntime {
	userPositioned: boolean;
	userResized: boolean;
	lastMaxWidth: number;
	lastMaxHeight: number;
}

export class Layer<D = any> {
	id: string;
	type: LayerType;
	name: string;
	transform: Transform;
	originalSize: Size;
	visible = true;
	locked = false;
	/** Drawn inside this layer's shape. Index 0 is at the bottom. */
	clippedLayers: Layer[] = [];
	/** Groups only. Index 0 is at the bottom. */
	children: Layer[] = [];
	data: D;

	/** Runtime: the group this layer is a child of, or the layer it is clipped into. */
	container: Layer | null = null;
	/** Runtime: true when this layer sits in container.clippedLayers. */
	clipped = false;

	/** Runtime, IMAGE only. */
	runtime: ImageRuntime | null = null;
	/** Runtime, TEXT only. */
	textRuntime: TextRuntime | null = null;
	/** Runtime: bumped whenever data changes, so renderers can invalidate caches. */
	revision = 0;

	constructor(type: LayerType, name: string, transform: Transform, data: D, id: string = newId()) {
		this.id = id;
		this.type = type;
		this.name = name;
		this.transform = transform;
		this.originalSize = { ...transform.size };
		this.data = data;
		if (type === 'IMAGE') this.runtime = newImageRuntime();
		if (type === 'TEXT')
			this.textRuntime = {
				userPositioned: false,
				userResized: false,
				lastMaxWidth: 0,
				lastMaxHeight: 0
			};
	}

	get width(): number {
		return this.transform.size.width;
	}
	get height(): number {
		return this.transform.size.height;
	}

	touch(): void {
		this.revision++;
	}

	isGroup(): this is Layer<null> {
		return this.type === 'GROUP';
	}
	isImage(): this is Layer<ImageLayerData> {
		return this.type === 'IMAGE';
	}
	isPanel(): this is Layer<PanelLayerData> {
		return this.type === 'PANEL';
	}
	isText(): this is Layer<TextLayerData> {
		return this.type === 'TEXT';
	}
	isPose(): this is Layer<PoseLayerData> {
		return this.type === 'POSE';
	}
	isSketch(): this is Layer<SketchLayerData> {
		return this.type === 'SKETCH';
	}

	/* ----- tree editing: these keep `container` and `clipped` correct ----- */

	addChild(layer: Layer, index: number = this.children.length): void {
		layer.detach();
		layer.container = this;
		layer.clipped = false;
		this.children.splice(Math.max(0, Math.min(index, this.children.length)), 0, layer);
	}

	addClipped(layer: Layer, index: number = this.clippedLayers.length): void {
		layer.detach();
		layer.container = this;
		layer.clipped = true;
		this.clippedLayers.splice(Math.max(0, Math.min(index, this.clippedLayers.length)), 0, layer);
	}

	/** Removes this layer from whatever holds it. Returns the index it had, or -1. */
	detach(): number {
		const c = this.container;
		if (!c) return -1;
		const list = this.clipped ? c.clippedLayers : c.children;
		const i = list.indexOf(this);
		if (i >= 0) list.splice(i, 1);
		this.container = null;
		this.clipped = false;
		return i;
	}

	/** The list this layer currently sits in. */
	siblings(): Layer[] {
		const c = this.container;
		if (!c) return [];
		return this.clipped ? c.clippedLayers : c.children;
	}

	indexInContainer(): number {
		return this.siblings().indexOf(this);
	}

	/** This layer and everything under it (children and clipped layers), depth first. */
	*walk(): Generator<Layer> {
		yield this;
		for (const c of this.children) yield* c.walk();
		for (const c of this.clippedLayers) yield* c.walk();
	}

	find(id: string): Layer | null {
		for (const l of this.walk()) if (l.id === id) return l;
		return null;
	}

	isDescendantOf(other: Layer): boolean {
		let c = this.container;
		while (c) {
			if (c === other) return true;
			c = c.container;
		}
		return false;
	}

	/** Current image id of an image layer, or null. */
	get imageId(): string | null {
		if (this.type !== 'IMAGE') return null;
		const d = this.data as unknown as ImageLayerData;
		return d.variations[d.variationsIdx] ?? null;
	}
}

/* ---------- serialise / deserialise ---------- */

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export function serializeLayer(layer: Layer): LayerDoc {
	return {
		id: layer.id,
		type: layer.type,
		name: layer.name,
		transform: {
			x: layer.transform.x,
			y: layer.transform.y,
			size: { ...layer.transform.size },
			rotation: layer.transform.rotation
		},
		originalSize: { ...layer.originalSize },
		visible: layer.visible,
		locked: layer.locked,
		clippedLayers: layer.clippedLayers.map(serializeLayer),
		children: layer.children.map(serializeLayer),
		data: clone(layer.data)
	};
}

const num = (v: unknown, fallback: number): number =>
	typeof v === 'number' && Number.isFinite(v) ? v : fallback;

function fillData(type: LayerType, raw: any): unknown {
	const d = raw && typeof raw === 'object' ? clone(raw) : {};
	switch (type) {
		case 'GROUP':
			return null;
		case 'IMAGE': {
			const out: ImageLayerData = {
				params: d.params ?? null,
				variations: Array.isArray(d.variations) ? d.variations.filter((v: unknown) => typeof v === 'string') : [],
				variationsIdx: num(d.variationsIdx, 0),
				variationParams: d.variationParams ?? {},
				faceStore: d.faceStore ?? {},
				filterParams: { ...DEFAULT_FILTERS, ...(d.filterParams ?? {}) }
			};
			if (d.maskParams) {
				out.maskParams = {
					mask: Array.isArray(d.maskParams.mask) ? d.maskParams.mask : [],
					maskImage: d.maskParams.maskImage,
					blurRadius: num(d.maskParams.blurRadius, 0),
					feathering: num(d.maskParams.feathering, 0),
					fullImage: !!d.maskParams.fullImage
				};
			}
			if (typeof d.lastEditPrompt === 'string') out.lastEditPrompt = d.lastEditPrompt;
			if (typeof d.lastEditModel === 'string') out.lastEditModel = d.lastEditModel;
			out.variationsIdx = Math.max(0, Math.min(out.variationsIdx, Math.max(0, out.variations.length - 1)));
			return out;
		}
		case 'POSE': {
			const out: PoseLayerData = {
				body: d.body ?? { candidate: [], subset: [] },
				pairedLayerId: d.pairedLayerId ?? null,
				forceFullBody: !!d.forceFullBody
			};
			return out;
		}
		case 'SKETCH': {
			const out: SketchLayerData = {
				brushes: Array.isArray(d.brushes) ? d.brushes : [],
				imgLayerId: d.imgLayerId ?? null
			};
			return out;
		}
		case 'PANEL': {
			const v = Array.isArray(d.vertices) && d.vertices.length === 4 ? d.vertices : null;
			const out: PanelLayerData = {
				vertices: (v ?? [
					{ x: 0, y: 0 },
					{ x: 512, y: 0 },
					{ x: 512, y: 512 },
					{ x: 0, y: 512 }
				]) as [Vec, Vec, Vec, Vec],
				border: d.border !== false,
				position: num(d.position, -1),
				neighborPanels: {
					left: d.neighborPanels?.left ?? [],
					right: d.neighborPanels?.right ?? [],
					top: d.neighborPanels?.top ?? [],
					bottom: d.neighborPanels?.bottom ?? []
				},
				ignoreNeighbors: !!d.ignoreNeighbors,
				description: typeof d.description === 'string' ? d.description : ''
			};
			return out;
		}
		case 'TEXT':
			return { ...DEFAULT_TEXT_DATA, ...d } as TextLayerData;
	}
}

const LAYER_TYPES: LayerType[] = ['GROUP', 'IMAGE', 'POSE', 'PANEL', 'TEXT', 'SKETCH'];

/** Builds a runtime layer tree from saved JSON, filling defaults for anything missing. */
export function deserializeLayer(doc: LayerDoc): Layer {
	const type: LayerType = LAYER_TYPES.includes(doc?.type) ? doc.type : 'GROUP';
	const t = doc?.transform ?? ({} as Transform);
	const transform: Transform = {
		x: num(t.x, 0),
		y: num(t.y, 0),
		size: { width: num(t.size?.width, 0), height: num(t.size?.height, 0) },
		rotation: num(t.rotation, 0)
	};
	const layer = new Layer(type, typeof doc?.name === 'string' ? doc.name : type, transform, fillData(type, doc?.data), doc?.id || newId());
	layer.originalSize = {
		width: num(doc?.originalSize?.width, transform.size.width),
		height: num(doc?.originalSize?.height, transform.size.height)
	};
	layer.visible = doc?.visible !== false;
	layer.locked = !!doc?.locked;
	for (const c of doc?.children ?? []) layer.addChild(deserializeLayer(c));
	for (const c of doc?.clippedLayers ?? []) layer.addClipped(deserializeLayer(c));
	return layer;
}

/**
 * Deep copy. With `newIds`, every layer in the copy gets a fresh id and references between
 * copied layers (panel neighbours, tail targets, paired pose layers) are re-pointed.
 */
export function cloneLayer(layer: Layer, newIds = true): Layer {
	const copy = deserializeLayer(serializeLayer(layer));
	if (layer.textRuntime && copy.textRuntime) copy.textRuntime = { ...layer.textRuntime };
	if (!newIds) return copy;
	const map = new Map<string, string>();
	for (const l of copy.walk()) {
		const id = newId();
		map.set(l.id, id);
		l.id = id;
	}
	remapReferences(copy, map);
	return copy;
}

/** Re-points id references inside a subtree after ids changed. Unknown ids are left alone. */
export function remapReferences(root: Layer, map: Map<string, string>): void {
	const m = (id: string) => map.get(id) ?? id;
	for (const l of root.walk()) {
		if (l.isPanel()) {
			const n = l.data.neighborPanels;
			n.left = n.left.map(m);
			n.right = n.right.map(m);
			n.top = n.top.map(m);
			n.bottom = n.bottom.map(m);
		} else if (l.isText()) {
			if (l.data.tailTargetLayerId) l.data.tailTargetLayerId = m(l.data.tailTargetLayerId);
		} else if (l.isPose()) {
			if (l.data.pairedLayerId) l.data.pairedLayerId = m(l.data.pairedLayerId);
		} else if (l.isSketch()) {
			if (l.data.imgLayerId) l.data.imgLayerId = m(l.data.imgLayerId);
		}
	}
}

/* ---------- factories ---------- */

const tf = (x: number, y: number, width: number, height: number, rotation = 0): Transform => ({
	x,
	y,
	size: { width, height },
	rotation
});

export function createGroup(name = 'Group', id?: string): Layer<null> {
	return new Layer<null>('GROUP', name, tf(0, 0, 0, 0), null, id);
}

export function createRoot(): Layer<null> {
	return createGroup('Root', 'root');
}

export function createPanel(x: number, y: number, width: number, height: number, name = 'Panel'): Layer<PanelLayerData> {
	const data = fillData('PANEL', {
		vertices: [
			{ x: 0, y: 0 },
			{ x: width, y: 0 },
			{ x: width, y: height },
			{ x: 0, y: height }
		]
	}) as PanelLayerData;
	return new Layer<PanelLayerData>('PANEL', name, tf(x, y, width, height), data);
}

export function createPanelFromVertices(worldVertices: [Vec, Vec, Vec, Vec], name = 'Panel'): Layer<PanelLayerData> {
	const minX = Math.min(...worldVertices.map((v) => v.x));
	const minY = Math.min(...worldVertices.map((v) => v.y));
	const maxX = Math.max(...worldVertices.map((v) => v.x));
	const maxY = Math.max(...worldVertices.map((v) => v.y));
	const panel = createPanel(minX, minY, maxX - minX, maxY - minY, name);
	panel.data.vertices = worldVertices.map((v) => ({ x: v.x - minX, y: v.y - minY })) as [Vec, Vec, Vec, Vec];
	return panel;
}

export function createImageLayer(opts: {
	x: number;
	y: number;
	width: number;
	height: number;
	originalWidth?: number;
	originalHeight?: number;
	imageIds?: string[];
	params?: GenerationParams | null;
	name?: string;
}): Layer<ImageLayerData> {
	const data = fillData('IMAGE', { variations: opts.imageIds ?? [], params: opts.params ?? null }) as ImageLayerData;
	if (opts.params) for (const id of data.variations) data.variationParams[id] = opts.params;
	const layer = new Layer<ImageLayerData>('IMAGE', opts.name ?? 'Image', tf(opts.x, opts.y, opts.width, opts.height), data);
	layer.originalSize = {
		width: opts.originalWidth ?? opts.width,
		height: opts.originalHeight ?? opts.height
	};
	return layer;
}

export function createTextLayer(x: number, y: number, patch: Partial<TextLayerData> = {}, name = 'Text'): Layer<TextLayerData> {
	const data: TextLayerData = { ...DEFAULT_TEXT_DATA, ...patch };
	return new Layer<TextLayerData>('TEXT', name, tf(x, y, 300, 120), data);
}

/** A standing figure that fills the given box, as an 18-point OpenPose body. */
export function defaultPoseBody(width: number, height: number): PoseBody {
	const pts: [number, number][] = [
		[0.5, 0.1], // nose
		[0.5, 0.2], // neck
		[0.36, 0.2], // r shoulder
		[0.3, 0.37], // r elbow
		[0.27, 0.52], // r wrist
		[0.64, 0.2], // l shoulder
		[0.7, 0.37], // l elbow
		[0.73, 0.52], // l wrist
		[0.42, 0.52], // r hip
		[0.41, 0.74], // r knee
		[0.4, 0.95], // r ankle
		[0.58, 0.52], // l hip
		[0.59, 0.74], // l knee
		[0.6, 0.95], // l ankle
		[0.47, 0.08], // r eye
		[0.53, 0.08], // l eye
		[0.43, 0.1], // r ear
		[0.57, 0.1] // l ear
	];
	return {
		candidate: pts.map(([px, py]) => [px * width, py * height] as [number, number]),
		subset: [pts.map((_, i) => i)]
	};
}

export function createPoseLayer(x: number, y: number, width = 512, height = 768, body?: PoseBody): Layer<PoseLayerData> {
	const data: PoseLayerData = {
		body: body ?? defaultPoseBody(width, height),
		pairedLayerId: null,
		forceFullBody: false
	};
	return new Layer<PoseLayerData>('POSE', 'Pose', tf(x, y, width, height), data);
}

export function createSketchLayer(x: number, y: number, width: number, height: number): Layer<SketchLayerData> {
	return new Layer<SketchLayerData>('SKETCH', 'Sketch', tf(x, y, width, height), { brushes: [], imgLayerId: null });
}

export const cloneTransform = (t: Transform): Transform => ({
	x: t.x,
	y: t.y,
	size: { ...t.size },
	rotation: t.rotation
});

export const cloneData = clone;
