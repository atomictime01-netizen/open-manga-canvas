/**
 * Drawing one layer and everything inside it (spec 3.4, 4.1).
 *
 * renderLayer is called with the context in the layer's CONTAINER-local space. It applies the
 * layer's own matrix (position, rotation about the centre, and for layers clipped into an image
 * the image's pixel scale), draws the body, then the layers clipped into it.
 *
 * Selection chrome is not drawn here: it goes on top of everything in a last pass (./chrome), so
 * the chrome of a layer clipped into a panel is never cut off by the panel.
 */
import { CHROME, PANEL_BORDER } from '../constants';
import { localMatrix } from '../geometry';
import type { RenderOptions } from '../host';
import { getDisplayBitmap } from '../image';
import type { Layer } from '../layers';
import { drawTextLayer } from '../text';
import type { ImageLayerData, PanelLayerData, PoseLayerData, SketchLayerData, TextLayerData, Vec } from '../types';
import { drawPoseSkeleton } from './pose';
import { getSketchCanvas } from './sketch';
import { type RenderContext, applyMatrix } from './types';

/** How strongly a selected clipped layer shows through outside its host. */
const GHOST_ALPHA_IN_PANEL = 0.3;
const GHOST_ALPHA_IN_IMAGE = 0.5;

/* ---------- clipped layers ---------- */

/**
 * Draws the layers clipped into `host`, each cut to the host's shape. The selected one is first
 * drawn whole and faint, so the part that falls outside the host stays visible while editing.
 */
function drawClipped(ctx: RenderContext, host: Layer, opts: RenderOptions, clipTo: () => void, ghostAlpha: number): void {
	for (const child of host.clippedLayers) {
		if (!child.visible) continue;
		if (opts.showUi && opts.selectedId !== null && child.id === opts.selectedId) {
			ctx.save();
			ctx.globalAlpha *= ghostAlpha;
			renderLayer(ctx, child, opts);
			ctx.restore();
		}
		ctx.save();
		clipTo();
		renderLayer(ctx, child, opts);
		ctx.restore();
	}
}

/* ---------- image ---------- */

let checkerTile: HTMLCanvasElement | null | undefined;

/** A small two-tone tile for images whose pixels have not arrived yet. */
function getCheckerTile(): HTMLCanvasElement | null {
	if (checkerTile !== undefined) return checkerTile;
	checkerTile = null;
	if (typeof document === 'undefined') return null;
	const cell = 16;
	const tile = document.createElement('canvas');
	tile.width = cell * 2;
	tile.height = cell * 2;
	const t = tile.getContext('2d');
	if (!t) return null;
	t.fillStyle = '#e2e8f0';
	t.fillRect(0, 0, cell * 2, cell * 2);
	t.fillStyle = '#cbd5e1';
	t.fillRect(0, 0, cell, cell);
	t.fillRect(cell, cell, cell, cell);
	checkerTile = tile;
	return tile;
}

function drawImagePlaceholder(ctx: RenderContext, w: number, h: number): void {
	const tile = getCheckerTile();
	const pattern = tile ? ctx.createPattern(tile, 'repeat') : null;
	ctx.fillStyle = pattern ?? '#e2e8f0';
	ctx.fillRect(0, 0, w, h);
}

function roundRectPath(ctx: RenderContext, x: number, y: number, w: number, h: number, r: number): void {
	const k = Math.max(0, Math.min(r, w / 2, h / 2));
	ctx.beginPath();
	ctx.moveTo(x + k, y);
	ctx.lineTo(x + w - k, y);
	ctx.arcTo(x + w, y, x + w, y + k, k);
	ctx.lineTo(x + w, y + h - k);
	ctx.arcTo(x + w, y + h, x + w - k, y + h, k);
	ctx.lineTo(x + k, y + h);
	ctx.arcTo(x, y + h, x, y + h - k, k);
	ctx.lineTo(x, y + k);
	ctx.arcTo(x, y, x + k, y, k);
	ctx.closePath();
}

