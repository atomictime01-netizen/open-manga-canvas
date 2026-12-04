/**
 * Bubble styles. 'b0' is the procedural ellipse (drawn by ./bubble). 'b1'..'b12' are art styles
 * generated here from deterministic maths: every outline below is computed, nothing is traced
 * or imported. Each art style is a list of SVG path strings in a nominal box, painted in two
 * colours ("ink" = backgroundStrokeColor underneath, "paper" = backgroundColor on top) and
 * stretched to the layer box.
 *
 * Every sub-path is wound clockwise (y down), so several overlapping sub-paths in one path
 * string fill as their union under the non-zero rule. That is what makes the "ink shape, then
 * a slightly smaller paper shape" trick give a clean outline around clouds built from circles.
 */
import { seededRandom } from '../math';
import type { Rect } from '../types';

export interface BubblePathDef {
	path: string;
	fill: 'ink' | 'paper';
}

export interface BubbleStyle {
	id: string;
	name: string;
	/** Nominal design box the paths are drawn in. */
	width: number;
	height: number;
	/** True for the ellipse drawn in code (tail and wobble available). */
	procedural: boolean;
	hasTail: boolean;
	paths: BubblePathDef[];
	/** Where text sits, in the nominal box. Defaults to the whole box. */
	textBox?: Rect;
}

export const DEFAULT_BUBBLE_STYLE = 'b0';
export const THOUGHT_BUBBLE_STYLE = 'b1';
export const SHOUT_BUBBLE_STYLE = 'b2';

/* ---------- path helpers ---------- */

interface Pt {
	x: number;
	y: number;
}

const TAU = Math.PI * 2;

/** One decimal place, no negative zero. */
const n1 = (v: number): string => {
	const r = Math.round(v * 10) / 10;
	return r === 0 ? '0' : String(r);
};

/** Positive = clockwise on screen (y grows downward). */
function signedArea(pts: Pt[]): number {
	let a = 0;
	for (let i = 0; i < pts.length; i++) {
		const p = pts[i];
		const q = pts[(i + 1) % pts.length];
		a += p.x * q.y - q.x * p.y;
	}
	return a / 2;
}

const clockwise = (pts: Pt[]): Pt[] => (signedArea(pts) >= 0 ? pts : [...pts].reverse());

function polygon(pts: Pt[]): string {
	const p = clockwise(pts);
	return 'M' + p.map((q) => `${n1(q.x)} ${n1(q.y)}`).join('L') + 'Z';
}

function ellipse(cx: number, cy: number, rx: number, ry: number): string {
	const a = `A${n1(rx)} ${n1(ry)} 0 1 1 `;
	return `M${n1(cx - rx)} ${n1(cy)}${a}${n1(cx + rx)} ${n1(cy)}${a}${n1(cx - rx)} ${n1(cy)}Z`;
}

const circle = (cx: number, cy: number, r: number): string => ellipse(cx, cy, r, r);

/** A stadium shape inset from the box by `inset` on every side. */
function pill(width: number, height: number, inset: number): string {
	const x0 = inset;
	const y0 = inset;
	const x1 = width - inset;
	const y1 = height - inset;
	const r = (y1 - y0) / 2;
	const arc = `A${n1(r)} ${n1(r)} 0 0 1 `;
	return `M${n1(x0 + r)} ${n1(y0)}L${n1(x1 - r)} ${n1(y0)}${arc}${n1(x1 - r)} ${n1(y1)}L${n1(x0 + r)} ${n1(y1)}${arc}${n1(x0 + r)} ${n1(y0)}Z`;
}

/**
 * Moves every edge of a clockwise polygon inward by `t` (outward when negative) and joins the
 * moved edges with mitres. Very sharp corners are limited so thin spikes do not turn inside out.
 */
