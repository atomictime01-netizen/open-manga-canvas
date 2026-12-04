/**
 * Panel geometry: bounding-box normalisation, edge and corner drags with neighbour propagation,
 * splits, neighbour detection from geometry, reading order, layout presets and generation sizes.
 * Spec section 4.
 */
import {
	DEFAULT_GENERATION_SIZE,
	GENERATION_SIZES,
	GUTTER,
	MIN_LAYER_SIDE,
	PAGE_HEIGHT,
	PAGE_MARGIN,
	PAGE_WIDTH
} from './constants';
import { type Layer, createPanelFromVertices } from './layers';
import { bounds, lerp, mid, sub, unit } from './math';
import type { NeighborPanels, PanelLayerData, PanelSide, ReadingOrder, Size, Vec } from './types';

type Panel = Layer<PanelLayerData>;
type Quad = [Vec, Vec, Vec, Vec];

/** Everything a panel edit can change, for undo. */
export interface PanelSnapshot {
	id: string;
	x: number;
	y: number;
	width: number;
	height: number;
	vertices: Quad;
	clipped: { id: string; x: number; y: number }[];
	position: number;
	neighborPanels: NeighborPanels;
}

const copyQuad = (q: Vec[]): Quad => q.map((v) => ({ x: v.x, y: v.y })) as Quad;
const copyNeighbours = (n: NeighborPanels): NeighborPanels => ({
	left: [...n.left],
	right: [...n.right],
	top: [...n.top],
	bottom: [...n.bottom]
});

export function snapshotPanel(panel: Panel): PanelSnapshot {
	return {
		id: panel.id,
		x: panel.transform.x,
		y: panel.transform.y,
		width: panel.width,
		height: panel.height,
		vertices: copyQuad(panel.data.vertices),
		clipped: panel.clippedLayers.map((l) => ({ id: l.id, x: l.transform.x, y: l.transform.y })),
		position: panel.data.position,
		neighborPanels: copyNeighbours(panel.data.neighborPanels)
	};
}

export function restorePanel(panel: Panel, snap: PanelSnapshot): void {
	panel.transform.x = snap.x;
	panel.transform.y = snap.y;
	panel.transform.size = { width: snap.width, height: snap.height };
	panel.originalSize = { width: snap.width, height: snap.height };
	panel.data.vertices = copyQuad(snap.vertices);
	panel.data.position = snap.position;
	panel.data.neighborPanels = copyNeighbours(snap.neighborPanels);
	for (const c of snap.clipped) {
		const l = panel.clippedLayers.find((x) => x.id === c.id);
		if (l) {
			l.transform.x = c.x;
			l.transform.y = c.y;
		}
	}
	panel.touch();
}

/**
 * Keeps transform.size equal to the bounding box of the vertices. Clipped layers are shifted the
 * other way so they stay where they were on the page.
 */
export function normalizePanel(panel: Panel): void {
	const { min, max } = bounds(panel.data.vertices);
	if (min.x !== 0 || min.y !== 0) {
		panel.transform.x += min.x;
		panel.transform.y += min.y;
		for (const v of panel.data.vertices) {
			v.x -= min.x;
			v.y -= min.y;
		}
		for (const l of panel.clippedLayers) {
			l.transform.x -= min.x;
			l.transform.y -= min.y;
		}
	}
	panel.transform.size = { width: max.x - min.x, height: max.y - min.y };
	panel.originalSize = { ...panel.transform.size };
	panel.touch();
}

/** Panel vertices in the space the panel's transform lives in (page space for top-level panels). */
export const pageVertices = (panel: Panel): Quad =>
	panel.data.vertices.map((v) => ({ x: v.x + panel.transform.x, y: v.y + panel.transform.y })) as Quad;

/* ---------- edge and corner drags (4.3) ---------- */

const EDGE_OWN: Record<PanelSide, { idx: [number, number]; axis: 'x' | 'y' }> = {
	top: { idx: [0, 1], axis: 'y' },
	bottom: { idx: [2, 3], axis: 'y' },
	left: { idx: [0, 3], axis: 'x' },
	right: { idx: [1, 2], axis: 'x' }
};
const EDGE_FACING: Record<PanelSide, [number, number]> = {
	top: [2, 3],
	bottom: [0, 1],
	left: [1, 2],
	right: [0, 3]
};
const CORNER_LINKS: Record<number, [PanelSide, number, PanelSide, number]> = {
	0: ['top', 3, 'left', 1],
	1: ['top', 2, 'right', 0],
	2: ['bottom', 1, 'right', 3],
	3: ['left', 2, 'bottom', 0]
};

const keepsMinimumSize = (panel: Panel): boolean => {
	const { min, max } = bounds(panel.data.vertices);
	return max.x - min.x >= MIN_LAYER_SIDE && max.y - min.y >= MIN_LAYER_SIDE;
};

