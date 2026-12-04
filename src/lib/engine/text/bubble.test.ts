import { describe, expect, it } from 'vitest';
import { DEFAULT_TEXT_DATA, TAIL_LENGTH_MAX } from '../constants';
import type { Size, TextLayerData } from '../types';
import { bubbleOutline, ellipseNormal, ellipsePoint, hasBubbleTail, nearestEllipseAngle, tailFromPointer, tailGeometry } from './bubble';

const data = (patch: Partial<TextLayerData> = {}): TextLayerData => ({
	...DEFAULT_TEXT_DATA,
	backgroundType: 'SPEECH_BUBBLE',
	...patch
});

const size: Size = { width: 400, height: 220 };
const TAU = Math.PI * 2;
const angleDiff = (a: number, b: number): number => {
	const d = Math.abs(a - b) % TAU;
	return Math.min(d, TAU - d);
};

describe('ellipse', () => {
	it('fills the layer box exactly when there is no wobble', () => {
		const d = data();
		expect(ellipsePoint(size, d, 0)).toEqual({ x: 400, y: 110 });
		const bottom = ellipsePoint(size, d, Math.PI / 2);
		expect(bottom.x).toBeCloseTo(200, 9);
		expect(bottom.y).toBeCloseTo(220, 9);
		const left = ellipsePoint(size, d, Math.PI);
		expect(left.x).toBeCloseTo(0, 9);
	});

	it('displaces the outline along (cos, sin) by amplitude x sin(frequency x theta + phase)', () => {
		const d = data({ wobbleAmplitude: 10, wobbleFrequency: 4, wobblePhase: 0.5 });
		const theta = 1.1;
		const p = ellipsePoint(size, d, theta);
		const w = 10 * Math.sin(4 * theta + 0.5);
		expect(p.x).toBeCloseTo(200 + 200 * Math.cos(theta) + w * Math.cos(theta), 9);
		expect(p.y).toBeCloseTo(110 + 110 * Math.sin(theta) + w * Math.sin(theta), 9);
	});

	it('gives a unit outward normal, and zero for a flat box', () => {
		for (const t of [0, 0.7, 2, 4.4]) {
			const n = ellipseNormal(size, t);
			expect(Math.hypot(n.x, n.y)).toBeCloseTo(1, 9);
			// Outward: it points away from the centre.
			const p = ellipsePoint(size, data(), t);
			expect((p.x - 200) * n.x + (p.y - 110) * n.y).toBeGreaterThan(0);
		}
		expect(ellipseNormal({ width: 0, height: 100 }, 1)).toEqual({ x: 0, y: 0 });
	});

	it('finds the nearest outline angle', () => {
		for (const t of [0.2, 1.3, 3, 5.5]) {
			const p = ellipsePoint(size, data(), t);
			const n = ellipseNormal(size, t);
			const outside = { x: p.x + 40 * n.x, y: p.y + 40 * n.y };
			expect(angleDiff(nearestEllipseAngle(size, outside), t)).toBeLessThan(1e-4);
		}
	});
});

describe('tail geometry', () => {
	it('puts the gap points on the outline at angle -/+ gap', () => {
		const d = data({ tailAngle: 1.2, tailGap: 0.3, tailLength: 80 });
		const g = tailGeometry(size, d);
		expect(g.gapL).toEqual(ellipsePoint(size, d, 0.9));
		expect(g.gapR).toEqual(ellipsePoint(size, d, 1.5));
	});

	it('puts the tip along the normal at the left gap point, tailLength away', () => {
		for (const d of [data(), data({ tailAngle: 3.9, tailGap: 0.12, tailLength: 240 }), data({ tailAngle: 0.1, tailGap: 0.6, tailLength: 33 })]) {
			const g = tailGeometry(size, d);
			const n = ellipseNormal(size, d.tailAngle - d.tailGap);
			const v = { x: g.tip.x - g.gapL.x, y: g.tip.y - g.gapL.y };
			expect(Math.hypot(v.x, v.y)).toBeCloseTo(d.tailLength, 8);
			// Parallel to the normal, pointing the same way.
			expect(v.x * n.y - v.y * n.x).toBeCloseTo(0, 8);
			expect(v.x * n.x + v.y * n.y).toBeCloseTo(d.tailLength, 8);
		}
	});

	it('keeps the tail root on the wobbled outline but uses the plain normal', () => {
		const d = data({ wobbleAmplitude: 12, wobbleFrequency: 6, wobblePhase: 1, tailAngle: 2, tailGap: 0.2, tailLength: 60 });
		const g = tailGeometry(size, d);
		expect(g.gapL).toEqual(ellipsePoint(size, d, 1.8));
		const n = ellipseNormal(size, 1.8);
		expect(g.tip.x).toBeCloseTo(g.gapL.x + 60 * n.x, 9);
		expect(g.tip.y).toBeCloseTo(g.gapL.y + 60 * n.y, 9);
	});
});