function offsetPolygon(input: Pt[], t: number, mitreLimit = 3.5): Pt[] {
	const pts = clockwise(input);
	const n = pts.length;
	const normals: Pt[] = [];
	for (let i = 0; i < n; i++) {
		const p = pts[i];
		const q = pts[(i + 1) % n];
		const dx = q.x - p.x;
		const dy = q.y - p.y;
		const l = Math.hypot(dx, dy) || 1;
		// For a clockwise polygon with y down, the interior is to the right of each edge.
		normals.push({ x: -dy / l, y: dx / l });
	}
	const out: Pt[] = [];
	for (let i = 0; i < n; i++) {
		const a = normals[(i + n - 1) % n];
		const b = normals[i];
		const sx = a.x + b.x;
		const sy = a.y + b.y;
		const denom = 1 + a.x * b.x + a.y * b.y;
		let k = denom > 1e-6 ? 1 / denom : 0;
		const reach = Math.hypot(sx, sy) * k;
		if (reach > mitreLimit) k *= mitreLimit / reach;
		out.push({ x: pts[i].x + sx * k * t, y: pts[i].y + sy * k * t });
	}
	return out;
}

interface StarOptions {
	seed: number;
	/** Outer points are pulled in by up to this fraction. */
	jitterOuter?: number;
	/** Inner points vary by plus or minus half this fraction. */
	jitterInner?: number;
	/** Angular jitter as a fraction of one spike. */
	jitterAngle?: number;
	rotation?: number;
}

/** A spiky closed outline around an ellipse: alternating outer tips and inner valleys. */
function star(cx: number, cy: number, rx: number, ry: number, spikes: number, inner: number, o: StarOptions): Pt[] {
	const rand = seededRandom(o.seed);
	const step = TAU / spikes;
	const rot = o.rotation ?? -Math.PI / 2;
	const pts: Pt[] = [];
	for (let i = 0; i < spikes; i++) {
		const ja = (o.jitterAngle ?? 0) * step;
		const aTip = rot + i * step + (rand() - 0.5) * ja;
		const aValley = rot + (i + 0.5) * step + (rand() - 0.5) * ja;
		const tip = 1 - rand() * (o.jitterOuter ?? 0);
		const valley = inner * (1 + (rand() - 0.5) * (o.jitterInner ?? 0));
		pts.push({ x: cx + rx * tip * Math.cos(aTip), y: cy + ry * tip * Math.sin(aTip) });
		pts.push({ x: cx + rx * valley * Math.cos(aValley), y: cy + ry * valley * Math.sin(aValley) });
	}
	return pts;
}

/** `count` points evenly spaced by arc length round an ellipse. */
function ellipseByArc(cx: number, cy: number, a: number, b: number, count: number, phase = 0): Pt[] {
	const samples = 720;
	const cum: number[] = [0];
	let prev = { x: cx + a, y: cy };
	for (let i = 1; i <= samples; i++) {
		const t = (i / samples) * TAU;
		const p = { x: cx + a * Math.cos(t), y: cy + b * Math.sin(t) };
		cum.push(cum[i - 1] + Math.hypot(p.x - prev.x, p.y - prev.y));
		prev = p;
	}
	const total = cum[samples];
	const out: Pt[] = [];
	const shift = phase - Math.floor(phase);
	let j = 0;
	for (let i = 0; i < count; i++) {
		// Targets only grow, so the search index never has to go back.
		const target = ((i + shift) / count) * total;
		while (j < samples - 1 && cum[j + 1] < target) j++;
		const span = cum[j + 1] - cum[j] || 1;
		const t = ((j + (target - cum[j]) / span) / samples) * TAU;
		out.push({ x: cx + a * Math.cos(t), y: cy + b * Math.sin(t) });
	}
	return out;
}

/* ---------- the twelve art styles ---------- */

const OUTLINE = 6;

function art(id: string, name: string, width: number, height: number, paths: BubblePathDef[], textBox: Rect): BubbleStyle {
	return { id, name, width, height, procedural: false, hasTail: false, paths, textBox };
}

/** Ink polygon with a paper polygon inset by the outline width. */
function outlined(pts: Pt[], t = OUTLINE): BubblePathDef[] {
	return [
		{ path: polygon(pts), fill: 'ink' },
		{ path: polygon(offsetPolygon(pts, t)), fill: 'paper' }
	];
}

