/**
 * Selection-handle geometry: where the handles of a selected layer are, and which one is under
 * the pointer. The renderer draws from the same list the tools hit-test against, so what you
 * see is what you can grab.
 *
 * Handle positions are in world units. Sizes that should stay constant on screen (grab radii,
 * the rotation handle's offset) are given in screen pixels and divided by the zoom here.
 */
import { CHROME, VERTEX_GRAB_RADIUS } from './constants';
import { panelWorldVertices, worldCorners, worldMatrix } from './geometry';
import type { Layer } from './layers';
import { dist, matApply, mid, unit } from './math';
import { hasBubbleTail, tailGeometry } from './text/bubble';
import type { PoseLayerData, TextLayerData, Vec } from './types';

export type HandleKind = 'corner' | 'edge' | 'rotate' | 'vertex' | 'panel-edge' | 'tail' | 'joint';

export interface Handle {
	kind: HandleKind;
	/**
	 * corner / vertex: 0 top-left, 1 top-right, 2 bottom-right, 3 bottom-left.
	 * edge / panel-edge: 0 top, 1 right, 2 bottom, 3 left.
	 * joint: index into body.candidate. tail, rotate: 0.
	 */
	index: number;
	world: Vec;
}

/** Sides shorter than this many screen pixels get no edge bar. */
export const EDGE_BAR_MIN_SIDE = 20;

/** Length in world units of the bar drawn on a side that is `side` world units long. */
export function edgeBarLength(side: number, zoom: number): number {
	const z = zoom > 0 ? zoom : 1;
	return Math.min(CHROME.edgeBarLength / z, Math.max(CHROME.edgeBarThickness / z, side - EDGE_BAR_MIN_SIDE / z));
}

interface HandleGeometry extends Handle {
	/** Edge bars: unit direction of the side and half the bar length, world units. */
	along?: Vec;
	half?: number;
	/** Vertices: length of the shorter side meeting at this corner, world units. */
	reach?: number;
}

/** Is a pose joint present? Missing joints are stored as negative coordinates. */
const jointPresent = (p: [number, number] | undefined): p is [number, number] =>
	!!p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && !(p[0] < 0 && p[1] < 0);

function edgeHandles(kind: 'edge' | 'panel-edge', corners: Vec[], zoom: number): HandleGeometry[] {
	const out: HandleGeometry[] = [];
	for (let i = 0; i < 4; i++) {
		const a = corners[i];
		const b = corners[(i + 1) % 4];
		const side = dist(a, b);
		if (side * zoom < EDGE_BAR_MIN_SIDE) continue;
		out.push({ kind, index: i, world: mid(a, b), along: unit({ x: b.x - a.x, y: b.y - a.y }), half: edgeBarLength(side, zoom) / 2 });
	}
	return out;
}

function geometry(layer: Layer, zoom: number): HandleGeometry[] {
	if (layer.locked || !layer.visible || layer.type === 'GROUP') return [];
	const z = zoom > 0 ? zoom : 1;

	if (layer.type === 'PANEL') {
		// Panels: a disc on each vertex and a bar on each edge. They do not rotate.
		const v = panelWorldVertices(layer);
		if (v.length !== 4) return [];
		const out: HandleGeometry[] = v.map((world, index) => ({
			kind: 'vertex' as const,
			index,
			world,
			reach: Math.min(dist(world, v[(index + 1) % 4]), dist(world, v[(index + 3) % 4]))
		}));
		return out.concat(edgeHandles('panel-edge', v, z));
	}

	const c = worldCorners(layer);
	const corners: HandleGeometry[] = c.map((world, index) => ({ kind: 'corner' as const, index, world }));

	if (layer.type === 'POSE') {
		// Poses: one handle per joint, plus the corners for scaling the whole figure.
		const m = worldMatrix(layer);
		const body = (layer.data as PoseLayerData).body;
		const joints: HandleGeometry[] = [];
		(body?.candidate ?? []).forEach((p, index) => {
			if (jointPresent(p)) joints.push({ kind: 'joint', index, world: matApply(m, { x: p[0], y: p[1] }) });
		});
		return joints.concat(corners);
	}

	const out = corners.concat(edgeHandles('edge', c, z));

	// Rotation handle: a fixed screen distance above the top centre, turning with the layer.
	const top = mid(c[0], c[1]);
	let up = unit({ x: c[0].x - c[3].x, y: c[0].y - c[3].y });
	if (up.x === 0 && up.y === 0) {
		const along = unit({ x: c[1].x - c[0].x, y: c[1].y - c[0].y });
		up = along.x === 0 && along.y === 0 ? { x: 0, y: -1 } : { x: along.y, y: -along.x };
	}
	const off = CHROME.rotationHandleOffset / z;
	out.push({ kind: 'rotate', index: 0, world: { x: top.x + up.x * off, y: top.y + up.y * off } });

	if (layer.type === 'TEXT') {
		const d = layer.data as TextLayerData;
		if (hasBubbleTail(d)) {
			out.push({ kind: 'tail', index: 0, world: matApply(worldMatrix(layer), tailGeometry(layer.transform.size, d).tip) });
		}
	}
	return out;
}

const strip = (h: HandleGeometry): Handle => ({ kind: h.kind, index: h.index, world: h.world });

/**
 * Every handle of a layer, in world positions. `zoom` is screen pixels per world unit.
 * Locked and hidden layers have none.
 *
 *   panel            4 vertices, 4 edge bars
 *   pose             joints, 4 corners
 *   everything else  4 corners, 4 edge bars, a rotation handle
 *   procedural speech bubble with a tail: also the tail tip
 */
export function layerHandles(layer: Layer, zoom: number): Handle[] {
	return geometry(layer, zoom).map(strip);
}

/** Tested in this order; the first group with a handle under the pointer wins. */
const PRIORITY: HandleKind[][] = [['tail'], ['joint'], ['rotate'], ['corner', 'vertex'], ['edge', 'panel-edge']];

/**
 * The handle under a world point, or null. Within one priority group the nearest handle wins.
 * Grab radii are screen pixels; a panel vertex also keeps its world-unit radius when that is
 * larger, limited so it never swallows a short side.
 */
export function hitHandle(layer: Layer, world: Vec, zoom: number, slop = 1): Handle | null {
	const z = zoom > 0 ? zoom : 1;
	const handles = geometry(layer, z);
	if (!handles.length) return null;
	const grab = (CHROME.handleGrabRadius * slop) / z;

	for (const kinds of PRIORITY) {
		let best: HandleGeometry | null = null;
		let bestD = Infinity;
		for (const h of handles) {
			if (!kinds.includes(h.kind)) continue;
			let d: number;
			let radius: number;
			if (h.along && h.half !== undefined) {
				// Bars: distance to the bar's centre line.
				const dx = world.x - h.world.x;
				const dy = world.y - h.world.y;
				const a = Math.max(0, Math.abs(dx * h.along.x + dy * h.along.y) - h.half);
				const b = Math.abs(dx * h.along.y - dy * h.along.x);
				d = Math.hypot(a, b);
				radius = grab * 0.75;
			} else {
				d = dist(world, h.world);
				if (h.kind === 'tail') radius = (CHROME.tailGrabRadius * slop) / z;
				else if (h.kind === 'vertex') radius = Math.max(grab, Math.min(VERTEX_GRAB_RADIUS, (h.reach ?? Infinity) * 0.3));
				else radius = grab;
			}
			if (d <= radius && d < bestD) {
				best = h;
				bestD = d;
			}
		}
		if (best) return strip(best);
	}
	return null;
}