/**
 * Moves one side of a panel along its axis by `delta`, and the facing side of each neighbour on
 * that side. Call on freshly restored snapshots with the total drag delta. Returns every panel touched.
 */
export function dragPanelEdge(panel: Panel, side: PanelSide, delta: number, lookup: (id: string) => Layer | null): Panel[] {
	const { idx, axis } = EDGE_OWN[side];
	const touched: Panel[] = [panel];
	for (const i of idx) panel.data.vertices[i][axis] += delta;
	if (!keepsMinimumSize(panel)) {
		for (const i of idx) panel.data.vertices[i][axis] -= delta;
		return [];
	}
	if (!panel.data.ignoreNeighbors) {
		for (const id of panel.data.neighborPanels[side]) {
			const n = lookup(id);
			if (!n || !n.isPanel() || n.locked || n === panel) continue;
			for (const i of EDGE_FACING[side]) n.data.vertices[i][axis] += delta;
			if (!keepsMinimumSize(n)) {
				for (const i of EDGE_FACING[side]) n.data.vertices[i][axis] -= delta;
				continue;
			}
			touched.push(n);
		}
	}
	for (const p of touched) normalizePanel(p);
	return touched;
}

/** Moves one vertex freely, and the matching corner of the neighbours on the two adjacent sides. */
export function dragPanelCorner(panel: Panel, vertex: number, delta: Vec, lookup: (id: string) => Layer | null): Panel[] {
	const touched: Panel[] = [panel];
	const v = panel.data.vertices[vertex];
	v.x += delta.x;
	v.y += delta.y;
	if (!panel.data.ignoreNeighbors) {
		const [sideA, vertA, sideB, vertB] = CORNER_LINKS[vertex];
		const apply = (side: PanelSide, vi: number) => {
			for (const id of panel.data.neighborPanels[side]) {
				const n = lookup(id);
				if (!n || !n.isPanel() || n.locked || n === panel || touched.includes(n)) continue;
				// Only move a neighbour's corner when it actually meets the dragged corner.
				n.data.vertices[vi].x += delta.x;
				n.data.vertices[vi].y += delta.y;
				touched.push(n);
			}
		};
		apply(sideA, vertA);
		apply(sideB, vertB);
	}
	for (const p of touched) normalizePanel(p);
	return touched;
}

/* ---------- split (4.3) ---------- */

export type SplitDirection = 'LEFT_RIGHT' | 'TOP_BOTTOM';

/** The two halves of a split, in the panel's local space (before normalisation). */
export function computeSplit(vertices: Quad, direction: SplitDirection, gap = GUTTER): { first: Quad; second: Quad } {
	const [v0, v1, v2, v3] = vertices;
	const half = gap / 2;
	if (direction === 'LEFT_RIGHT') {
		const L = mid(v0, v3);
		const R = mid(v1, v2);
		const C = mid(L, R);
		const u = unit(sub(R, L));
		const cut = (x: number): [Vec, Vec] => {
			const ft = v1.x === v0.x ? 0.5 : (x - v0.x) / (v1.x - v0.x);
			const fb = v2.x === v3.x ? 0.5 : (x - v3.x) / (v2.x - v3.x);
			return [
				{ x, y: lerp(v0.y, v1.y, ft) },
				{ x, y: lerp(v3.y, v2.y, fb) }
			];
		};
		const [lt, lb] = cut(C.x - half * u.x);
		const [rt, rb] = cut(C.x + half * u.x);
		return { first: [{ ...v0 }, lt, lb, { ...v3 }], second: [rt, { ...v1 }, { ...v2 }, rb] };
	}
	const T = mid(v0, v1);
	const B = mid(v3, v2);
	const C = mid(T, B);
	const u = unit(sub(B, T));
	const cut = (y: number): [Vec, Vec] => {
		const fl = v3.y === v0.y ? 0.5 : (y - v0.y) / (v3.y - v0.y);
		const fr = v2.y === v1.y ? 0.5 : (y - v1.y) / (v2.y - v1.y);
		return [
			{ x: lerp(v0.x, v3.x, fl), y },
			{ x: lerp(v1.x, v2.x, fr), y }
		];
	};
	const [tl, tr] = cut(C.y - half * u.y);
	const [bl, br] = cut(C.y + half * u.y);
	return { first: [{ ...v0 }, { ...v1 }, tr, tl], second: [bl, br, { ...v2 }, { ...v3 }] };
}

/* ---------- neighbours from geometry (4.4) ---------- */

interface Edge {
	/** Average coordinate across the gutter axis. */
	at: number;
	/** Span along the edge. */
	from: number;
	to: number;
}

