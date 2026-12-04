/**
 * Export, all in the browser (spec section 11): single pages as PNG / WebP / JPEG, every page as
 * a zip, the current page as a layered PSD, and small page thumbnails.
 *
 * The page rectangle is `config.width x config.height` at 0,0 for comics, and the bounds of the
 * content for an infinite canvas. "DPI" choices are plain scale factors.
 */
import type { Layer as PsdLayer, Psd } from 'ag-psd';
import { PANEL_BORDER } from './constants';
import { worldBounds, worldMatrix } from './geometry';
import type { ImageSource, RenderOptions } from './host';
import { prepareLayerBitmap } from './image/display';
import { type ImageMime, canvasToBlob, context2d, createCanvas } from './image/pixels';
import type { Layer } from './layers';
import { renderLayer, renderToCanvas } from './render';
import type { EditorState, PageState } from './state';
import type { PanelLayerData, Rect, Vec } from './types';

export type ExportFormat = 'png' | 'webp' | 'jpeg';

export const EXPORT_SCALES = [
	{ id: 'screen', label: 'Standard', scale: 1 },
	{ id: '300', label: '300 DPI', scale: 1.26582 },
	{ id: '600', label: '600 DPI', scale: 2.53164 }
] as const;

export const DEFAULT_EXPORT_QUALITY = 0.95;

export const EXPORT_MIME: Record<ExportFormat, ImageMime> = {
	png: 'image/png',
	webp: 'image/webp',
	jpeg: 'image/jpeg'
};

export const EXPORT_EXTENSION: Record<ExportFormat, string> = {
	png: 'png',
	webp: 'webp',
	jpeg: 'jpg'
};

/** Largest canvas browsers reliably allocate. */
const MAX_CANVAS_SIDE = 16384;
const MAX_CANVAS_AREA = 268_435_456;

export class ExportError extends Error {
	readonly code: 'too_large' | 'no_page' | 'aborted' | 'encode_failed';
	constructor(code: ExportError['code'], message: string) {
		super(message);
		this.name = 'ExportError';
		this.code = code;
	}
}

export interface ExportImageOptions {
	format: ExportFormat;
	scale: number;
	/** 0 to 1, for WebP and JPEG. Default 0.95. */
	quality?: number;
}

export interface ExportAllOptions extends ExportImageOptions {
	onProgress?: (done: number, total: number) => void;
	signal?: AbortSignal;
}

/* ---------- page geometry ---------- */

function pageAt(state: EditorState, pageIndex: number): PageState {
	const page = state.pages[pageIndex];
	if (!page) throw new ExportError('no_page', `There is no page ${pageIndex + 1}`);
	return page;
}

/** The world rectangle an export of this page covers. */
export function exportBounds(state: EditorState, pageIndex: number): Rect {
	const page = pageAt(state, pageIndex);
	if (state.isComic) return { x: 0, y: 0, width: state.config.width, height: state.config.height };
	if (pageIndex === state.pageIndex) return state.contentBounds();
	// Same rule as EditorState.contentBounds(), for a page that is not the current one.
	const layers = page.root.children;
	if (!layers.length) return { x: 0, y: 0, width: 1024, height: 1024 };
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const l of layers) {
		const b = worldBounds(l);
		minX = Math.min(minX, b.x);
		minY = Math.min(minY, b.y);
		maxX = Math.max(maxX, b.x + b.width);
		maxY = Math.max(maxY, b.y + b.height);
	}
	return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

