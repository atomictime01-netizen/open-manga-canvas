/**
 * Masks (spec section 6, analysis/04 section 8).
 *
 * A mask is a list of brush dabs {x, y, radius} in the image's original pixel space, or a
 * pre-rendered white-on-black picture (maskParams.maskImage). Internally a mask is drawn as white
 * with alpha ("alpha mask"), which is what compositing needs; renderMask() lays that over black to
 * give the white-on-black picture the generation routes expect.
 *
 * blurRadius follows the usual "blur radius" convention: the Gaussian's standard deviation is half of it.
 * feathering below 1 is a fraction that shrinks the mask toward its centre before blurring (0.1 = 10 %),
 * so the soft edge falls inside the painted area; a value of 1 or more is added to the blur radius instead.
 */
import type { MaskParams } from '../types';
import { context2d, createCanvas, loadImageElement } from './pixels';

/* ---------- Gaussian blur on one channel (fallback for browsers without canvas filters) ---------- */

/** Widths of the box blurs whose repetition approximates a Gaussian of the given sigma. */
function boxSizes(sigma: number, passes: number): number[] {
	const ideal = Math.sqrt((12 * sigma * sigma) / passes + 1);
	let lower = Math.floor(ideal);
	if (lower % 2 === 0) lower--;
	lower = Math.max(1, lower);
	const upper = lower + 2;
	const m = Math.round((12 * sigma * sigma - passes * lower * lower - 4 * passes * lower - 3 * passes) / (-4 * lower - 4));
	const sizes: number[] = [];
	for (let i = 0; i < passes; i++) sizes.push(i < m ? lower : upper);
	return sizes;
}

/** One box blur along rows (stride 1) or columns (stride = width). Pixels outside the picture count as 0. */
function boxPass(src: Float32Array, dst: Float32Array, lines: number, length: number, lineStride: number, step: number, radius: number): void {
	const norm = 1 / (radius * 2 + 1);
	for (let line = 0; line < lines; line++) {
		const base = line * lineStride;
		let sum = 0;
		for (let i = 0; i <= radius && i < length; i++) sum += src[base + i * step];
		for (let i = 0; i < length; i++) {
			dst[base + i * step] = sum * norm;
			const add = i + radius + 1;
			const drop = i - radius;
			if (add < length) sum += src[base + add * step];
			if (drop >= 0) sum -= src[base + drop * step];
		}
	}
}

/**
 * Gaussian blur of a single 8-bit channel (three box passes each way). Returns a new array.
 * Values outside the picture are treated as 0, the same as a canvas blur filter.
 */
export function gaussianBlurChannel(values: Uint8ClampedArray | Uint8Array, width: number, height: number, sigma: number): Uint8ClampedArray {
	const out = new Uint8ClampedArray(values.length);
	if (!(sigma > 0) || width <= 0 || height <= 0) {
		out.set(values);
		return out;
	}
	const a = new Float32Array(values.length);
	const b = new Float32Array(values.length);
	for (let i = 0; i < values.length; i++) a[i] = values[i];
	for (const size of boxSizes(sigma, 3)) {
		const radius = (size - 1) / 2;
		if (radius < 1) continue;
		// rows a -> b, then columns b -> a, so the running result is always in `a`
		boxPass(a, b, height, width, width, 1, radius);
		boxPass(b, a, width, height, 1, width, radius);
	}
	for (let i = 0; i < out.length; i++) out[i] = Math.round(a[i]);
	return out;
}

const supportsCanvasFilter = (ctx: CanvasRenderingContext2D): boolean => typeof (ctx as { filter?: unknown }).filter === 'string';

/**
 * A blurred copy of a white alpha mask. Uses the canvas blur filter where the browser has one
 * (not Safari before 18), otherwise blurs the alpha channel in JavaScript.
 */
export function blurAlphaMask(src: HTMLCanvasElement, sigma: number): HTMLCanvasElement {
	if (!(sigma > 0)) return src;
	const out = createCanvas(src.width, src.height);
	const ctx = context2d(out);
	if (supportsCanvasFilter(ctx)) {
		ctx.filter = `blur(${sigma}px)`;
		ctx.drawImage(src, 0, 0);
		ctx.filter = 'none';
		return out;
	}
	const pixels = context2d(src).getImageData(0, 0, src.width, src.height);
	const data = pixels.data;
	const alpha = new Uint8ClampedArray(src.width * src.height);
	for (let i = 0, p = 3; i < alpha.length; i++, p += 4) alpha[i] = data[p];
	const blurred = gaussianBlurChannel(alpha, src.width, src.height, sigma);
	for (let i = 0, p = 0; i < blurred.length; i++, p += 4) {
		data[p] = 255;
		data[p + 1] = 255;
		data[p + 2] = 255;
		data[p + 3] = blurred[i];
	}
	ctx.putImageData(pixels, 0, 0);
	return out;
}

/* ---------- decoded maskImage cache ---------- */

type MaskImageEntry = { state: 'loading'; promise: Promise<void> } | { state: 'ready'; canvas: HTMLCanvasElement } | { state: 'failed' };

const MASK_IMAGE_LIMIT = 24;
const maskImages = new Map<string, MaskImageEntry>();

/** Turns a white-on-black picture into white with alpha = brightness. */
function luminanceToAlpha(img: HTMLImageElement): HTMLCanvasElement {
	const canvas = createCanvas(img.naturalWidth || img.width, img.naturalHeight || img.height);
	const ctx = context2d(canvas, { willReadFrequently: true });
	ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
	const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
	const d = pixels.data;
	for (let i = 0; i < d.length; i += 4) {
		const brightness = (d[i] + d[i + 1] + d[i + 2]) / 3;
		d[i + 3] = Math.round((brightness * d[i + 3]) / 255);
		d[i] = 255;
		d[i + 1] = 255;
		d[i + 2] = 255;
	}
	ctx.putImageData(pixels, 0, 0);
	return canvas;
}