/** Greedy word wrap for overlay labels, at most `maxLines` lines; the last one is cut with an ellipsis. */
function wrapLabel(ctx: RenderContext, text: string, maxWidth: number, maxLines: number): string[] {
	const lines: string[] = [];
	let line = '';
	for (const word of text.split(/\s+/)) {
		if (!word) continue;
		const next = line ? `${line} ${word}` : word;
		if (line && ctx.measureText(next).width > maxWidth) {
			lines.push(line);
			line = word;
		} else {
			line = next;
		}
	}
	if (line) lines.push(line);
	if (lines.length > maxLines) {
		lines.length = maxLines;
		lines[maxLines - 1] += '…';
	}
	for (let i = 0; i < lines.length; i++) {
		let s = lines[i];
		while (s.length > 2 && ctx.measureText(s).width > maxWidth) s = s.slice(0, -2) + '…';
		lines[i] = s;
	}
	return lines;
}

/**
 * The dim overlay shown while an image loads or generates, or after it failed: a label and,
 * unless it failed, a progress bar. The bar sweeps back and forth when there is no figure yet.
 */
function drawStatusOverlay(ctx: RenderContext, layer: Layer<ImageLayerData>, opts: RenderOptions): void {
	const rt = layer.runtime;
	if (!rt || rt.status === 'idle') return;
	const w = layer.width;
	const h = layer.height;
	if (w < 8 || h < 8) return;
	const failed = rt.status === 'error';
	const hasPreview = rt.status === 'generating' && !!rt.preview;

	ctx.save();
	ctx.fillStyle = failed ? 'rgba(69,10,10,0.55)' : hasPreview ? 'rgba(15,23,42,0.18)' : 'rgba(15,23,42,0.42)';
	ctx.fillRect(0, 0, w, h);

	const fontSize = Math.max(16, Math.min(36, Math.round(0.04 * Math.min(w, h))));
	const size = Math.min(fontSize, h / 4);
	ctx.font = `500 ${size}px system-ui, sans-serif`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';

	let label: string;
	if (failed) label = rt.error || 'Something went wrong';
	// Queue positions count from zero; people count from one.
	else if (rt.queuePosition != null) label = `Queued · position ${Math.max(0, Math.round(rt.queuePosition)) + 1}`;
	else label = rt.label || (rt.status === 'loading' ? 'Loading' : 'Generating');

	const lines = wrapLabel(ctx, label, w * 0.88 - size, failed ? 3 : 2);
	const lineH = size * 1.3;
	const barH = failed ? 0 : Math.max(4, size * 0.42);
	const gap = failed ? 0 : size * 0.7;
	const blockH = lines.length * lineH + gap + barH;
	let y = h / 2 - blockH / 2;

	if (lines.length) {
		const textW = Math.max(...lines.map((l) => ctx.measureText(l).width));
		const padX = size * 0.6;
		const padY = size * 0.3;
		ctx.fillStyle = 'rgba(0,0,0,0.68)';
		roundRectPath(ctx, w / 2 - textW / 2 - padX, y - padY, textW + padX * 2, lines.length * lineH + padY * 2, size * 0.5);
		ctx.fill();
		ctx.fillStyle = 'rgba(255,255,255,0.95)';
		lines.forEach((l, i) => ctx.fillText(l, w / 2, y + lineH * (i + 0.5)));
	}
	y += lines.length * lineH + gap;

	if (!failed) {
		const barW = w * 0.8;
		const x = (w - barW) / 2;
		ctx.fillStyle = 'rgba(255,255,255,0.45)';
		roundRectPath(ctx, x, y, barW, barH, barH / 2);
		ctx.fill();
		const progress = Number.isFinite(rt.progress) ? Math.max(0, Math.min(1, rt.progress)) : 0;
		const sweeping = rt.queuePosition != null || progress <= 0;
		ctx.fillStyle = CHROME.color;
		if (sweeping) {
			const seg = Math.max(8, Math.min(barW, barW * 0.28));
			const phase = ((opts.now ?? 0) / 1100) % 2;
			const t = phase < 1 ? phase : 2 - phase;
			roundRectPath(ctx, x + (barW - seg) * t, y, seg, barH, barH / 2);
		} else {
			roundRectPath(ctx, x, y, Math.max(barH, barW * progress), barH, barH / 2);
		}
		ctx.fill();
	}
	ctx.restore();
}