/** b1: a cloud body made of overlapping puffs, with two small puffs trailing off below. */
function thoughtCloud(): BubbleStyle {
	const rand = seededRandom(11);
	const cx = 200;
	const cy = 122;
	const a = 128;
	const b = 62;
	const puffs = ellipseByArc(cx, cy, a, b, 10, rand() * 0.5).map((p) => ({ ...p, r: 40 + rand() * 12 }));
	const trail = [
		{ x: 118, y: 266, r: 14 },
		{ x: 92, y: 286, r: 7 }
	];
	const shape = (grow: number): string =>
		ellipse(cx, cy, a + 8 + grow, b + 8 + grow) +
		puffs.map((p) => circle(p.x, p.y, p.r + grow)).join('') +
		trail.map((p) => circle(p.x, p.y, p.r + grow)).join('');
	return art(
		THOUGHT_BUBBLE_STYLE,
		'Thought cloud',
		400,
		300,
		[
			{ path: shape(OUTLINE), fill: 'ink' },
			{ path: shape(0), fill: 'paper' }
		],
		{ x: 52, y: 40, width: 296, height: 164 }
	);
}

/** b2: a wide oval ringed with many small teeth. */
function shoutOval(): BubbleStyle {
	const pts = star(200, 150, 196, 146, 26, 0.86, { seed: 29, jitterOuter: 0.05, jitterInner: 0.04, jitterAngle: 0.2 });
	return art(SHOUT_BUBBLE_STYLE, 'Shout', 400, 300, outlined(pts), { x: 42, y: 35, width: 316, height: 230 });
}

/** b3: a round burst with short, even spikes. */
function roundBurst(): BubbleStyle {
	const pts = star(180, 180, 176, 176, 16, 0.74, { seed: 37, jitterOuter: 0.08, jitterInner: 0.03, jitterAngle: 0.12 });
	return art('b3', 'Burst', 360, 360, outlined(pts), { x: 60, y: 60, width: 240, height: 240 });
}

/** b4: a tall, narrow explosion with uneven spikes. */
function tallBurst(): BubbleStyle {
	const pts = star(120, 200, 116, 196, 12, 0.6, { seed: 43, jitterOuter: 0.22, jitterInner: 0.1, jitterAngle: 0.18 });
	return art('b4', 'Tall burst', 240, 400, outlined(pts), { x: 56, y: 88, width: 128, height: 224 });
}

/** b5: a pill drawn inverted: thin paper rim, heavy ink band, paper window for the text. */
function invertedPill(): BubbleStyle {
	return art(
		'b5',
		'Inverted pill',
		400,
		240,
		[
			{ path: pill(400, 240, 0), fill: 'paper' },
			{ path: pill(400, 240, 5), fill: 'ink' },
			{ path: pill(400, 240, 30), fill: 'paper' }
		],
		{ x: 44, y: 34, width: 312, height: 172 }
	);
}

/** b6: a starburst with large, irregular spikes. */
function starburst(): BubbleStyle {
	const pts = star(200, 170, 196, 166, 12, 0.56, { seed: 53, jitterOuter: 0.18, jitterInner: 0.08, jitterAngle: 0.16 });
	return art('b6', 'Starburst', 400, 340, outlined(pts), { x: 98, y: 85, width: 204, height: 170 });
}