function cleanScale(scale: number): number {
	return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

function assertCanvasSize(width: number, height: number): void {
	if (width > MAX_CANVAS_SIDE || height > MAX_CANVAS_SIDE || width * height > MAX_CANVAS_AREA) {
		throw new ExportError('too_large', `A ${width} x ${height} pixel picture is too large to export. Choose a lower resolution.`);
	}
}

/** Pixel size of an export of this page at the given scale. */
export function exportPixelSize(state: EditorState, pageIndex: number, scale: number): { width: number; height: number } {
	const rect = exportBounds(state, pageIndex);
	const s = cleanScale(scale);
	return { width: Math.max(1, Math.round(rect.width * s)), height: Math.max(1, Math.round(rect.height * s)) };
}

function renderPage(state: EditorState, pageIndex: number, images: ImageSource, scale: number, background: string | null): HTMLCanvasElement {
	const page = pageAt(state, pageIndex);
	const rect = exportBounds(state, pageIndex);
	const s = cleanScale(scale);
	assertCanvasSize(Math.round(rect.width * s), Math.round(rect.height * s));
	return renderToCanvas(page.root, {
		width: rect.width,
		height: rect.height,
		scale: s,
		images,
		background,
		origin: { x: rect.x, y: rect.y }
	});
}

/* ---------- preloading ---------- */

function loadFontsFor(root: Layer): Promise<unknown> {
	if (typeof document === 'undefined' || !document.fonts || typeof document.fonts.load !== 'function') return Promise.resolve();
	const jobs: Promise<unknown>[] = [];
	const seen = new Set<string>();
	for (const layer of root.walk()) {
		if (!layer.isText() || !layer.data.fontName) continue;
		const d = layer.data;
		const font = `${d.fontItalic ? 'italic ' : ''}${d.fontBold ? 'bold ' : ''}16px "${d.fontName.replace(/"/g, '')}"`;
		// The text matters: fonts split into unicode ranges only load the pieces a string needs.
		const key = `${font}|${d.text}`;
		if (seen.has(key)) continue;
		seen.add(key);
		jobs.push(document.fonts.load(font, d.text || 'A').catch(() => undefined));
	}
	return Promise.all(jobs);
}

/**
 * Waits for everything the page draws: the current picture of every image layer (with its mask)
 * and the fonts of its text layers. Failures are ignored; a picture that cannot be loaded is
 * simply missing from the export.
 */
export async function preloadPageImages(state: EditorState, pageIndex: number, images: ImageSource): Promise<void> {
	const page = state.pages[pageIndex];
	if (!page) return;
	const jobs: Promise<unknown>[] = [loadFontsFor(page.root)];
	for (const layer of page.root.walk()) {
		if (layer.isImage() && layer.imageId) jobs.push(prepareLayerBitmap(layer, images).catch(() => null));
	}
	await Promise.all(jobs);
}

/* ---------- images ---------- */

export async function exportPage(state: EditorState, pageIndex: number, images: ImageSource, opts: ExportImageOptions): Promise<Blob> {
	await preloadPageImages(state, pageIndex, images);
	// Comics are opaque pages. An infinite canvas keeps its transparency unless the format cannot hold it.
	const background = state.isComic || opts.format === 'jpeg' ? '#ffffff' : null;
	const canvas = renderPage(state, pageIndex, images, opts.scale, background);
	const quality = opts.format === 'png' ? undefined : (opts.quality ?? DEFAULT_EXPORT_QUALITY);
	try {
		return await canvasToBlob(canvas, EXPORT_MIME[opts.format], quality);
	} catch (err) {
		throw new ExportError('encode_failed', err instanceof Error ? err.message : 'The page could not be encoded');
	}
}

/** Current image ids drawn on a page. */
function drawnImageIds(page: PageState | undefined): Set<string> {
	const ids = new Set<string>();
	if (!page) return ids;
	for (const layer of page.root.walk()) {
		const id = layer.imageId;
		if (id) ids.add(id);
	}
	return ids;
}

/**
 * Every page as one image each, in a zip: page-001.png, page-002.png ...
 * Pictures loaded only for the export are released again after their page is rendered, so a long
 * comic does not have to fit in memory at once.
 */
export async function exportAllPages(state: EditorState, images: ImageSource, opts: ExportAllOptions): Promise<Blob> {
	const total = state.pages.length;
	const { default: JSZip } = await import('jszip');
	const zip = new JSZip();
	const digits = Math.max(3, String(total).length);
	const ext = EXPORT_EXTENSION[opts.format];
	const keep = drawnImageIds(state.page);

	opts.onProgress?.(0, total);
	for (let i = 0; i < total; i++) {
		if (opts.signal?.aborted) throw new ExportError('aborted', 'Export cancelled');
		const borrowed = [...drawnImageIds(state.pages[i])].filter((id) => !keep.has(id) && images.status(id) !== 'ready');
		const blob = await exportPage(state, i, images, opts);
		zip.file(`page-${String(i + 1).padStart(digits, '0')}.${ext}`, blob);
		if (borrowed.length) images.release(borrowed);
		opts.onProgress?.(i + 1, total);
	}
	if (opts.signal?.aborted) throw new ExportError('aborted', 'Export cancelled');
	// The pictures are already compressed; deflating them again only costs time.
	return zip.generateAsync({ type: 'blob', compression: 'STORE', mimeType: 'application/zip' });
}

/* ---------- PSD ---------- */

interface PsdEnv {
	images: ImageSource;
	scale: number;
	/** World rectangle of the document. */
	rect: Rect;
	width: number;
	height: number;
}

interface Raster {
	canvas: HTMLCanvasElement;
	left: number;
	top: number;
}

/**
 * Draws one layer on a canvas just large enough for it (its world bounds plus `pad` document
 * pixels, cut off at the document edges). `draw` runs with the context in world units.
 */
function rasterize(env: PsdEnv, bounds: Rect, pad: number, draw: (ctx: CanvasRenderingContext2D) => void): Raster | null {
	const s = env.scale;
	const x0 = Math.max(0, Math.floor((bounds.x - env.rect.x) * s - pad));
	const y0 = Math.max(0, Math.floor((bounds.y - env.rect.y) * s - pad));
	const x1 = Math.min(env.width, Math.ceil((bounds.x + bounds.width - env.rect.x) * s + pad));
	const y1 = Math.min(env.height, Math.ceil((bounds.y + bounds.height - env.rect.y) * s + pad));
	if (!(x1 > x0) || !(y1 > y0)) return null;
	const canvas = createCanvas(x1 - x0, y1 - y0);
	const ctx = context2d(canvas);
	ctx.setTransform(s, 0, 0, s, -env.rect.x * s - x0, -env.rect.y * s - y0);
	draw(ctx);
	return { canvas, left: x0, top: y0 };
}

function renderOptions(env: PsdEnv, extra: Partial<RenderOptions> = {}): RenderOptions {
	return { images: env.images, showUi: false, selectedId: null, zoom: env.scale, ...extra };
}

/** Rasterises a layer through the page renderer, which expects the context in the layer's container space. */
function rasterizeLayer(env: PsdEnv, layer: Layer, extra: Partial<RenderOptions> = {}): Raster | null {
	// Bubble tails and text outlines reach outside a text layer's box; panel outlines straddle their edge.
	const pad = layer.type === 'TEXT' ? 300 * env.scale : layer.type === 'PANEL' ? PANEL_BORDER * env.scale + 2 : 2;
	return rasterize(env, worldBounds(layer), pad, (ctx) => {
		if (layer.container) {
			const m = worldMatrix(layer.container);
			ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
		}
		renderLayer(ctx, layer, renderOptions(env, extra));
	});
}

function toPsdLayer(name: string, raster: Raster, extra: Partial<PsdLayer> = {}): PsdLayer {
	return {
		name,
		left: raster.left,
		top: raster.top,
		right: raster.left + raster.canvas.width,
		bottom: raster.top + raster.canvas.height,
		canvas: raster.canvas,
		...extra
	};
}

/** The panel's outline alone, to sit above its clipped layers the way the editor draws it. */
function rasterizePanelOutline(env: PsdEnv, panel: Layer<PanelLayerData>): Raster | null {
	const vertices: Vec[] = panel.data.vertices;
	return rasterize(env, worldBounds(panel), PANEL_BORDER * env.scale + 2, (ctx) => {
		const m = worldMatrix(panel);
		ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
		ctx.beginPath();
		vertices.forEach((v, i) => (i === 0 ? ctx.moveTo(v.x, v.y) : ctx.lineTo(v.x, v.y)));
		ctx.closePath();
		ctx.lineWidth = PANEL_BORDER;
		ctx.lineJoin = 'miter';
		ctx.strokeStyle = '#000000';
		ctx.stroke();
	});
}

/** Appends the PSD layers for one editor layer. `out` runs bottom to top, like the editor's lists. */
function appendPsdLayers(env: PsdEnv, layer: Layer, out: PsdLayer[]): void {
	if (!layer.visible) return;
	switch (layer.type) {
		case 'POSE':
			// Skeletons are editor guides and are never part of an export.
			return;
		case 'GROUP': {
			const children: PsdLayer[] = [];
			for (const child of layer.children) appendPsdLayers(env, child, children);
			if (children.length) out.push({ name: layer.name || 'Group', children, opened: true });
			return;
		}
		case 'PANEL': {
			const panel = layer as Layer<PanelLayerData>;
			// The panel on its own: white fill and outline, nothing clipped into it.
			const body = rasterizeLayer(env, panel, { skipClipped: true, bodyOnly: true });
			if (!body) return;
			out.push(toPsdLayer(panel.name || 'Panel', body));
			let clippedCount = 0;
			for (const clipped of panel.clippedLayers) {
				if (!clipped.visible || clipped.type === 'POSE') continue;
				// Each clipped layer keeps its own clipped layers baked in, and is clipped to the panel by Photoshop.
				const raster = rasterizeLayer(env, clipped);
				if (!raster) continue;
				out.push(toPsdLayer(clipped.name || clipped.type, raster, { clipping: true }));
				clippedCount++;
			}
			if (clippedCount && panel.data.border) {
				const outline = rasterizePanelOutline(env, panel);
				if (outline) out.push(toPsdLayer(`${panel.name || 'Panel'} outline`, outline));
			}
			return;
		}
		default: {
			const raster = rasterizeLayer(env, layer);
			if (raster) out.push(toPsdLayer(layer.name || layer.type, raster));
		}
	}
}

/**
 * The page as a layered Photoshop document of page size x scale:
 *
 *   - a white background layer;
 *   - per panel: one layer with its white fill and outline, then each clipped layer as its own
 *     raster layer with `clipping: true`, then (when the panel has a border and anything is clipped
 *     into it) the outline again so it stays on top as in the editor;
 *   - loose layers as plain layers, groups as folders;
 *   - text is rasterised; masks and adjustments are baked into the pixels.
 */
export async function exportPsd(state: EditorState, pageIndex: number, images: ImageSource, opts: { scale: number }): Promise<Blob> {
	const page = pageAt(state, pageIndex);
	await preloadPageImages(state, pageIndex, images);

	const scale = cleanScale(opts.scale);
	const rect = exportBounds(state, pageIndex);
	const width = Math.max(1, Math.round(rect.width * scale));
	const height = Math.max(1, Math.round(rect.height * scale));
	assertCanvasSize(width, height);
	const env: PsdEnv = { images, scale, rect, width, height };

	const background = createCanvas(width, height);
	const bg = context2d(background);
	bg.fillStyle = '#ffffff';
	bg.fillRect(0, 0, width, height);

	const children: PsdLayer[] = [{ name: 'Background', left: 0, top: 0, right: width, bottom: height, canvas: background }];
	for (const layer of page.root.children) appendPsdLayers(env, layer, children);

	// The flattened picture other programs show as the preview.
	const composite = renderPage(state, pageIndex, images, scale, '#ffffff');
	const psd: Psd = { width, height, children, canvas: composite };

	const agPsd = await import('ag-psd');
	const buffer = agPsd.writePsd(psd, { generateThumbnail: false });
	return new Blob([buffer], { type: 'image/vnd.adobe.photoshop' });
}

/* ---------- thumbnails and download ---------- */

/** A small JPEG data URL of the page, its longer side `maxSide` pixels. */
export async function renderPageThumbnail(state: EditorState, pageIndex: number, images: ImageSource, maxSide = 320): Promise<string> {
	await preloadPageImages(state, pageIndex, images);
	const rect = exportBounds(state, pageIndex);
	const scale = Math.max(1, maxSide) / Math.max(rect.width, rect.height, 1);
	const canvas = renderPage(state, pageIndex, images, scale, '#ffffff');
	return canvas.toDataURL('image/jpeg', 0.8);
}

/** Saves a blob through a temporary link. */
export function downloadBlob(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = filename;
	link.rel = 'noopener';
	link.style.display = 'none';
	document.body.appendChild(link);
	link.click();
	link.remove();
	// Give the browser time to start reading before the URL goes away.
	setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
