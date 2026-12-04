import type { Rect, Vec } from './types';

export const vec = (x = 0, y = 0): Vec => ({ x, y });
export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Vec, b: Vec): number => a.x * b.x + a.y * b.y;
export const len = (a: Vec): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y);
export const mid = (a: Vec, b: Vec): Vec => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const unit = (a: Vec): Vec => {
	const l = len(a);
	return l === 0 ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
};
export const rotate = (p: Vec, angle: number, about: Vec = { x: 0, y: 0 }): Vec => {
	const c = Math.cos(angle);
	const s = Math.sin(angle);
	const dx = p.x - about.x;
	const dy = p.y - about.y;
	return { x: about.x + dx * c - dy * s, y: about.y + dx * s + dy * c };
};

/**
 * 2D affine matrix in canvas order: [a, b, c, d, e, f]
 *   x' = a*x + c*y + e
 *   y' = b*x + d*y + f
 */
export type Mat = [number, number, number, number, number, number];

export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

/** Returns m1 · m2 (apply m2 first, then m1). */
export function matMul(m1: Mat, m2: Mat): Mat {
	return [
		m1[0] * m2[0] + m1[2] * m2[1],
		m1[1] * m2[0] + m1[3] * m2[1],
		m1[0] * m2[2] + m1[2] * m2[3],
		m1[1] * m2[2] + m1[3] * m2[3],
		m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
		m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
	];
}

export const matTranslate = (x: number, y: number): Mat => [1, 0, 0, 1, x, y];
export const matScale = (sx: number, sy: number = sx): Mat => [sx, 0, 0, sy, 0, 0];
export const matRotate = (angle: number): Mat => {
	const c = Math.cos(angle);
	const s = Math.sin(angle);
	return [c, s, -s, c, 0, 0];
};
export const matRotateAbout = (angle: number, cx: number, cy: number): Mat =>
	angle === 0
		? [1, 0, 0, 1, 0, 0]
		: matMul(matTranslate(cx, cy), matMul(matRotate(angle), matTranslate(-cx, -cy)));

export function matInvert(m: Mat): Mat {
	const det = m[0] * m[3] - m[1] * m[2];
	if (det === 0) return [1, 0, 0, 1, 0, 0];
	const a = m[3] / det;
	const b = -m[1] / det;
	const c = -m[2] / det;
	const d = m[0] / det;
	return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

export const matApply = (m: Mat, p: Vec): Vec => ({
	x: m[0] * p.x + m[2] * p.y + m[4],
	y: m[1] * p.x + m[3] * p.y + m[5]
});

/** Applies only the linear part (for deltas). */
export const matApplyDelta = (m: Mat, d: Vec): Vec => ({
	x: m[0] * d.x + m[2] * d.y,
	y: m[1] * d.x + m[3] * d.y
});

/** Average scale factor of the linear part. */
export const matScaleOf = (m: Mat): number => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

export function pointInPolygon(p: Vec, poly: Vec[]): boolean {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const a = poly[i];
		const b = poly[j];
		if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
			inside = !inside;
		}
	}
	return inside;
}

export function distToSegment(p: Vec, a: Vec, b: Vec): number {
	const ab = sub(b, a);
	const l2 = dot(ab, ab);
	if (l2 === 0) return dist(p, a);
	const t = clamp(dot(sub(p, a), ab) / l2, 0, 1);
	return dist(p, add(a, mul(ab, t)));
}

/** Point in polygon, or within `tolerance` of its outline. */
export function pointNearPolygon(p: Vec, poly: Vec[], tolerance: number): boolean {
	if (pointInPolygon(p, poly)) return true;
	if (tolerance <= 0) return false;
	for (let i = 0; i < poly.length; i++) {
		if (distToSegment(p, poly[i], poly[(i + 1) % poly.length]) <= tolerance) return true;
	}
	return false;
}

export function bounds(points: Vec[]): { min: Vec; max: Vec } {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const p of points) {
		if (p.x < minX) minX = p.x;
		if (p.y < minY) minY = p.y;
		if (p.x > maxX) maxX = p.x;
		if (p.y > maxY) maxY = p.y;
	}
	return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } };
}

export const rectContains = (r: Rect, p: Vec, grow = 0): boolean =>
	p.x >= r.x - grow && p.x <= r.x + r.width + grow && p.y >= r.y - grow && p.y <= r.y + r.height + grow;

export const rectsOverlap = (a: Rect, b: Rect): boolean =>
	a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

export const normalizeRect = (a: Vec, b: Vec): Rect => ({
	x: Math.min(a.x, b.x),
	y: Math.min(a.y, b.y),
	width: Math.abs(a.x - b.x),
	height: Math.abs(a.y - b.y)
});

export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3);

export const normalizeAngle = (a: number): number => {
	const t = a % (Math.PI * 2);
	return t < 0 ? t + Math.PI * 2 : t;
};

/** Deterministic pseudo-random generator (mulberry32) for repeatable procedural art. */
export function seededRandom(seed: number): () => number {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