describe('tailFromPointer', () => {
	it('inverts tailGeometry for a plain ellipse', () => {
		const cases: Partial<TextLayerData>[] = [
			{},
			{ tailAngle: 0.4, tailGap: 0.1, tailLength: 150 },
			{ tailAngle: 2.6, tailGap: 0.35, tailLength: 60 },
			{ tailAngle: 4.7, tailGap: 0.2, tailLength: 300 },
			{ tailAngle: 6.1, tailGap: 0.5, tailLength: 12 }
		];
		for (const patch of cases) {
			const d = data(patch);
			const { tip } = tailGeometry(size, d);
			const back = tailFromPointer(size, d, tip);
			expect(angleDiff(back.tailAngle, d.tailAngle)).toBeLessThan(1e-3);
			expect(back.tailLength).toBe(d.tailLength);
		}
	});

	it('returns an angle in [0, 2 pi) and clamps the length to 0..500', () => {
		const d = data();
		const far = tailFromPointer(size, d, { x: 200, y: 5000 });
		expect(far.tailLength).toBe(TAIL_LENGTH_MAX);
		expect(far.tailAngle).toBeGreaterThanOrEqual(0);
		expect(far.tailAngle).toBeLessThan(TAU);
		// Straight below the centre: the foot is the bottom of the ellipse, so angle = pi/2 + gap.
		expect(angleDiff(far.tailAngle, Math.PI / 2 + d.tailGap)).toBeLessThan(1e-3);
		// A pointer inside the bubble cannot give a negative length.
		expect(tailFromPointer(size, d, { x: 200, y: 110 }).tailLength).toBe(0);
	});
});

describe('bubbleOutline', () => {
	it('walks from the right gap point the long way round to the left gap point, then the tip', () => {
		const d = data({ tailAngle: 1, tailGap: 0.2, tailLength: 90 });
		const pts = bubbleOutline(size, d);
		const g = tailGeometry(size, d);
		expect(pts[0].x).toBeCloseTo(g.gapR.x, 9);
		expect(pts[0].y).toBeCloseTo(g.gapR.y, 9);
		expect(pts[pts.length - 2].x).toBeCloseTo(g.gapL.x, 9);
		expect(pts[pts.length - 2].y).toBeCloseTo(g.gapL.y, 9);
		expect(pts[pts.length - 1]).toEqual(g.tip);
		// The long way round passes the point opposite the tail.
		const opposite = ellipsePoint(size, d, 1 + Math.PI);
		const nearest = Math.min(...pts.map((p) => Math.hypot(p.x - opposite.x, p.y - opposite.y)));
		expect(nearest).toBeLessThan(10);
	});

	it('uses at least 8 samples per wobble ripple', () => {
		const d = data({ wobbleAmplitude: 20, wobbleFrequency: 50, hasTail: false });
		expect(bubbleOutline(size, d).length).toBeGreaterThanOrEqual(50 * 8);
		const withTail = data({ wobbleAmplitude: 20, wobbleFrequency: 50 });
		const span = (Math.PI * 2 - 2 * withTail.tailGap) / (Math.PI * 2);
		expect(bubbleOutline(size, withTail).length).toBeGreaterThanOrEqual(50 * 8 * span);
	});

	it('is a plain closed ellipse without a tail', () => {
		for (const d of [data({ hasTail: false }), data({ tailLength: 0 })]) {
			const pts = bubbleOutline(size, d);
			for (const p of pts) {
				const k = ((p.x - 200) / 200) ** 2 + ((p.y - 110) / 110) ** 2;
				expect(k).toBeCloseTo(1, 9);
			}
		}
	});
});

describe('hasBubbleTail', () => {
	it('is true only for the procedural bubble with its tail on', () => {
		expect(hasBubbleTail(data())).toBe(true);
		expect(hasBubbleTail(data({ bubbleStyle: '' }))).toBe(true);
		expect(hasBubbleTail(data({ hasTail: false }))).toBe(false);
		expect(hasBubbleTail(data({ bubbleStyle: 'b1' }))).toBe(false);
		expect(hasBubbleTail(data({ backgroundType: 'RECTANGLE' }))).toBe(false);
		expect(hasBubbleTail(data({ backgroundType: 'NONE' }))).toBe(false);
	});
});