/** Inpainting mask dabs as translucent red discs. Dabs are stored in the image's original pixels. */
function drawMaskDabs(ctx: RenderContext, layer: Layer<ImageLayerData>): void {
	const dabs = layer.data.maskParams?.mask;
	if (!dabs?.length) return;
	const ow = layer.originalSize.width || layer.width || 1;
	const oh = layer.originalSize.height || layer.height || 1;
	ctx.save();
	ctx.beginPath();
	ctx.rect(0, 0, layer.width, layer.height);
	ctx.clip();
	ctx.scale(layer.width / ow, layer.height / oh);
	// One path, one fill: overlapping dabs do not add up to a darker red.
	ctx.beginPath();
	for (const dab of dabs) {
		ctx.moveTo(dab.x + dab.radius, dab.y);
		ctx.arc(dab.x, dab.y, dab.radius, 0, Math.PI * 2);
	}
	ctx.fillStyle = 'rgba(255,45,85,0.58)';
	ctx.fill();
	ctx.restore();
}

function drawImageLayer(ctx: RenderContext, layer: Layer<ImageLayerData>, opts: RenderOptions, withClipped: boolean): void {
	const w = layer.width;
	const h = layer.height;
	const rt = layer.runtime;
	const preview = rt && rt.status === 'generating' ? rt.preview : null;
	const source: CanvasImageSource | null = preview ?? getDisplayBitmap(layer, opts.images);
	let drawn = false;
	if (source && w > 0 && h > 0) {
		try {
			ctx.drawImage(source, 0, 0, w, h);
			drawn = true;
		} catch {
			// A source that is not ready or was released: fall through to the placeholder.
		}
	}
	// No placeholder in exports: a hole is easier to notice and re-export than grey squares.
	if (!drawn && opts.showUi && w > 0 && h > 0) drawImagePlaceholder(ctx, w, h);

	if (withClipped && layer.clippedLayers.length) {
		drawClipped(
			ctx,
			layer,
			opts,
			() => {
				ctx.beginPath();
				ctx.rect(0, 0, w, h);
				ctx.clip();
			},
			GHOST_ALPHA_IN_IMAGE
		);
	}

	if (!opts.showUi) return;
	if (layer.id === opts.selectedId) drawMaskDabs(ctx, layer);
	if (rt && (rt.status === 'loading' || rt.status === 'generating' || rt.status === 'error')) drawStatusOverlay(ctx, layer, opts);
}

/* ---------- panel ---------- */

function tracePolygon(ctx: RenderContext, vertices: Vec[]): void {
	ctx.beginPath();
	vertices.forEach((v, i) => (i === 0 ? ctx.moveTo(v.x, v.y) : ctx.lineTo(v.x, v.y)));
	ctx.closePath();
}

/**
 * White fill, reading-order number (editor only, empty panels only), clipped layers cut to the
 * polygon, then the black outline on top. `border: false` removes both fill and outline; the
 * editor then shows a faint dashed outline so the panel can still be found.
 */