function edgeOf(panel: Panel, side: PanelSide): Edge {
	const v = pageVertices(panel);
	const [a, b] = EDGE_OWN[side].idx.map((i) => v[i]);
	if (side === 'left' || side === 'right') {
		return { at: (a.x + b.x) / 2, from: Math.min(a.y, b.y), to: Math.max(a.y, b.y) };
	}
	return { at: (a.y + b.y) / 2, from: Math.min(a.x, b.x), to: Math.max(a.x, b.x) };
}

const overlap = (a: Edge, b: Edge): number => Math.min(a.to, b.to) - Math.max(a.from, b.from);

/**
 * Rebuilds every panel's neighbour lists from where the panels actually are. Two panels are
 * neighbours across a side when their facing edges are about one gutter apart and overlap.
 */
export function recomputeNeighbours(panels: Panel[], gutter = GUTTER): void {
	for (const p of panels) p.data.neighborPanels = { left: [], right: [], top: [], bottom: [] };
	const minGap = -2;
	const maxGap = gutter * 2;
	const minOverlap = 8;
	for (let i = 0; i < panels.length; i++) {
		for (let j = 0; j < panels.length; j++) {
			if (i === j) continue;
			const a = panels[i];
			const b = panels[j];
			const ar = edgeOf(a, 'right');
			const bl = edgeOf(b, 'left');
			const gapX = bl.at - ar.at;
			if (gapX >= minGap && gapX <= maxGap && overlap(ar, bl) > minOverlap) {
				a.data.neighborPanels.right.push(b.id);
				b.data.neighborPanels.left.push(a.id);
			}
			const ab = edgeOf(a, 'bottom');
			const bt = edgeOf(b, 'top');
			const gapY = bt.at - ab.at;
			if (gapY >= minGap && gapY <= maxGap && overlap(ab, bt) > minOverlap) {
				a.data.neighborPanels.bottom.push(b.id);
				b.data.neighborPanels.top.push(a.id);
			}
		}
	}
}

/* ---------- reading order (4.4) ---------- */

/**
 * Numbers panels 1..n in reading order: rows by top edge, then by x within a row.
 * Panels marked -1 ("not part of the story") keep -1 unless `includeExcluded` is set.
 */
export function assignPositions(panels: Panel[], order: ReadingOrder, includeExcluded = false): void {
	const list = panels.filter((p) => includeExcluded || p.data.position !== -1);
	const info = list.map((p) => {
		const v = pageVertices(p);
		const top = Math.min(v[0].y, v[1].y);
		const bottom = Math.max(v[2].y, v[3].y);
		const cx = (v[0].x + v[1].x + v[2].x + v[3].x) / 4;
		return { p, top, bottom, cx };
	});
	info.sort((a, b) => a.top - b.top);
	const rows: (typeof info)[] = [];
	for (const it of info) {
		const row = rows[rows.length - 1];
		// Same row when this panel starts before the middle of the row's first panel.
		if (row && it.top < (row[0].top + row[0].bottom) / 2) row.push(it);
		else rows.push([it]);
	}
	let n = 1;
	for (const row of rows) {
		row.sort((a, b) => (order === 'RIGHT_TO_LEFT' ? b.cx - a.cx : a.cx - b.cx));
		for (const it of row) it.p.data.position = n++;
	}
}

/** Panels that take part in the story, in reading order. */
export function storyPanels(panels: Panel[]): Panel[] {
	return panels.filter((p) => p.data.position !== -1).sort((a, b) => a.data.position - b.data.position);
}

/* ---------- layout presets (4.5) ---------- */

const X0 = PAGE_MARGIN;
const Y0 = PAGE_MARGIN;
const X1 = PAGE_WIDTH - PAGE_MARGIN;
const Y1 = PAGE_HEIGHT - PAGE_MARGIN;

const rect = (x: number, y: number, w: number, h: number): Quad => [
	{ x, y },
	{ x: x + w, y },
	{ x: x + w, y: y + h },
	{ x, y: y + h }
];

/** Splits a length into parts by weight, with gutters between them. Returns [start, size] pairs. */
function divide(start: number, end: number, weights: number[], gutter = GUTTER): [number, number][] {
	const total = end - start - gutter * (weights.length - 1);
	const sum = weights.reduce((a, b) => a + b, 0);
	const out: [number, number][] = [];
	let at = start;
	for (const w of weights) {
		const size = (total * w) / sum;
		out.push([at, size]);
		at += size + gutter;
	}
	return out;
}

/** A page of rows. Each row is [height weight, column width weights]. */
function rowsLayout(rows: [number, number[]][]): Quad[] {
	const out: Quad[] = [];
	const ys = divide(
		Y0,
		Y1,
		rows.map((r) => r[0])
	);
	rows.forEach(([, cols], i) => {
		const [y, h] = ys[i];
		for (const [x, w] of divide(X0, X1, cols)) out.push(rect(x, y, w, h));
	});
	return out;
}

