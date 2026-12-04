/**
 * Canvases composed for generation requests: the outpaint source and mask, and region crops.
 */
import { localMatrix, worldMatrix } from '../geometry';
import type { ImageSource } from '../host';
import type { Layer } from '../layers';
import { type Mat, matApply, matInvert, matMul, matRotateAbout, matScale, matTranslate } from '../math';
import type { ImageLayerData, PanelLayerData, Rect, Size } from '../types';
import { prepareLayerBitmap } from './display';
import { blurAlphaMask } from './mask';
import { bitmapSize, clampRect, context2d, createCanvas } from './pixels';

export const OUTPAINT_OVERLAP = 0.05;
export const OUTPAINT_BLUR = 20;

export interface OutpaintInputs {
	/** PNG data URL: the image as it sits in the panel, on white. */
	image: string;
	/** PNG data URL, same size: white where new picture is wanted. */
	mask: string;
	width: number;
	height: number;
}

/**
 * Inputs for "outpaint to panel" (spec section 6).
 *
 * The canvas has the generation size `target`. The panel's box is cover-fitted onto it, so a result
 * placed back with coverFit(panel, width, height) lines up exactly with the existing picture.
 * The mask is white over the bands the image does not reach, extended into the image by
 * `overlap` (5 %) of its size, then blurred by `blur` (20).
 *
 * Returns null when the image already covers the panel. Throws when the image cannot be loaded.
 */
export async function buildOutpaintInputs(
	panel: Layer<PanelLayerData>,
	image: Layer<ImageLayerData>,
	images: ImageSource,
	target: Size,
	opts: { overlap?: number; blur?: number } = {}
): Promise<OutpaintInputs | null> {
	const id = image.imageId;
	if (!id) throw new Error('The layer has no image');
	await images.load(id);
	const bitmap = await prepareLayerBitmap(image, images);
	if (!bitmap) throw new Error('The image is not loaded');

	const tw = Math.round(target.width);
	const th = Math.round(target.height);
	const pw = panel.width;
	const ph = panel.height;
	const iw = image.width;
	const ih = image.height;
	if (!(tw > 0 && th > 0 && pw > 0 && ph > 0 && iw > 0 && ih > 0)) throw new Error('Nothing to outpaint: empty panel or image');

	// image-local -> panel-local
	const toPanel: Mat =
		image.container === panel && image.clipped ? localMatrix(image) : matMul(matInvert(worldMatrix(panel)), worldMatrix(image));

	// Already covered: every corner of the panel's shape lies inside the image box.
	const fromPanel = matInvert(toPanel);
	const eps = 0.5;
	const covered = panel.data.vertices.every((v) => {
		const p = matApply(fromPanel, v);
		return p.x >= -eps && p.y >= -eps && p.x <= iw + eps && p.y <= ih + eps;
	});
	if (covered) return null;

	// panel-local -> canvas pixels (cover fit, centred)
	const s = Math.max(tw / pw, th / ph);
	const toCanvas: Mat = [s, 0, 0, s, (tw - pw * s) / 2, (th - ph * s) / 2];
	const m = matMul(toCanvas, toPanel);

	const canvas = createCanvas(tw, th);
	const ctx = context2d(canvas);
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, tw, th);
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = 'high';
	ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
	ctx.drawImage(bitmap, 0, 0, iw, ih);
	ctx.setTransform(1, 0, 0, 1, 0, 0);

	// Mask. Built with padding so the blur does not fade toward the canvas edges.
	const overlap = Math.max(0, opts.overlap ?? OUTPAINT_OVERLAP);
	const sigma = Math.max(0, opts.blur ?? OUTPAINT_BLUR) / 2;
	const pad = Math.ceil(sigma * 3) + 2;
	const sharp = createCanvas(tw + pad * 2, th + pad * 2);
	const mctx = context2d(sharp);
	mctx.fillStyle = '#ffffff';
	mctx.fillRect(0, 0, sharp.width, sharp.height);
	mctx.globalCompositeOperation = 'destination-out';

	const axisAligned = Math.abs(m[1]) < 1e-6 && Math.abs(m[2]) < 1e-6 && m[0] > 0 && m[3] > 0;
	if (axisAligned) {
		// The image rectangle in canvas pixels. A side with no gap keeps everything up to (and past) the edge;
		// a side with a gap gives up `overlap` of the image so the new picture blends into the old.
		const x0 = m[4];
		const y0 = m[5];
		const x1 = x0 + iw * m[0];
		const y1 = y0 + ih * m[3];
		const ox = (x1 - x0) * overlap;
		const oy = (y1 - y0) * overlap;
		const left = x0 > eps ? x0 + ox : -pad;
		const top = y0 > eps ? y0 + oy : -pad;
		const right = x1 < tw - eps ? x1 - ox : tw + pad;
		const bottom = y1 < th - eps ? y1 - oy : th + pad;
		if (right > left && bottom > top) mctx.fillRect(left + pad, top + pad, right - left, bottom - top);
	} else {
		// Rotated image: keep its box, inset by the overlap on every side.
		mctx.setTransform(m[0], m[1], m[2], m[3], m[4] + pad, m[5] + pad);
		mctx.fillRect(iw * overlap, ih * overlap, iw * (1 - overlap * 2), ih * (1 - overlap * 2));
		mctx.setTransform(1, 0, 0, 1, 0, 0);
	}
	mctx.globalCompositeOperation = 'source-over';

	const mask = createCanvas(tw, th);
	const outCtx = context2d(mask);
	outCtx.fillStyle = '#000000';
	outCtx.fillRect(0, 0, tw, th);
	outCtx.drawImage(blurAlphaMask(sharp, sigma), -pad, -pad);

	return { image: canvas.toDataURL('image/png'), mask: mask.toDataURL('image/png'), width: tw, height: th };
}