function rememberMaskImage(url: string, entry: MaskImageEntry): void {
	maskImages.delete(url);
	maskImages.set(url, entry);
	while (maskImages.size > MASK_IMAGE_LIMIT) {
		const oldest = maskImages.keys().next().value;
		if (oldest === undefined) break;
		maskImages.delete(oldest);
	}
}

/**
 * Decodes mask.maskImage, if there is one, so that renderMask() can use it. Resolves either way;
 * a picture that cannot be decoded is ignored and the brush dabs are used instead.
 */
export function loadMaskImage(mask: MaskParams | null | undefined): Promise<void> {
	const url = mask?.maskImage;
	if (!url) return Promise.resolve();
	const hit = maskImages.get(url);
	if (hit) return hit.state === 'loading' ? hit.promise : Promise.resolve();
	const promise = loadImageElement(url).then(
		(img) => {
			try {
				rememberMaskImage(url, { state: 'ready', canvas: luminanceToAlpha(img) });
			} catch {
				rememberMaskImage(url, { state: 'failed' });
			}
		},
		() => rememberMaskImage(url, { state: 'failed' })
	);
	rememberMaskImage(url, { state: 'loading', promise });
	return promise;
}

/** False while mask.maskImage is still being decoded. True when there is nothing to wait for. */
export function maskImageReady(mask: MaskParams | null | undefined): boolean {
	const url = mask?.maskImage;
	if (!url) return true;
	const hit = maskImages.get(url);
	return !!hit && hit.state !== 'loading';
}

/* ---------- rendering ---------- */

/** Splits blurRadius and feathering into a Gaussian sigma and a shrink factor. */
export function maskBlurSettings(mask: Pick<MaskParams, 'blurRadius' | 'feathering'>): { sigma: number; shrink: number } {
	const blur = Number.isFinite(mask.blurRadius) ? Math.max(0, mask.blurRadius) : 0;
	const feather = Number.isFinite(mask.feathering) ? Math.max(0, mask.feathering) : 0;
	if (feather >= 1) return { sigma: (blur + feather) / 2, shrink: 1 };
	return { sigma: blur / 2, shrink: 1 - feather };
}

/**
 * The mask as white with alpha, `width` x `height` pixels. `scale` converts the dab coordinates
 * (image original pixels) to canvas pixels; pass it when the canvas is not the original size.
 * With no dabs and no maskImage the mask is the whole picture, shrunk and blurred the same way
 * (a soft-edged rectangle).
 */
export function renderMaskAlpha(mask: MaskParams, width: number, height: number, scale: number | { x: number; y: number } = 1): HTMLCanvasElement {
	const sx = typeof scale === 'number' ? scale : scale.x;
	const sy = typeof scale === 'number' ? scale : scale.y;
	const mean = (Math.abs(sx) + Math.abs(sy)) / 2 || 1;
	const { sigma, shrink } = maskBlurSettings(mask);

	const sharp = createCanvas(width, height);
	const ctx = context2d(sharp);
	const w = sharp.width;
	const h = sharp.height;
	ctx.fillStyle = '#ffffff';

	const image = mask.maskImage ? maskImages.get(mask.maskImage) : undefined;
	const dabs = Array.isArray(mask.mask) ? mask.mask : [];
	if (image && image.state === 'ready') {
		ctx.drawImage(image.canvas, (w * (1 - shrink)) / 2, (h * (1 - shrink)) / 2, w * shrink, h * shrink);
	} else if (dabs.length) {
		if (mask.maskImage && !image) void loadMaskImage(mask);
		ctx.beginPath();
		for (const dab of dabs) {
			const r = Math.max(0.5, dab.radius * mean * shrink);
			const x = dab.x * sx;
			const y = dab.y * sy;
			ctx.moveTo(x + r, y);
			ctx.arc(x, y, r, 0, Math.PI * 2);
		}
		ctx.fill();
	} else {
		if (mask.maskImage && !image) void loadMaskImage(mask);
		ctx.fillRect((w * (1 - shrink)) / 2, (h * (1 - shrink)) / 2, w * shrink, h * shrink);
	}
	return blurAlphaMask(sharp, sigma * mean);
}

/**
 * The mask as a white-on-black picture: white discs from the brush dabs, blurred by blurRadius
 * (and feathering), or the decoded maskImage when the mask has one and loadMaskImage() has finished.
 */
export function renderMask(mask: MaskParams, width: number, height: number, scale: number | { x: number; y: number } = 1): HTMLCanvasElement {
	const out = createCanvas(width, height);
	const ctx = context2d(out);
	ctx.fillStyle = '#000000';
	ctx.fillRect(0, 0, out.width, out.height);
	ctx.drawImage(renderMaskAlpha(mask, width, height, scale), 0, 0);
	return out;
}

/** PNG data URL of renderMask(), for inpaint and erase requests. */
export function maskToDataUrl(mask: MaskParams, width: number, height: number): string {
	return renderMask(mask, width, height).toDataURL('image/png');
}

/** Bounding box of the brush dabs in original pixels, or null when there are none. */
export function maskBounds(mask: Pick<MaskParams, 'mask'>): { x: number; y: number; width: number; height: number } | null {
	const dabs = Array.isArray(mask.mask) ? mask.mask : [];
	if (!dabs.length) return null;
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const d of dabs) {
		minX = Math.min(minX, d.x - d.radius);
		minY = Math.min(minY, d.y - d.radius);
		maxX = Math.max(maxX, d.x + d.radius);
		maxY = Math.max(maxY, d.y + d.radius);
	}
	return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