export interface LayoutPreset {
	id: number;
	name: string;
	panels: Quad[];
}

function diagonalPair(): Quad[] {
	const topCut = X0 + (X1 - X0) * 0.58;
	const bottomCut = X0 + (X1 - X0) * 0.42;
	const g = GUTTER / 2;
	return [
		[
			{ x: X0, y: Y0 },
			{ x: topCut - g, y: Y0 },
			{ x: bottomCut - g, y: Y1 },
			{ x: X0, y: Y1 }
		],
		[
			{ x: topCut + g, y: Y0 },
			{ x: X1, y: Y0 },
			{ x: X1, y: Y1 },
			{ x: bottomCut + g, y: Y1 }
		]
	];
}

function slantedTop(): Quad[] {
	const leftY = Y0 + (Y1 - Y0) * 0.5;
	const rightY = Y0 + (Y1 - Y0) * 0.41;
	const yAt = (x: number) => lerp(leftY, rightY, (x - X0) / (X1 - X0));
	const [[ax, aw], [bx, bw]] = divide(X0, X1, [1, 1]);
	return [
		[
			{ x: X0, y: Y0 },
			{ x: X1, y: Y0 },
			{ x: X1, y: rightY },
			{ x: X0, y: leftY }
		],
		[
			{ x: ax, y: yAt(ax) + GUTTER },
			{ x: ax + aw, y: yAt(ax + aw) + GUTTER },
			{ x: ax + aw, y: Y1 },
			{ x: ax, y: Y1 }
		],
		[
			{ x: bx, y: yAt(bx) + GUTTER },
			{ x: bx + bw, y: yAt(bx + bw) + GUTTER },
			{ x: bx + bw, y: Y1 },
			{ x: bx, y: Y1 }
		]
	];
}

/** The twelve page layouts, all on the 110 margin with 30 gutters. */
export const LAYOUT_PRESETS: LayoutPreset[] = [
	{ id: 0, name: 'Full page', panels: rowsLayout([[1, [1]]]) },
	{ id: 1, name: 'Three strips', panels: rowsLayout([[1, [1]], [1, [1]], [1, [1]]]) },
	{ id: 2, name: 'Two by two', panels: rowsLayout([[1, [1, 1]], [1, [1, 1]]]) },
	{ id: 3, name: 'Pair, then two strips', panels: rowsLayout([[1.1, [1, 1]], [1, [1]], [1, [1]]]) },
	{ id: 4, name: 'Two strips, then pair', panels: rowsLayout([[1, [1]], [1, [1]], [1.1, [1, 1]]]) },
	{ id: 5, name: 'Staggered six', panels: rowsLayout([[1, [3, 2]], [1, [2, 3]], [1, [3, 2]]]) },
	{ id: 6, name: 'Short over tall', panels: rowsLayout([[3, [1]], [7, [1]]]) },
	{ id: 7, name: 'Diagonal pair', panels: diagonalPair() },
	{ id: 8, name: 'Slanted top, two below', panels: slantedTop() },
	{ id: 9, name: 'Four strips', panels: rowsLayout([[1, [1]], [1, [1]], [1, [1]], [1, [1]]]) },
	{ id: 10, name: 'Two by three', panels: rowsLayout([[1, [1, 1]], [1, [1, 1]], [1, [1, 1]]]) },
	{ id: 11, name: 'Pair, strip, pair', panels: rowsLayout([[1, [1, 1]], [1, [1]], [1, [1, 1]]]) }
];

/** Builds fresh panel layers for a preset, with neighbours and reading order filled in. */
export function buildPresetPanels(presetId: number, order: ReadingOrder, locked = false): Panel[] {
	const preset = LAYOUT_PRESETS.find((p) => p.id === presetId) ?? LAYOUT_PRESETS[0];
	const panels = preset.panels.map((q, i) => {
		const p = createPanelFromVertices(copyQuad(q), `Panel ${i + 1}`);
		p.locked = locked;
		p.data.position = 0;
		return p;
	});
	recomputeNeighbours(panels);
	assignPositions(panels, order, true);
	panels.forEach((p) => (p.name = `Panel ${p.data.position}`));
	return panels;
}

/* ---------- generation size (4.6) ---------- */

/** The generation size whose aspect ratio is closest to the given box, compared on a log scale. */
export function pickGenerationSize(width: number, height: number): Size {
	if (!(width > 0) || !(height > 0)) return { ...DEFAULT_GENERATION_SIZE };
	const target = Math.log(width / height);
	let best = DEFAULT_GENERATION_SIZE;
	let bestDiff = Infinity;
	for (const s of GENERATION_SIZES) {
		const diff = Math.abs(Math.log(s.width / s.height) - target);
		if (diff < bestDiff) {
			bestDiff = diff;
			best = s;
		}
	}
	return { ...best };
}
