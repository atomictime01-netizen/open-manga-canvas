/**
 * Sketch layers: brush strokes rasterised to an offscreen canvas that is cached per layer and
 * rebuilt only when the layer changes. While a stroke is being drawn only its new segments are
 * added, so painting stays fast on a busy sketch.
 */
import type { Layer } from '../layers';
import type { SketchBrush, SketchLayerData, SketchStroke, Vec } from '../types';

/** Longest canvas side in pixels. Bigger sketches are rasterised smaller and stretched. */
const MAX_SIDE = 4096;

interface SketchCache {
	canvas: HTMLCanvasElement;
	revision: number;
	width: number;
	height: number;
	scale: number;
	/** The brushes array and a summary of it (colours, radii, stroke counts) the canvas was painted from. */
	brushes: SketchBrush[];
	signature: string;
	/** The points array of the last stroke painted, and how many of its points are on the canvas. */
	lastPoints: Vec[] | null;
	lastLength: number;
}

const cache = new WeakMap<Layer, SketchCache>();

/** Colours with their own transparency must be stroked in one go, or the joints show double. */
const isOpaque = (colour: string): boolean => /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(colour.trim());

function paintStroke(ctx: CanvasRenderingContext2D, brush: SketchBrush, stroke: SketchStroke, scale: number, from = 0): void {
	const pts = stroke.points;
	if (!pts.length) return;
	ctx.globalCompositeOperation = stroke.erase ? 'destination-out' : 'source-over';
	ctx.strokeStyle = stroke.erase ? '#000' : brush.color;
	ctx.fillStyle = ctx.strokeStyle;
	ctx.lineWidth = Math.max(0.5, brush.radius * 2 * scale);
	if (pts.length === 1) {
		ctx.beginPath();
		ctx.arc(pts[0].x * scale, pts[0].y * scale, Math.max(0.25, brush.radius * scale), 0, Math.PI * 2);
		ctx.fill();
		return;
	}
	const start = Math.max(0, Math.min(from, pts.length - 2));
	ctx.beginPath();
	ctx.moveTo(pts[start].x * scale, pts[start].y * scale);
	for (let i = start + 1; i < pts.length; i++) ctx.lineTo(pts[i].x * scale, pts[i].y * scale);
	ctx.stroke();
}

function lastStrokeOf(brushes: SketchBrush[]): { brush: SketchBrush; stroke: SketchStroke } | null {
	for (let b = brushes.length - 1; b >= 0; b--) {
		const strokes = brushes[b].strokes;
		if (strokes?.length) return { brush: brushes[b], stroke: strokes[strokes.length - 1] };
	}
	return null;
}

/**
 * The layer's strokes as a canvas, drawn at the layer's size (stroke points are in layer-local
 * units). Round caps and joins; erase strokes cut through what was drawn before them.
 */
export function getSketchCanvas(layer: Layer<SketchLayerData>): HTMLCanvasElement {
	const brushes = layer.data?.brushes ?? [];
	const scale = Math.min(1, MAX_SIDE / Math.max(1, layer.width, layer.height));
	const width = Math.max(1, Math.ceil(layer.width * scale));
	const height = Math.max(1, Math.ceil(layer.height * scale));
	const signature = brushes.map((b) => `${b.color}:${b.radius}:${b.strokes?.length ?? 0}`).join('|');
	const last = lastStrokeOf(brushes);
	const lastLength = last?.stroke.points.length ?? 0;

	let c = cache.get(layer);
	const sameShape = !!c && c.width === width && c.height === height && c.brushes === brushes && c.signature === signature;
	if (c && sameShape && c.lastPoints === (last?.stroke.points ?? null) && c.lastLength === lastLength) {
		// Same strokes as last time (the layer only moved, or nothing changed at all).
		c.revision = layer.revision;
		return c.canvas;
	}

	if (c && sameShape && last && c.lastPoints === last.stroke.points && last.stroke.points.length > c.lastLength && c.lastLength >= 1 && (last.stroke.erase || isOpaque(last.brush.color))) {
		// The stroke in progress grew: add only the new segments.
		const ctx = c.canvas.getContext('2d');
		if (ctx) {
			ctx.lineCap = 'round';
			ctx.lineJoin = 'round';
			paintStroke(ctx, last.brush, last.stroke, c.scale, c.lastLength - 1);
			ctx.globalCompositeOperation = 'source-over';
			c.revision = layer.revision;
			c.lastLength = last.stroke.points.length;
			return c.canvas;
		}
	}

	const canvas = c?.canvas ?? document.createElement('canvas');
	if (canvas.width !== width) canvas.width = width;
	if (canvas.height !== height) canvas.height = height;
	const ctx = canvas.getContext('2d');
	if (ctx) {
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.globalCompositeOperation = 'source-over';
		ctx.clearRect(0, 0, width, height);
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		for (const brush of brushes) for (const stroke of brush.strokes ?? []) paintStroke(ctx, brush, stroke, scale);
		ctx.globalCompositeOperation = 'source-over';
	}
	c = {
		canvas,
		revision: layer.revision,
		width,
		height,
		scale,
		brushes,
		signature,
		lastPoints: last?.stroke.points ?? null,
		lastLength
	};
	cache.set(layer, c);
	return canvas;
}