/** Draws the visible image layers clipped into `host`. The context is in the host's original pixel space. */
async function drawClippedImages(ctx: CanvasRenderingContext2D, host: Layer, images: ImageSource): Promise<void> {
	for (const layer of host.clippedLayers) {
		if (!layer.visible || !layer.isImage()) continue;
		const bitmap = await prepareLayerBitmap(layer, images);
		const t = layer.transform;
		const own = matMul(matTranslate(t.x, t.y), matRotateAbout(t.rotation, t.size.width / 2, t.size.height / 2));
		ctx.save();
		ctx.transform(own[0], own[1], own[2], own[3], own[4], own[5]);
		if (bitmap) ctx.drawImage(bitmap, 0, 0, layer.width, layer.height);
		if (layer.clippedLayers.length) {
			// Layers clipped into this one live in ITS original pixel space and show only inside its box.
			const ow = layer.originalSize.width || layer.width || 1;
			const oh = layer.originalSize.height || layer.height || 1;
			const inner = matScale(layer.width / ow, layer.height / oh);
			ctx.transform(inner[0], inner[1], inner[2], inner[3], inner[4], inner[5]);
			ctx.beginPath();
			ctx.rect(0, 0, ow, oh);
			ctx.clip();
			await drawClippedImages(ctx, layer, images);
		}
		ctx.restore();
	}
}

/**
 * What an image layer shows inside a rectangle given in the layer's original pixel space:
 * the layer's picture (masked and filtered) with any image layers clipped into it (earlier
 * inpaint, erase or face results) drawn on top. Used for marquee inpainting and face enhance.
 *
 * The rectangle is clamped to the image, so clamp it yourself first (clampRect) when you need to
 * know exactly which area came back. Null when the layer has no loadable picture or the rectangle
 * misses it.
 */
export async function cropLayerRegion(
	image: Layer<ImageLayerData>,
	images: ImageSource,
	regionInImagePixels: Rect
): Promise<HTMLCanvasElement | null> {
	const bitmap = await prepareLayerBitmap(image, images);
	if (!bitmap) return null;
	const natural = bitmapSize(bitmap);
	const ow = image.originalSize.width || natural.width;
	const oh = image.originalSize.height || natural.height;
	const rect = clampRect(regionInImagePixels, { width: ow, height: oh });
	if (!rect) return null;

	// Work at the picture's real resolution, which can differ from originalSize.
	const kx = natural.width / ow;
	const ky = natural.height / oh;
	const canvas = createCanvas(rect.width * kx, rect.height * ky);
	const ctx = context2d(canvas);
	ctx.imageSmoothingQuality = 'high';
	// original pixel space -> canvas pixels
	ctx.setTransform(canvas.width / rect.width, 0, 0, canvas.height / rect.height, (-rect.x * canvas.width) / rect.width, (-rect.y * canvas.height) / rect.height);
	ctx.drawImage(bitmap, 0, 0, ow, oh);
	await drawClippedImages(ctx, image, images);
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	return canvas;
}
