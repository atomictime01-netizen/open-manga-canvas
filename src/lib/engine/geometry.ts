/**
 * Where layers are. One set of matrices is shared by the renderer, hit testing and tools,
 * so what you see and what you click always agree.
 *
 *   layer-local space  : (0,0) .. (size.width, size.height), before the layer's own rotation
 *   parent space       : the space transform.x / transform.y are expressed in
 *   world space        : page units (a comic page is 1700 x 2400)
 *   screen space       : CSS pixels, world * zoom + view offset
 *
 * A clipped layer's parent space depends on its host:
 *   - in a panel: the panel's local space, scale 1
 *   - in an image: the image's ORIGINAL pixel space, so it scales and rotates with the image
 */
import { HIT_TOLERANCE } from './constants';
import type { Layer } from './layers';
import {
	IDENTITY,
	type Mat,
	matApply,
	matApplyDelta,
	matInvert,
	matMul,
	matRotateAbout,
	matScale,
	matScaleOf,
	matTranslate,
	pointNearPolygon
} from './math';
import type { Rect, Vec, ViewTransform } from './types';

/** Maps a contained layer's parent space into the container's local space. */
export function contentMatrix(container: Layer | null, clipped: boolean): Mat {
	if (!container || !clipped) return IDENTITY;
	if (container.type === 'IMAGE') {
		const ow = container.originalSize.width || container.width || 1;
		const oh = container.originalSize.height || container.height || 1;
		return matScale(container.width / ow, container.height / oh);
	}
	return IDENTITY;
}

/** Maps layer-local space into the container's local space. Apply with ctx.transform(...m). */
export function localMatrix(layer: Layer): Mat {
	const t = layer.transform;
	const own = matMul(matTranslate(t.x, t.y), matRotateAbout(t.rotation, t.size.width / 2, t.size.height / 2));
	return matMul(contentMatrix(layer.container, layer.clipped), own);
}

/** Maps layer-local space into world space. */
export function worldMatrix(layer: Layer): Mat {
	if (!layer.container) return matTranslate(layer.transform.x, layer.transform.y);
	return matMul(worldMatrix(layer.container), localMatrix(layer));
}

/** Maps the layer's parent space (where transform.x/y live) into world space. */
export function parentSpaceMatrix(layer: Layer): Mat {
	if (!layer.container) return IDENTITY;
	return matMul(worldMatrix(layer.container), contentMatrix(layer.container, layer.clipped));
}

export const localToWorld = (layer: Layer, p: Vec): Vec => matApply(worldMatrix(layer), p);
export const worldToLocal = (layer: Layer, p: Vec): Vec => matApply(matInvert(worldMatrix(layer)), p);

/** Converts a world-space movement into the layer's parent space. */
export const worldDeltaToParent = (layer: Layer, d: Vec): Vec =>
	matApplyDelta(matInvert(parentSpaceMatrix(layer)), d);

/** Converts a world point into the layer's parent space. */
export const worldToParent = (layer: Layer, p: Vec): Vec => matApply(matInvert(parentSpaceMatrix(layer)), p);

/** How many world units one layer-local unit covers. */
export const worldScaleOf = (layer: Layer): number => matScaleOf(worldMatrix(layer));

export const worldCenter = (layer: Layer): Vec =>
	localToWorld(layer, { x: layer.width / 2, y: layer.height / 2 });

/** The four corners of the layer box in world space: TL, TR, BR, BL. */
export function worldCorners(layer: Layer): [Vec, Vec, Vec, Vec] {
	const m = worldMatrix(layer);
	const w = layer.width;
	const h = layer.height;
	return [matApply(m, { x: 0, y: 0 }), matApply(m, { x: w, y: 0 }), matApply(m, { x: w, y: h }), matApply(m, { x: 0, y: h })];
}

