/**
 * Whole frames: the editor's repaint (spec 3.2) and off-screen renders for export and thumbnails.
 */
import type { ImageSource, RenderOptions, SceneOptions } from '../host';
import type { Layer } from '../layers';
import type { EditorState } from '../state';
import type { Rect, Vec } from '../types';
import { drawSelectionChrome } from './chrome';
import { renderRoot } from './layer';
import type { RenderContext } from './types';

/** Marching-ants rectangle: white dashes with dark dashes in the gaps, so it shows on anything. */
function drawMarquee(ctx: RenderContext, rect: Rect, zoom: number, now: number): void {
	const px = 1 / zoom;
	const dash = 5 * px;
	const offset = ((now * 0.012) % 10) * px;
	ctx.save();
	ctx.lineWidth = 1.5 * px;
	ctx.setLineDash([dash, dash]);
	ctx.fillStyle = 'rgba(37,99,235,0.06)';
	ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
	ctx.strokeStyle = '#ffffff';
	ctx.lineDashOffset = -offset;
	ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
	ctx.strokeStyle = '#0f172a';
	ctx.lineDashOffset = -offset + dash;
	ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
	ctx.restore();
}

/** Brush outline at the pointer, in CSS pixels. */
function drawBrushCursor(ctx: RenderContext, cursor: { at: Vec; radius: number; color: string }): void {
	const r = Math.max(1, cursor.radius);
	ctx.save();
	ctx.beginPath();
	ctx.arc(cursor.at.x, cursor.at.y, r, 0, Math.PI * 2);
	ctx.globalAlpha = 0.25;
	ctx.fillStyle = cursor.color;
	ctx.fill();
	ctx.globalAlpha = 1;
	ctx.lineWidth = 2.5;
	ctx.strokeStyle = 'rgba(255,255,255,0.9)';
	ctx.stroke();
	ctx.lineWidth = 1;
	ctx.strokeStyle = 'rgba(15,23,42,0.9)';
	ctx.stroke();
	ctx.restore();
}

/**
 * Paints one full frame of the editor:
 * background, then in world space the page (comics), the layers (or a layout preview in their
 * place), the selection chrome and the marquee, then back in screen space the brush cursor.
 */
export function renderScene(ctx: CanvasRenderingContext2D, state: EditorState, opts: SceneOptions): void {
	const dpr = opts.dpr > 0 ? opts.dpr : 1;
	const view = state.view;
	const zoom = view.zoom > 0 ? view.zoom : 1;
	const layerOpts: RenderOptions = { ...opts, zoom };

	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.globalAlpha = 1;
	ctx.globalCompositeOperation = 'source-over';
	ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
	ctx.fillStyle = opts.background;
	ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);

	ctx.save();
	ctx.scale(dpr, dpr);
	ctx.translate(view.x, view.y);
	ctx.scale(zoom, zoom);

	if (state.isComic) {
		// The page: white paper with a soft shadow so it lifts off the background.
		ctx.save();
		ctx.shadowColor = 'rgba(15,23,42,0.22)';
		ctx.shadowBlur = 24 * dpr;
		ctx.shadowOffsetY = 6 * dpr;
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(0, 0, state.config.width, state.config.height);
		ctx.restore();
	}

	const preview = opts.previewRoot ?? null;
	renderRoot(ctx, preview ?? state.root, layerOpts);

	// Chrome goes on last, in world space, so nothing (not even a panel's clip) can cover it.
	if (!preview && opts.showUi && opts.selectedId) {
		const selected = state.find(opts.selectedId);
		if (selected) drawSelectionChrome(ctx, selected, layerOpts);
	}

	if (opts.marquee && opts.marquee.width > 0 && opts.marquee.height > 0) drawMarquee(ctx, opts.marquee, zoom, opts.now ?? 0);
	ctx.restore();

	if (opts.brushCursor) {
		ctx.save();
		ctx.scale(dpr, dpr);
		drawBrushCursor(ctx, opts.brushCursor);
		ctx.restore();
	}
}

export interface RenderToCanvasOptions {
	/** Size of the region to render, world units. */
	width: number;
	height: number;
	/** Output pixels per world unit. */
	scale: number;
	images: ImageSource;
	/** Fill behind the layers, or null for transparent. */
	background: string | null;
	/** World position of the region's top-left corner. Default (0,0). */
	origin?: Vec;
}

/**
 * Renders a layer tree to a new canvas with no editor chrome: for export and thumbnails.
 * The canvas is width x scale by height x scale pixels.
 */
export function renderToCanvas(root: Layer, opts: RenderToCanvasOptions): HTMLCanvasElement {
	const scale = opts.scale > 0 ? opts.scale : 1;
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(opts.width * scale));
	canvas.height = Math.max(1, Math.round(opts.height * scale));
	const ctx = canvas.getContext('2d');
	if (!ctx) return canvas;
	if (opts.background) {
		ctx.fillStyle = opts.background;
		ctx.fillRect(0, 0, canvas.width, canvas.height);
	}
	const origin = opts.origin ?? { x: 0, y: 0 };
	ctx.scale(scale, scale);
	ctx.translate(-origin.x, -origin.y);
	ctx.imageSmoothingQuality = 'high';
	renderRoot(ctx, root, { images: opts.images, showUi: false, selectedId: null, zoom: scale });
	return canvas;
}