/** b7: a pixel-art bubble on a 20 x 15 grid, with a stepped tail at the bottom. */
function pixelBubble(): BubbleStyle {
	const cell = 20;
	const cols = 20;
	// One [first, last] column run per row; null = empty row.
	const rows: ([number, number] | null)[] = [
		[2, 17],
		[1, 18],
		[0, 19],
		[0, 19],
		[0, 19],
		[0, 19],
		[0, 19],
		[0, 19],
		[0, 19],
		[0, 19],
		[1, 18],
		[2, 17],
		[4, 8],
		[4, 6],
		[4, 5]
	];
	const filled = (r: number, c: number): boolean => {
		const run = rows[r];
		return !!run && c >= run[0] && c <= run[1];
	};
	// The paper is the ink shape with one cell eaten away all round.
	const inner: ([number, number] | null)[] = rows.map((_, r) => {
		let first = -1;
		let last = -1;
		for (let c = 0; c < cols; c++) {
			let keep = true;
			for (let dr = -1; dr <= 1 && keep; dr++) {
				for (let dc = -1; dc <= 1 && keep; dc++) {
					if (r + dr < 0 || r + dr >= rows.length || !filled(r + dr, c + dc)) keep = false;
				}
			}
			if (keep) {
				if (first < 0) first = c;
				last = c;
			}
		}
		return first < 0 ? null : [first, last];
	});
	// Each set has one run per row on consecutive rows, so its outline is a single staircase.
	const staircase = (runs: ([number, number] | null)[]): string => {
		const pts: Pt[] = [];
		const used = runs.map((run, r) => ({ run, r })).filter((e): e is { run: [number, number]; r: number } => !!e.run);
		for (const { run, r } of used) {
			pts.push({ x: (run[1] + 1) * cell, y: r * cell }, { x: (run[1] + 1) * cell, y: (r + 1) * cell });
		}
		for (let i = used.length - 1; i >= 0; i--) {
			const { run, r } = used[i];
			pts.push({ x: run[0] * cell, y: (r + 1) * cell }, { x: run[0] * cell, y: r * cell });
		}
		return polygon(pts);
	};
	return art(
		'b7',
		'Pixel',
		400,
		300,
		[
			{ path: staircase(rows), fill: 'ink' },
			{ path: staircase(inner), fill: 'paper' }
		],
		{ x: 30, y: 26, width: 340, height: 188 }
	);
}

/** b8: a ring of thin wedges pointing at the centre. Ink only: the middle stays clear. */
function focusLines(): BubbleStyle {
	const rand = seededRandom(67);
	const count = 64;
	const c = 200;
	const outer = 198;
	let path = '';
	for (let i = 0; i < count; i++) {
		const angle = ((i + (rand() - 0.5) * 0.6) / count) * TAU;
		const tip = outer * (0.52 + rand() * 0.2);
		const half = 0.012 + rand() * 0.02;
		path += polygon([
			{ x: c + outer * Math.cos(angle - half), y: c + outer * Math.sin(angle - half) },
			{ x: c + outer * Math.cos(angle + half), y: c + outer * Math.sin(angle + half) },
			{ x: c + tip * Math.cos(angle), y: c + tip * Math.sin(angle) }
		]);
	}
	return art('b8', 'Focus lines', 400, 400, [{ path, fill: 'ink' }], { x: 105, y: 105, width: 190, height: 190 });
}

/** b9: a flat cloud with a regular scalloped edge. */
function scallopedCloud(): BubbleStyle {
	const cx = 200;
	const cy = 120;
	const a = 150;
	const b = 72;
	const r = 34;
	const bumps = ellipseByArc(cx, cy, a, b, 14, 0.5);
	const shape = (grow: number): string =>
		ellipse(cx, cy, a + 4 + grow, b + 4 + grow) + bumps.map((p) => circle(p.x, p.y, r + grow)).join('');
	return art(
		'b9',
		'Scalloped cloud',
		400,
		240,
		[
			{ path: shape(OUTLINE), fill: 'ink' },
			{ path: shape(0), fill: 'paper' }
		],
		{ x: 40, y: 38, width: 320, height: 164 }
	);
}

/** b10: a puffy cloud with a small tail, sitting on an offset ink shadow. */
function shadowCloud(): BubbleStyle {
	const rand = seededRandom(23);
	const cx = 190;
	const cy = 125;
	const a = 118;
	const b = 58;
	const puffs = ellipseByArc(cx, cy, a, b, 9, rand()).map((p) => ({ ...p, r: 44 + rand() * 10 }));
	const tail: Pt[] = [
		{ x: 150, y: 212 },
		{ x: 200, y: 220 },
		{ x: 140, y: 262 }
	];
	const shape = (dx: number, dy: number, grow: number): string =>
		ellipse(cx + dx, cy + dy, a + 6 + grow, b + 6 + grow) +
		puffs.map((p) => circle(p.x + dx, p.y + dy, p.r + grow)).join('') +
		polygon(offsetPolygon(tail, -grow).map((p) => ({ x: p.x + dx, y: p.y + dy })));
	return art(
		'b10',
		'Shadow cloud',
		400,
		300,
		[
			{ path: shape(12, 12, OUTLINE) + shape(0, 0, OUTLINE), fill: 'ink' },
			{ path: shape(0, 0, 0), fill: 'paper' }
		],
		{ x: 50, y: 47, width: 280, height: 156 }
	);
}

