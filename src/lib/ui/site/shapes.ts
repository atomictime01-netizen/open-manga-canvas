/**
 * Geometry for the decorative drawings on the site: page layout thumbnails, speech bubbles,
 * bursts and speed lines. Everything is computed, rounded to one decimal so the server and the
 * browser render identical markup.
 */

const r1 = (n: number): number => Math.round(n * 10) / 10;
const pt = (x: number, y: number): string => `${r1(x)},${r1(y)}`;

/* ---------- page layouts ---------- */

export interface PageLayout {
	id: number;
	name: string;
	/** One polygon (SVG points string) per panel, on a 170 x 240 page. */
	panels: string[];
}

export const PAGE_W = 170;
export const PAGE_H = 240;
const M = 11; // page margin
const G = 5; // gutter (wider than the real page's, so it reads at thumbnail size)
const X0 = M;
const Y0 = M;
const W = PAGE_W - 2 * M;
const H = PAGE_H - 2 * M;

const rect = (x: number, y: number, w: number, h: number): string =>
	[pt(x, y), pt(x + w, y), pt(x + w, y + h), pt(x, y + h)].join(' ');
const poly = (...points: [number, number][]): string => points.map(([x, y]) => pt(x, y)).join(' ');

/** Rows of equal height; each row is a list of column weights. */
function rows(spec: number[][], heights?: number[]): string[] {
	const weights = heights ?? spec.map(() => 1);
	const total = weights.reduce((a, b) => a + b, 0);
	const usable = H - G * (spec.length - 1);
	const out: string[] = [];
	let y = Y0;
	spec.forEach((columns, i) => {
		const h = (usable * weights[i]) / total;
		const sum = columns.reduce((a, b) => a + b, 0);
		const usableW = W - G * (columns.length - 1);
		let x = X0;
		for (const weight of columns) {
			const w = (usableW * weight) / sum;
			out.push(rect(x, y, w, h));
			x += w + G;
		}
		y += h + G;
	});
	return out;
}

const R = X0 + W; // right edge
const B = Y0 + H; // bottom edge
const MID = X0 + W / 2;
/** Height of the slanted cut in layout 9 at a given x. */
const slant = (x: number): number => 122 - (26 * (x - X0)) / W;

export const PAGE_LAYOUTS: PageLayout[] = [
	{ id: 0, name: 'Full page', panels: rows([[1]]) },
	{ id: 1, name: 'Three strips', panels: rows([[1], [1], [1]]) },
	{ id: 2, name: 'Two by two', panels: rows([[1, 1], [1, 1]]) },
	{ id: 3, name: 'Pair, then two strips', panels: rows([[1, 1], [1], [1]]) },
	{ id: 4, name: 'Two strips, then a pair', panels: rows([[1], [1], [1, 1]]) },
	{ id: 5, name: 'Staggered six', panels: rows([[3, 2], [2, 3], [5, 4]]) },
	{ id: 6, name: 'Short over tall', panels: rows([[1], [1]], [2, 5]) },
	{
		id: 7,
		name: 'Diagonal split',
		panels: [poly([X0, Y0], [96, Y0], [70, B], [X0, B]), poly([96 + G, Y0], [R, Y0], [R, B], [70 + G, B])]
	},
	{
		id: 8,
		name: 'Slanted opener',
		panels: [
			poly([X0, Y0], [R, Y0], [R, slant(R)], [X0, slant(X0)]),
			poly([X0, slant(X0) + G], [MID - G / 2, slant(MID - G / 2) + G], [MID - G / 2, B], [X0, B]),
			poly([MID + G / 2, slant(MID + G / 2) + G], [R, slant(R) + G], [R, B], [MID + G / 2, B])
		]
	},
	{ id: 9, name: 'Four strips', panels: rows([[1], [1], [1], [1]]) },
	{ id: 10, name: 'Two by three', panels: rows([[1, 1], [1, 1], [1, 1]]) },
	{ id: 11, name: 'Pair, strip, pair', panels: rows([[1, 1], [1], [1, 1]]) }
];

/* ---------- bubbles and bursts ---------- */

export interface BubbleSpec {
	cx: number;
	cy: number;
	rx: number;
	ry: number;
	/** Direction of the tail in radians (0 = right, PI / 2 = down). Omit for no tail. */
	tailAngle?: number;
	/** Half-width of the tail base, in radians. */
	tailGap?: number;
	tailLength?: number;
	wobbleAmplitude?: number;
	/** Whole number of ripples, so the outline closes. */
	wobbleFrequency?: number;
}

