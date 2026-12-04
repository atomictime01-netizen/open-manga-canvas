/**
 * What the renderer draws for an image layer:
 *
 *   current variation -> mask applied as alpha (when data.maskParams is set and not fullImage)
 *                     -> adjustments (when any filter value is non-zero)
 *
 * Results are cached per layer and rebuilt only when the picture, the mask or the filter values change.
 */
import type { Bitmap, ImageSource } from '../host';
import type { Layer } from '../layers';
import type { ImageLayerData, MaskParams, Size } from '../types';
import { applyFilters, hasActiveFilters } from './filters';
import { loadMaskImage, maskImageReady, renderMaskAlpha } from './mask';
import { bitmapSize, context2d, createCanvas } from './pixels';

interface DisplayEntry {
	source: Bitmap;
	revision: number;
	/** Filter values: cheap, so compared on every draw even when the revision did not move. */
	filters: string;
	/** Picture id, size and mask. */
	signature: string;
	out: Bitmap;
}

/** Keyed by the layer object, so entries disappear with their layers. */
const displayCache = new WeakMap<Layer, DisplayEntry>();
/** Layers whose maskImage is being decoded, with the data URL being waited for. */
const pendingMasks = new WeakMap<Layer, string>();

/** Small non-cryptographic hash (FNV-1a) used to notice changes cheaply. */
function fnv(seed: number, value: number): number {
	return Math.imul(seed ^ (value & 0xffffffff), 16777619) >>> 0;
}

function maskSignature(mask: MaskParams): string {
	let h = 2166136261;
	const dabs = Array.isArray(mask.mask) ? mask.mask : [];
	for (const d of dabs) {
		h = fnv(h, Math.round(d.x * 8));
		h = fnv(h, Math.round(d.y * 8));
		h = fnv(h, Math.round(d.radius * 8));
	}
	let img = '';
	const url = mask.maskImage;
	if (url) {
		// Sample the data URL rather than hashing megabytes of it.
		let hi = 2166136261;
		const step = Math.max(1, Math.floor(url.length / 4096));
		for (let i = 0; i < url.length; i += step) hi = fnv(hi, url.charCodeAt(i));
		img = `${url.length}:${hi}`;
	}
	return `${dabs.length}:${h}:${mask.blurRadius}:${mask.feathering}:${img}`;
}

function filterSignature(data: ImageLayerData): string {
	const f = data.filterParams;
	if (!f) return '';
	return `${f.exposure},${f.saturation},${f.contrast},${f.highlights},${f.shadows},${f.whites},${f.blacks},${f.vignette},${f.grain}`;
}

function signatureOf(id: string, mask: MaskParams | null, originalSize: Size): string {
	return `${id}|${originalSize.width}x${originalSize.height}|${mask ? maskSignature(mask) : ''}`;
}

/** The source with its alpha multiplied by the mask. */
export function applyMask(source: Bitmap, mask: MaskParams, originalSize?: Size): HTMLCanvasElement {
	const { width, height } = bitmapSize(source);
	const canvas = createCanvas(width, height);
	const ctx = context2d(canvas);
	ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
	const scale = {
		x: originalSize && originalSize.width > 0 ? canvas.width / originalSize.width : 1,
		y: originalSize && originalSize.height > 0 ? canvas.height / originalSize.height : 1
	};
	ctx.globalCompositeOperation = 'destination-in';
	ctx.drawImage(renderMaskAlpha(mask, canvas.width, canvas.height, scale), 0, 0);
	ctx.globalCompositeOperation = 'source-over';
	return canvas;
}

const activeMask = (data: ImageLayerData): MaskParams | null =>
	data.maskParams && !data.maskParams.fullImage ? data.maskParams : null;

/**
 * The bitmap to draw for an image layer, or null while its picture (or its mask picture) is not
 * loaded yet. Asking starts the load; the image source's onLoad listeners fire when it is worth
 * asking again.
 */
export function getDisplayBitmap(layer: Layer<ImageLayerData>, images: ImageSource): Bitmap | null {
	const id = layer.imageId;
	if (!id) return null;
	const source = images.peek(id);
	if (!source) return null;

	const data = layer.data;
	const mask = activeMask(data);
	const filtered = hasActiveFilters(data.filterParams);
	if (!mask && !filtered) {
		displayCache.delete(layer);
		return source;
	}

	const hit = displayCache.get(layer);
	const filters = filterSignature(data);
	if (hit && hit.source === source && hit.filters === filters && hit.revision === layer.revision) return hit.out;
	const signature = signatureOf(id, mask, layer.originalSize);
	if (hit && hit.source === source && hit.filters === filters && hit.signature === signature) {
		// Something else on the layer changed (it moved, was renamed ...): the pixels are still right.
		hit.revision = layer.revision;
		return hit.out;
	}

	if (mask && !maskImageReady(mask)) {
		// The mask picture decodes asynchronously. Draw nothing rather than the unmasked picture, and
		// re-announce the image once the mask is ready so the canvas repaints.
		const url = mask.maskImage as string;
		if (pendingMasks.get(layer) !== url) {
			pendingMasks.set(layer, url);
			void loadMaskImage(mask).then(() => {
				if (pendingMasks.get(layer) === url) pendingMasks.delete(layer);
				if (images.status(id) === 'ready') {
					const current = images.peek(id);
					if (current) images.put(id, current);
				}
			});
		}
		return null;
	}

	let out: Bitmap = source;
	try {
		if (mask) out = applyMask(out, mask, layer.originalSize);
		if (filtered) out = applyFilters(out, data.filterParams);
	} catch (err) {
		// Keep what was produced so far (at worst the plain picture) and do not retry on every frame.
		console.warn('Image layer could not be masked or filtered', err);
	}
	displayCache.set(layer, { source, revision: layer.revision, filters, signature, out });
	return out;
}

/**
 * Loads everything the layer needs (its picture and its mask picture) and returns the display bitmap.
 * Null when the layer has no picture or it cannot be loaded.
 */
export async function prepareLayerBitmap(layer: Layer<ImageLayerData>, images: ImageSource): Promise<Bitmap | null> {
	const id = layer.imageId;
	if (!id) return null;
	try {
		await images.load(id);
	} catch {
		return null;
	}
	const mask = activeMask(layer.data);
	if (mask) await loadMaskImage(mask);
	return getDisplayBitmap(layer, images);
}

/** Forgets the cached result for a layer (it is rebuilt on the next draw). */
export function invalidateDisplayBitmap(layer: Layer): void {
	displayCache.delete(layer);
}
