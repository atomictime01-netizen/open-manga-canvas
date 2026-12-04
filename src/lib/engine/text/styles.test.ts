import { describe, expect, it } from 'vitest';
import { BUBBLE_STYLES, THOUGHT_BUBBLE_STYLE, buildBubbleStyles, getBubbleStyle } from './styles';

/** Splits a path string into commands and returns every on-curve point with its sub-path index. */
function parse(path: string): { points: { x: number; y: number }[]; subpaths: { x: number; y: number }[][] } {
	const points: { x: number; y: number }[] = [];
	const subpaths: { x: number; y: number }[][] = [];
	const re = /([MLAZ])([^MLAZ]*)/g;
	let m: RegExpExecArray | null;
	let consumed = 0;
	while ((m = re.exec(path))) {
		consumed += m[0].length;
		const nums = m[2].trim() ? m[2].trim().split(/[\s,]+/).map(Number) : [];
		expect(nums.every((n) => Number.isFinite(n))).toBe(true);
		if (m[1] === 'M') {
			expect(nums.length).toBe(2);
			subpaths.push([]);
		} else if (m[1] === 'L') {
			expect(nums.length).toBe(2);
		} else if (m[1] === 'A') {
			expect(nums.length).toBe(7);
			expect(nums[0]).toBeGreaterThan(0);
			expect(nums[1]).toBeGreaterThan(0);
		} else {
			expect(nums.length).toBe(0);
			continue;
		}
		const p = { x: nums[nums.length - 2], y: nums[nums.length - 1] };
		points.push(p);
		subpaths[subpaths.length - 1].push(p);
	}
	// Nothing in the string was skipped.
	expect(consumed).toBe(path.length);
	return { points, subpaths };
}

const signedArea = (pts: { x: number; y: number }[]): number =>
	pts.reduce((a, p, i) => {
		const q = pts[(i + 1) % pts.length];
		return a + p.x * q.y - q.x * p.y;
	}, 0) / 2;

describe('bubble styles', () => {
	it('lists the procedural ellipse first, then twelve art styles', () => {
		expect(BUBBLE_STYLES.map((s) => s.id)).toEqual(['b0', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9', 'b10', 'b11', 'b12']);
		const b0 = BUBBLE_STYLES[0];
		expect(b0.procedural).toBe(true);
		expect(b0.hasTail).toBe(true);
		expect(b0.paths).toEqual([]);
		for (const s of BUBBLE_STYLES.slice(1)) {
			expect(s.procedural).toBe(false);
			expect(s.hasTail).toBe(false);
			expect(s.paths.length).toBeGreaterThan(0);
			expect(s.name.length).toBeGreaterThan(0);
		}
		expect(new Set(BUBBLE_STYLES.map((s) => s.name)).size).toBe(13);
	});

	it('falls back to the ellipse for unknown ids', () => {
		expect(getBubbleStyle('b3').id).toBe('b3');
		expect(getBubbleStyle('nope').id).toBe('b0');
		expect(getBubbleStyle('').id).toBe('b0');
		expect(getBubbleStyle(undefined).id).toBe('b0');
		expect(getBubbleStyle(THOUGHT_BUBBLE_STYLE).name).toBe('Thought cloud');
	});

	it('is deterministic', () => {
		expect(buildBubbleStyles()).toEqual(BUBBLE_STYLES);
	});

	it('draws every art path as closed sub-paths inside the nominal box', () => {
		for (const s of BUBBLE_STYLES.slice(1)) {
			for (const p of s.paths) {
				expect(['ink', 'paper']).toContain(p.fill);
				expect(p.path.startsWith('M')).toBe(true);
				expect(p.path.endsWith('Z')).toBe(true);
				expect(p.path.split('M').length - 1).toBe(p.path.split('Z').length - 1);
				const { points } = parse(p.path);
				expect(points.length).toBeGreaterThanOrEqual(2);
				for (const pt of points) {
					expect(pt.x, `${s.id} x`).toBeGreaterThanOrEqual(-0.5);
					expect(pt.x, `${s.id} x`).toBeLessThanOrEqual(s.width + 0.5);
					expect(pt.y, `${s.id} y`).toBeGreaterThanOrEqual(-0.5);
					expect(pt.y, `${s.id} y`).toBeLessThanOrEqual(s.height + 0.5);
				}
			}
		}
	});

	it('winds every polygon sub-path clockwise, so overlapping pieces fill as a union', () => {
		for (const s of BUBBLE_STYLES.slice(1)) {
			for (const p of s.paths) {
				if (p.path.includes('A')) continue;
				for (const sub of parse(p.path).subpaths) {
					if (sub.length >= 3) expect(signedArea(sub), s.id).toBeGreaterThan(0);
				}
			}
		}
	});

	it('paints ink under paper, and keeps the paper inside the ink for outlined shapes', () => {
		for (const id of ['b2', 'b3', 'b4', 'b6', 'b12']) {
			const s = getBubbleStyle(id);
			expect(s.paths.map((p) => p.fill)).toEqual(['ink', 'paper']);
			const ink = Math.abs(signedArea(parse(s.paths[0].path).subpaths[0]));
			const paper = Math.abs(signedArea(parse(s.paths[1].path).subpaths[0]));
			expect(paper).toBeLessThan(ink);
			expect(paper).toBeGreaterThan(ink * 0.6);
		}
	});

	it('gives every art style a text area inside its box', () => {
		for (const s of BUBBLE_STYLES.slice(1)) {
			const b = s.textBox!;
			expect(b).toBeTruthy();
			expect(b.x).toBeGreaterThanOrEqual(0);
			expect(b.y).toBeGreaterThanOrEqual(0);
			expect(b.x + b.width).toBeLessThanOrEqual(s.width);
			expect(b.y + b.height).toBeLessThanOrEqual(s.height);
			expect(b.width).toBeGreaterThan(s.width * 0.3);
			expect(b.height).toBeGreaterThan(s.height * 0.3);
		}
	});

	it('leaves focus lines without paper', () => {
		expect(getBubbleStyle('b8').paths.every((p) => p.fill === 'ink')).toBe(true);
	});
});
