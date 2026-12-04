/**
 * Small helpers shared by the Layer tab panels: running a generation call with a pending flag,
 * finding out whether a layer is busy, estimating a cost, and locating the images a bubble can
 * aim its tail at.
 */
import { hitOrder, hitsLayerShape, worldCenter } from '../../../engine/geometry';
import type { Layer } from '../../../engine/layers';
import type { FaceBox, GenerationOp, ImageLayerData, Rect, TextLayerData } from '../../../engine/types';
import type { EditorSession } from '../session.svelte';

/** Runs one asynchronous action at a time and reports failures as a toast. */
export class LayerTask {
	pending = $state(false);

	constructor(private readonly session: EditorSession) {}

	async run(fn: () => Promise<unknown>): Promise<void> {
		if (this.pending) return;
		this.pending = true;
		try {
			await fn();
		} catch (err) {
			this.session.toast('error', err instanceof Error && err.message ? err.message : 'That did not work. Please try again.');
		} finally {
			this.pending = false;
		}
	}
}

/** Is a generation job running for this layer? Reactive. */
export function isLayerBusy(session: EditorSession, layer: Layer): boolean {
	const queued = session.jobs.some((job) => job.layerId === layer.id);
	return session.read(() => queued || layer.runtime?.status === 'generating');
}

/** The estimated credit cost of an operation, or null when it cannot be estimated. */
export function costOf(
	session: EditorSession,
	op: GenerationOp,
	params: { model?: string; count?: number; mode?: 'remove' | 'replace' } = {}
): number | null {
	try {
		const cost = session.manager.estimateCost(op, params);
		return typeof cost === 'number' && Number.isFinite(cost) ? cost : null;
	} catch {
		return null;
	}
}

/**
 * Image layers a bubble's tail can point into: the image it is clipped to, the images of the
 * panel it sits in, or (for a loose bubble) whatever images lie under its centre.
 */
export function imagesBehind(session: EditorSession, bubble: Layer<TextLayerData>): Layer<ImageLayerData>[] {
	const host = bubble.clipped ? bubble.container : null;
	let found: Layer[];
	if (host && host.type === 'IMAGE') found = [host];
	else if (host && host.type === 'PANEL') found = host.clippedLayers.filter((l) => l.type === 'IMAGE' && l.visible).reverse();
	else {
		const centre = worldCenter(bubble);
		found = hitOrder(session.editor.state.root).filter((l) => l.type === 'IMAGE' && hitsLayerShape(l, centre, 0));
	}
	return found as Layer<ImageLayerData>[];
}

/** Has face detection already run for the image layer's current variation? */
export function facesKnown(image: Layer<ImageLayerData>): boolean {
	const id = image.imageId;
	return !!id && Array.isArray(image.data.faceStore[id]);
}

/**
 * Runs face detection for an image layer; the generation manager stores the result on the layer.
 * Returns false when detection could not run, so the caller does not report "no faces".
 */
export async function findFaces(session: EditorSession, image: Layer<ImageLayerData>): Promise<boolean> {
	if (!image.imageId) return false;
	await session.manager.detectFaces(image.id);
	const live = session.editor.state.find(image.id) as Layer<ImageLayerData> | null;
	return !!live && facesKnown(live);
}

/** One detected face on an image layer's current variation. */
export interface FaceEntry {
	image: Layer<ImageLayerData>;
	imageId: string | null;
	index: number;
	face: FaceBox;
}

/** Every known face of the given image layers, in order. */
export function faceEntries(images: Layer<ImageLayerData>[]): FaceEntry[] {
	const out: FaceEntry[] = [];
	for (const image of images) {
		const imageId = image.imageId;
		const faces = (imageId && image.data.faceStore[imageId]) || [];
		faces.forEach((face, index) => out.push({ image, imageId, index, face }));
	}
	return out;
}

/** A square crop around a face box with some room for hair and chin. Same pixel space as the box. */
export function faceCrop(face: FaceBox): Rect {
	const [x, y, w, h] = face.bbox;
	const side = Math.max(w, h) * 1.5;
	return { x: x + w / 2 - side / 2, y: y + h / 2 - side / 2, width: side, height: side };
}
