/**
 * Small canvas helpers shared by the image store, masks, filters and export.
 * Nothing here touches the DOM until a function is called, so the module is safe to import on the server.
 */
import type { Bitmap } from '../host';
import type { Rect, Size } from '../types';

export type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

/** A detached 2D canvas of at least 1 x 1 pixels. */
export function createCanvas(width: number, height: number): HTMLCanvasElement {
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(width));
	canvas.height = Math.max(1, Math.round(height));
	return canvas;
}

export function context2d(canvas: HTMLCanvasElement, opts?: CanvasRenderingContext2DSettings): CanvasRenderingContext2D {
	const ctx = canvas.getContext('2d', opts);
	if (!ctx) throw new Error('2D canvas is not available');
	return ctx;
}

/** Pixel size of anything drawable. Image elements report their natural size. */
export function bitmapSize(bitmap: Bitmap): Size {
	const img = bitmap as Partial<HTMLImageElement>;
	if (typeof img.naturalWidth === 'number' && img.naturalWidth > 0) {
		return { width: img.naturalWidth, height: img.naturalHeight as number };
	}
	return { width: bitmap.width, height: bitmap.height };
}

const isCanvasElement = (b: unknown): b is HTMLCanvasElement =>
	typeof HTMLCanvasElement !== 'undefined' && b instanceof HTMLCanvasElement;

/** Copies a bitmap onto a new canvas of the same pixel size. */
export function bitmapToCanvas(bitmap: Bitmap): HTMLCanvasElement {
	const { width, height } = bitmapSize(bitmap);
	const canvas = createCanvas(width, height);
	context2d(canvas).drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	return canvas;
}

/** Loads an image element from a URL or data URL. */
export function loadImageElement(url: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const img = new Image();
		if (!url.startsWith('data:') && !url.startsWith('blob:')) img.crossOrigin = 'anonymous';
		img.onload = () => resolve(img);
		img.onerror = () => reject(new Error('Image could not be decoded'));
		img.src = url;
	});
}

/** Decodes encoded image bytes. Uses createImageBitmap, with an image element as fallback (SVG, old browsers). */
export async function blobToBitmap(blob: Blob): Promise<Bitmap> {
	if (typeof createImageBitmap === 'function') {
		try {
			return await createImageBitmap(blob);
		} catch {
			// fall through to the image element, which decodes a few formats createImageBitmap refuses
		}
	}
	if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
		throw new Error('Image could not be decoded');
	}
	const url = URL.createObjectURL(blob);
	try {
		const img = await loadImageElement(url);
		// Copy to a canvas so the object URL can be released straight away.
		return bitmapToCanvas(img);
	} finally {
		URL.revokeObjectURL(url);
	}
}

/** Decodes a picked or dropped file. */
export function fileToBitmap(file: File | Blob): Promise<Bitmap> {
	return blobToBitmap(file);
}

export async function dataUrlToBitmap(dataUrl: string): Promise<Bitmap> {
	return bitmapToCanvas(await loadImageElement(dataUrl));
}

/** Converts a data URL to a Blob without a network request. */
export function dataUrlToBlob(dataUrl: string): Blob {
	const comma = dataUrl.indexOf(',');
	if (!dataUrl.startsWith('data:') || comma < 0) throw new Error('Not a data URL');
	const header = dataUrl.slice(5, comma);
	const mime = header.split(';')[0] || 'application/octet-stream';
	const body = dataUrl.slice(comma + 1);
	if (!/;base64/i.test(header)) return new Blob([decodeURIComponent(body)], { type: mime });
	const binary = atob(body);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return new Blob([bytes], { type: mime });
}

export function canvasToBlob(canvas: HTMLCanvasElement, type: ImageMime = 'image/png', quality?: number): Promise<Blob> {
	return new Promise((resolve, reject) => {
		canvas.toBlob(
			(blob) => (blob ? resolve(blob) : reject(new Error('The canvas could not be encoded (it may be too large)'))),
			type,
			quality
		);
	});
}

/** JPEG has no alpha: paint the picture over white first so transparent areas do not turn black. */
function flattenForJpeg(bitmap: Bitmap): HTMLCanvasElement {
	const { width, height } = bitmapSize(bitmap);
	const canvas = createCanvas(width, height);
	const ctx = context2d(canvas);
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	return canvas;
}

export function bitmapToBlob(bitmap: Bitmap, type: ImageMime = 'image/png', quality?: number): Promise<Blob> {
	const canvas = type === 'image/jpeg' ? flattenForJpeg(bitmap) : isCanvasElement(bitmap) ? bitmap : bitmapToCanvas(bitmap);
	return canvasToBlob(canvas, type, quality);
}

export function bitmapToDataUrl(bitmap: Bitmap, type: string = 'image/png', quality?: number): string {
	const canvas = type === 'image/jpeg' ? flattenForJpeg(bitmap) : isCanvasElement(bitmap) ? bitmap : bitmapToCanvas(bitmap);
	return canvas.toDataURL(type, quality);
}

/** Intersection of a rectangle with (0, 0, width, height), or null when they do not overlap. */
export function clampRect(rect: Rect, size: Size): Rect | null {
	const x0 = Math.max(0, rect.x);
	const y0 = Math.max(0, rect.y);
	const x1 = Math.min(size.width, rect.x + rect.width);
	const y1 = Math.min(size.height, rect.y + rect.height);
	if (!(x1 - x0 > 0) || !(y1 - y0 > 0)) return null;
	return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * The part of a bitmap inside `rect` (bitmap pixels), on a canvas of the rectangle's size.
 * Parts of the rectangle outside the bitmap stay transparent.
 */
export function cropBitmap(bitmap: Bitmap, rect: Rect): HTMLCanvasElement {
	const canvas = createCanvas(rect.width, rect.height);
	const { width, height } = bitmapSize(bitmap);
	context2d(canvas).drawImage(bitmap, -Math.round(rect.x), -Math.round(rect.y), width, height);
	return canvas;
}

/** Frees decoded pixels held by an ImageBitmap. Other bitmap kinds are left to the garbage collector. */
export function closeBitmap(bitmap: Bitmap | null | undefined): void {
	const close = (bitmap as { close?: () => void } | null | undefined)?.close;
	if (typeof close === 'function') {
		try {
			close.call(bitmap);
		} catch {
			// already closed
		}
	}
}