/** b11: a box whose corners are scooped out, like a ticket or a scroll label. */
function scrollBox(): BubbleStyle {
	const w = 400;
	const h = 260;
	const scoop = (inset: number, radius: number): string => {
		// Where the inset edges meet a circle of `radius` about each box corner.
		const d = Math.sqrt(Math.max(0, radius * radius - inset * inset));
		const arc = `A${n1(radius)} ${n1(radius)} 0 0 0 `;
		return (
			`M${n1(d)} ${n1(inset)}L${n1(w - d)} ${n1(inset)}${arc}${n1(w - inset)} ${n1(d)}` +
			`L${n1(w - inset)} ${n1(h - d)}${arc}${n1(w - d)} ${n1(h - inset)}` +
			`L${n1(d)} ${n1(h - inset)}${arc}${n1(inset)} ${n1(h - d)}` +
			`L${n1(inset)} ${n1(d)}${arc}${n1(d)} ${n1(inset)}Z`
		);
	};
	return art(
		'b11',
		'Scroll box',
		w,
		h,
		[
			{ path: scoop(0, 36), fill: 'ink' },
			{ path: scoop(OUTLINE, 36 + OUTLINE), fill: 'paper' }
		],
		{ x: 20, y: 16, width: 360, height: 228 }
	);
}

/** b12: a tall box with saw-tooth edges. */
function jaggedBox(): BubbleStyle {
	const rand = seededRandom(83);
	const w = 260;
	const h = 400;
	const m = 2;
	const corners: Pt[] = [
		{ x: m, y: m },
		{ x: w - m, y: m },
		{ x: w - m, y: h - m },
		{ x: m, y: h - m }
	];
	const teeth = [6, 9, 6, 9];
	const pts: Pt[] = [];
	for (let side = 0; side < 4; side++) {
		const from = corners[side];
		const to = corners[(side + 1) % 4];
		const n = teeth[side];
		const ux = (to.x - from.x) / n;
		const uy = (to.y - from.y) / n;
		const len = Math.hypot(ux, uy);
		// Inward normal of a clockwise outline.
		const nx = -uy / len;
		const ny = ux / len;
		for (let i = 0; i < n; i++) {
			const slide = i === 0 ? 0 : (rand() - 0.5) * 0.3;
			pts.push({ x: from.x + ux * (i + slide), y: from.y + uy * (i + slide) });
			// The valleys next to a corner are shallow and pushed away from it, so the corner
			// tooth is a proper spike and not a sliver.
			const nearCorner = i === 0 || i === n - 1;
			const depth = nearCorner ? 8 + rand() * 2 : 14 + rand() * 10;
			const mid = i === 0 ? 0.62 : i === n - 1 ? i + 0.38 : i + 0.5 + (rand() - 0.5) * 0.2;
			pts.push({ x: from.x + ux * mid + nx * depth, y: from.y + uy * mid + ny * depth });
		}
	}
	return art('b12', 'Jagged box', w, h, outlined(pts), { x: 36, y: 36, width: 188, height: 328 });
}

/** Builds the full style list. Deterministic: two calls give identical path strings. */
export function buildBubbleStyles(): BubbleStyle[] {
	return [
		{
			id: DEFAULT_BUBBLE_STYLE,
			name: 'Speech bubble',
			width: 400,
			height: 300,
			procedural: true,
			hasTail: true,
			paths: []
		},
		thoughtCloud(),
		shoutOval(),
		roundBurst(),
		tallBurst(),
		invertedPill(),
		starburst(),
		pixelBubble(),
		focusLines(),
		scallopedCloud(),
		shadowCloud(),
		scrollBox(),
		jaggedBox()
	];
}

export const BUBBLE_STYLES: BubbleStyle[] = buildBubbleStyles();

const BY_ID = new Map(BUBBLE_STYLES.map((s) => [s.id, s]));

/** Unknown or empty ids fall back to the procedural ellipse. */
export function getBubbleStyle(id: string | null | undefined): BubbleStyle {
	return (id && BY_ID.get(id)) || BUBBLE_STYLES[0];
}