function drawPanelLayer(ctx: RenderContext, layer: Layer<PanelLayerData>, opts: RenderOptions, withClipped: boolean): void {
	const d = layer.data;
	const vertices = d.vertices;
	if (!vertices || vertices.length < 3) return;

	if (d.border) {
		tracePolygon(ctx, vertices);
		ctx.fillStyle = '#ffffff';
		ctx.fill();
	}

	if (opts.showUi && d.position !== -1 && layer.clippedLayers.length === 0) {
		const size = Math.max(18, Math.min(96, Math.min(layer.width, layer.height) * 0.22));
		ctx.save();
		ctx.font = `600 ${size}px system-ui, sans-serif`;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillStyle = 'rgba(15,23,42,0.28)';
		ctx.fillText(String(d.position), layer.width / 2, layer.height / 2);
		ctx.restore();
	}

	if (withClipped && !opts.skipClipped && layer.clippedLayers.length) {
		drawClipped(
			ctx,
			layer,
			opts,
			() => {
				tracePolygon(ctx, vertices);
				ctx.clip();
			},
			GHOST_ALPHA_IN_PANEL
		);
	}

	if (d.border) {
		tracePolygon(ctx, vertices);
		ctx.lineWidth = PANEL_BORDER;
		ctx.lineJoin = 'miter';
		ctx.strokeStyle = '#000000';
		ctx.stroke();
	} else if (opts.showUi) {
		const z = opts.zoom > 0 ? opts.zoom : 1;
		ctx.save();
		tracePolygon(ctx, vertices);
		ctx.lineWidth = 1.5 / z;
		ctx.setLineDash([6 / z, 5 / z]);
		ctx.strokeStyle = 'rgba(100,116,139,0.75)';
		ctx.stroke();
		ctx.restore();
	}
}

/* ---------- entry points ---------- */

/**
 * Draws a layer and what it holds. The context must be in the layer's container-local space;
 * it is left exactly as it was found.
 *
 *   opts.bodyOnly     draw this one layer without the layers clipped into it
 *   opts.skipClipped  draw panels (here and below) without the layers clipped into them
 */
export function renderLayer(ctx: RenderContext, layer: Layer, opts: RenderOptions): void {
	if (!layer.visible) return;
	const withClipped = !opts.bodyOnly;
	// bodyOnly is about the layer asked for; anything drawn beneath it is drawn normally.
	const inner: RenderOptions = opts.bodyOnly ? { ...opts, bodyOnly: false } : opts;

	ctx.save();
	applyMatrix(ctx, localMatrix(layer));
	switch (layer.type) {
		case 'GROUP':
			for (const child of layer.children) renderLayer(ctx, child, inner);
			break;
		case 'IMAGE':
			drawImageLayer(ctx, layer as Layer<ImageLayerData>, inner, withClipped);
			break;
		case 'PANEL':
			drawPanelLayer(ctx, layer as Layer<PanelLayerData>, inner, withClipped);
			break;
		case 'TEXT':
			drawTextLayer(ctx, layer as Layer<TextLayerData>);
			break;
		case 'POSE':
			// Skeletons are an editing aid: never in exports or thumbnails.
			if (opts.showUi) drawPoseSkeleton(ctx, layer as Layer<PoseLayerData>, { lineWidth: 4, halo: true });
			break;
		case 'SKETCH': {
			const sketch = layer as Layer<SketchLayerData>;
			if (sketch.data?.brushes?.length && layer.width > 0 && layer.height > 0) {
				ctx.drawImage(getSketchCanvas(sketch), 0, 0, layer.width, layer.height);
			}
			break;
		}
	}
	ctx.restore();
}

/**
 * Draws a page: the root's children from bottom to top. The root's x / y act as an offset.
 */
export function renderRoot(ctx: RenderContext, root: Layer, opts: RenderOptions): void {
	if (!root.visible) return;
	const inner: RenderOptions = opts.bodyOnly ? { ...opts, bodyOnly: false } : opts;
	ctx.save();
	ctx.translate(root.transform.x, root.transform.y);
	for (const child of root.children) renderLayer(ctx, child, inner);
	ctx.restore();
}