/** Where the tail of a bubble ends. */
export function bubbleTip(spec: BubbleSpec): { x: number; y: number } {
	const angle = spec.tailAngle ?? 0;
	const nx = Math.cos(angle) / spec.rx;
	const ny = Math.sin(angle) / spec.ry;
	const length = Math.hypot(nx, ny) || 1;
	const reach = spec.tailLength ?? 30;
	return {
		x: r1(spec.cx + spec.rx * Math.cos(angle) + (reach * nx) / length),
		y: r1(spec.cy + spec.ry * Math.sin(angle) + (reach * ny) / length)
	};
}

/**
 * An ellipse with an optional tail and an optional ripple, as one closed path:
 * body and tail share a single outline, so there is no seam where they meet.
 */
export function bubblePath(spec: BubbleSpec): string {
	const { cx, cy, rx, ry } = spec;
	const amplitude = spec.wobbleAmplitude ?? 0;
	const frequency = Math.round(spec.wobbleFrequency ?? 0);
	const at = (angle: number): [number, number] => {
		const d = amplitude * Math.sin(frequency * angle);
		return [cx + (rx + d) * Math.cos(angle), cy + (ry + d) * Math.sin(angle)];
	};
	const segments = Math.max(72, frequency * 10);

	if (spec.tailAngle === undefined) {
		const points: string[] = [];
		for (let i = 0; i < segments; i++) points.push(pt(...at((i / segments) * Math.PI * 2)));
		return `M${points.join(' L')} Z`;
	}

	const gap = spec.tailGap ?? 0.2;
	const right = spec.tailAngle + gap;
	// Outward direction at the middle of the gap.
	const nx = Math.cos(spec.tailAngle) / rx;
	const ny = Math.sin(spec.tailAngle) / ry;
	const length = Math.hypot(nx, ny) || 1;
	const [mx, my] = at(spec.tailAngle);
	const reach = spec.tailLength ?? 30;
	const tip: [number, number] = [mx + (reach * nx) / length, my + (reach * ny) / length];

	// Start right of the gap, walk the long way round to its left side, then out to the tip.
	const points: string[] = [];
	const sweep = Math.PI * 2 - 2 * gap;
	for (let i = 0; i <= segments; i++) points.push(pt(...at(right + (sweep * i) / segments)));
	return `M${points.join(' L')} L${pt(...tip)} Z`;
}

/** A spiky burst: alternating outer and inner points around an ellipse. */
export function burstPoints(cx: number, cy: number, rx: number, ry: number, spikes: number, inner = 0.66): string {
	const points: string[] = [];
	for (let i = 0; i < spikes * 2; i++) {
		const angle = (i / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
		// A small fixed variation keeps the spikes from looking machine-made.
		const vary = i % 2 === 0 ? 1 + 0.12 * Math.sin(i * 2.3) : inner + 0.05 * Math.cos(i * 1.7);
		points.push(pt(cx + rx * vary * Math.cos(angle), cy + ry * vary * Math.sin(angle)));
	}
	return points.join(' ');
}

/** A thought cloud: round bumps bulging outward from an ellipse. */
export function cloudPath(cx: number, cy: number, rx: number, ry: number, bumps: number): string {
	const at = (i: number): [number, number] => {
		const angle = (i / bumps) * Math.PI * 2;
		return [cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)];
	};
	const [sx, sy] = at(0);
	let d = `M${pt(sx, sy)}`;
	for (let i = 1; i <= bumps; i++) {
		const [ax, ay] = at(i - 1);
		const [bx, by] = at(i);
		const radius = r1(Math.hypot(bx - ax, by - ay) * 0.58);
		d += ` A${radius},${radius} 0 0 1 ${pt(bx, by)}`;
	}
	return `${d} Z`;
}

/** Thin wedges pointing at a focal point, for speed and focus lines. */
export function speedLines(
	cx: number,
	cy: number,
	innerRadius: number,
	outerRadius: number,
	count: number,
	halfWidthDeg = 1.6
): string[] {
	const lines: string[] = [];
	for (let i = 0; i < count; i++) {
		const angle = (i / count) * Math.PI * 2 + 0.11 * Math.sin(i * 3.1);
		const inner = innerRadius * (1 + 0.35 * Math.sin(i * 5.7));
		const half = ((halfWidthDeg * Math.PI) / 180) * (0.6 + 0.7 * Math.abs(Math.sin(i * 1.9)));
		lines.push(
			[
				pt(cx + inner * Math.cos(angle), cy + inner * Math.sin(angle)),
				pt(cx + outerRadius * Math.cos(angle - half), cy + outerRadius * Math.sin(angle - half)),
				pt(cx + outerRadius * Math.cos(angle + half), cy + outerRadius * Math.sin(angle + half))
			].join(' ')
		);
	}
	return lines;
}