/** Axis-aligned world bounds of the layer box. */
export function worldBounds(layer: Layer): Rect {
	const c = worldCorners(layer);
	const xs = c.map((p) => p.x);
	const ys = c.map((p) => p.y);
	const x = Math.min(...xs);
	const y = Math.min(...ys);
	return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** A panel's polygon in world space. */
export function panelWorldVertices(panel: Layer): Vec[] {
	const m = worldMatrix(panel);
	return (panel.data.vertices as Vec[]).map((v) => matApply(m, v));
}

/** Total rotation of a layer in world space (its own plus any rotated hosts). */
export function worldRotation(layer: Layer): number {
	let r = 0;
	let l: Layer | null = layer;
	while (l) {
		r += l.transform.rotation;
		l = l.container;
	}
	return r;
}

/** Is the world point on this layer's own shape (box, or polygon for panels)? */
export function hitsLayerShape(layer: Layer, world: Vec, tolerance = HIT_TOLERANCE): boolean {
	const p = worldToLocal(layer, world);
	const tol = tolerance / (worldScaleOf(layer) || 1);
	if (layer.type === 'PANEL') return pointNearPolygon(p, layer.data.vertices as Vec[], tol);
	return p.x >= -tol && p.y >= -tol && p.x <= layer.width + tol && p.y <= layer.height + tol;
}

/**
 * Hit test that respects clipping: a clipped layer only counts where its host shows it,
 * unless it is the selected layer (whose ghost is drawn unclipped and can be grabbed anywhere).
 */
export function hitsLayer(layer: Layer, world: Vec, selectedId: string | null, tolerance = HIT_TOLERANCE): boolean {
	if (!layer.visible) return false;
	if (!hitsLayerShape(layer, world, tolerance)) return false;
	if (layer.id === selectedId) return true;
	let l: Layer = layer;
	while (l.clipped && l.container) {
		if (!hitsLayerShape(l.container, world, 0)) return false;
		l = l.container;
	}
	return true;
}

/**
 * All layers under a root, topmost first, with clipped layers before the layer they sit in.
 * Hidden subtrees are skipped. The root itself is not included.
 */
export function hitOrder(root: Layer): Layer[] {
	const out: Layer[] = [];
	const visit = (layer: Layer) => {
		if (!layer.visible) return;
		for (let i = layer.clippedLayers.length - 1; i >= 0; i--) visit(layer.clippedLayers[i]);
		for (let i = layer.children.length - 1; i >= 0; i--) visit(layer.children[i]);
		if (layer.type !== 'GROUP') out.push(layer);
	};
	for (let i = root.children.length - 1; i >= 0; i--) visit(root.children[i]);
	return out;
}

/* ---------- view ---------- */

export const screenToWorld = (view: ViewTransform, p: Vec): Vec => ({
	x: (p.x - view.x) / view.zoom,
	y: (p.y - view.y) / view.zoom
});

export const worldToScreen = (view: ViewTransform, p: Vec): Vec => ({
	x: p.x * view.zoom + view.x,
	y: p.y * view.zoom + view.y
});

/** New view after zooming to `zoom` while keeping screen point `p` fixed. */
export function zoomAt(view: ViewTransform, p: Vec, zoom: number): ViewTransform {
	const wx = (p.x - view.x) / view.zoom;
	const wy = (p.y - view.y) / view.zoom;
	return { zoom, x: p.x - wx * zoom, y: p.y - wy * zoom };
}

/** A view that fits a world rectangle inside a viewport, centred, with padding in screen pixels. */
export function fitView(rect: Rect, viewportWidth: number, viewportHeight: number, padding = 48): ViewTransform {
	const zoom = Math.max(
		0.01,
		Math.min((viewportWidth - padding * 2) / rect.width, (viewportHeight - padding * 2) / rect.height, 4)
	);
	return {
		zoom,
		x: (viewportWidth - rect.width * zoom) / 2 - rect.x * zoom,
		y: (viewportHeight - rect.height * zoom) / 2 - rect.y * zoom
	};
}

/* ---------- cover fit (spec 4.6) ---------- */

/**
 * Position and size, in the panel's local space, for an image of the given pixel size to cover
 * the panel's bounding box, centred.
 */
export function coverFit(panel: Layer, imageWidth: number, imageHeight: number): { x: number; y: number; width: number; height: number } {
	const pw = panel.width;
	const ph = panel.height;
	const s = Math.max(pw / imageWidth, ph / imageHeight);
	const width = imageWidth * s;
	const height = imageHeight * s;
	return { x: (pw - width) / 2, y: (ph - height) / 2, width, height };
}

/**
 * Like coverFit, but shifted so the union of the face boxes (image pixel space) sits in the
 * middle of the panel, clamped so no panel background shows.
 */
export function faceAwareCover(
	panel: Layer,
	imageWidth: number,
	imageHeight: number,
	faces: { bbox: [number, number, number, number] }[]
): { x: number; y: number; width: number; height: number } {
	const fit = coverFit(panel, imageWidth, imageHeight);
	if (!faces.length) return fit;
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const f of faces) {
		minX = Math.min(minX, f.bbox[0]);
		minY = Math.min(minY, f.bbox[1]);
		maxX = Math.max(maxX, f.bbox[0] + f.bbox[2]);
		maxY = Math.max(maxY, f.bbox[1] + f.bbox[3]);
	}
	const s = fit.width / imageWidth;
	const cx = ((minX + maxX) / 2) * s;
	const cy = ((minY + maxY) / 2) * s;
	const x = Math.min(0, Math.max(panel.width - fit.width, panel.width / 2 - cx));
	const y = Math.min(0, Math.max(panel.height - fit.height, panel.height / 2 - cy));
	return { x, y, width: fit.width, height: fit.height };
}
