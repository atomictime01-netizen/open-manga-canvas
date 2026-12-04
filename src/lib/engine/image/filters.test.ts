import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTERS } from '../constants';
import type { FilterParams } from '../types';
import { FILTER_KEYS, filterPixels, hasActiveFilters } from './filters';

const with_ = (patch: Partial<FilterParams>): FilterParams => ({ ...DEFAULT_FILTERS, ...patch });

/** One row of pixels, each [r, g, b, a]. */
function pixels(...px: [number, number, number, number][]): Uint8ClampedArray {
	return new Uint8ClampedArray(px.flat());
}

function run(px: [number, number, number, number][], f: FilterParams, width = px.length, height = 1): number[] {
	const data = pixels(...px);
	filterPixels(data, width, height, f);
	return [...data];
}

describe('hasActiveFilters', () => {
	it('is false for the defaults, for nothing, and for non-numbers', () => {
		expect(hasActiveFilters(DEFAULT_FILTERS)).toBe(false);
		expect(hasActiveFilters(null)).toBe(false);
		expect(hasActiveFilters(undefined)).toBe(false);
		expect(hasActiveFilters(with_({ exposure: Number.NaN }))).toBe(false);
		expect(hasActiveFilters({} as FilterParams)).toBe(false);
	});

	it('is true as soon as any one value is non-zero', () => {
		for (const key of FILTER_KEYS) {
			expect(hasActiveFilters(with_({ [key]: 0.1 }))).toBe(true);
			expect(hasActiveFilters(with_({ [key]: -0.1 }))).toBe(true);
		}
	});

	it('covers every field of FilterParams', () => {
		expect([...FILTER_KEYS].sort()).toEqual(Object.keys(DEFAULT_FILTERS).sort());
	});
});

describe('filterPixels', () => {
	const sample: [number, number, number, number][] = [
		[0, 0, 0, 255],
		[40, 90, 200, 128],
		[128, 128, 128, 255],
		[255, 255, 255, 0]
	];

	it('leaves pixels alone when every value is zero', () => {
		expect(run(sample, DEFAULT_FILTERS)).toEqual(sample.flat());
	});

	it('never touches alpha', () => {
		const out = run(sample, with_({ exposure: 1, contrast: 0.5, grain: 0.5, vignette: 1 }));
		expect([out[3], out[7], out[11], out[15]]).toEqual([255, 128, 255, 0]);
	});

	it('exposure multiplies by 2^exposure', () => {
		expect(run([[50, 60, 70, 255]], with_({ exposure: 1 })).slice(0, 3)).toEqual([100, 120, 140]);
		expect(run([[100, 120, 140, 255]], with_({ exposure: -1 })).slice(0, 3)).toEqual([50, 60, 70]);
		expect(run([[200, 200, 200, 255]], with_({ exposure: 1 })).slice(0, 3)).toEqual([255, 255, 255]);
	});

	it('saturation -1 gives the luma grey', () => {
		const [r, g, b] = run([[255, 0, 0, 255]], with_({ saturation: -1 }));
		expect(r).toBe(Math.round(0.299 * 255));
		expect(g).toBe(r);
		expect(b).toBe(r);
	});

	it('contrast pushes values away from mid grey and keeps mid grey', () => {
		const out = run(
			[
				[64, 64, 64, 255],
				[192, 192, 192, 255]
			],
			with_({ contrast: 1 })
		);
		expect(out[0]).toBe(0);
		expect(out[4]).toBeGreaterThan(250);
		const mid = run([[128, 128, 128, 255]], with_({ contrast: 1 }));
		expect(Math.abs(mid[0] - 128)).toBeLessThanOrEqual(1);
	});

	it('highlights only move bright pixels', () => {
		const dark = run([[60, 60, 60, 255]], with_({ highlights: 1 }));
		expect(dark[0]).toBe(60);
		const bright = run([[230, 230, 230, 255]], with_({ highlights: 1 }));
		expect(bright[0]).toBeGreaterThan(230);
	});

	it('positive shadows darken dark pixels, negative shadows lift them, bright pixels stay', () => {
		expect(run([[40, 40, 40, 255]], with_({ shadows: 1 }))[0]).toBeLessThan(40);
		expect(run([[40, 40, 40, 255]], with_({ shadows: -1 }))[0]).toBeGreaterThan(40);
		expect(run([[200, 200, 200, 255]], with_({ shadows: 1 }))[0]).toBe(200);
	});

	it('whites and blacks bend the curve but keep pure black and white', () => {
		const ends: [number, number, number, number][] = [
			[0, 0, 0, 255],
			[255, 255, 255, 255]
		];
		expect(run(ends, with_({ whites: 1 }))).toEqual(ends.flat());
		expect(run(ends, with_({ blacks: 1 }))).toEqual(ends.flat());
		// whites > 0: c^(1/2) brightens mid tones; blacks > 0: 1-(1-c)^2 also brightens them
		expect(run([[64, 64, 64, 255]], with_({ whites: 1 }))[0]).toBe(Math.round(Math.sqrt(64 / 255) * 255));
		expect(run([[64, 64, 64, 255]], with_({ blacks: 1 }))[0]).toBe(Math.round((1 - (1 - 64 / 255) ** 2) * 255));
		expect(run([[64, 64, 64, 255]], with_({ whites: -1 }))[0]).toBeLessThan(64);
	});

	it('vignette darkens corners and leaves the centre', () => {
		const size = 9;
		const data = new Uint8ClampedArray(size * size * 4).fill(200);
		filterPixels(data, size, size, with_({ vignette: 1 }));
		const at = (x: number, y: number) => data[(y * size + x) * 4];
		expect(at(4, 4)).toBe(200);
		expect(at(0, 0)).toBeLessThan(20);
		expect(at(0, 4)).toBeLessThan(at(4, 4));
		expect(at(0, 0)).toBeLessThan(at(0, 4));
	});

	it('grain adds noise that differs between pixels and is repeatable', () => {
		const size = 8;
		const make = () => {
			const data = new Uint8ClampedArray(size * size * 4).fill(128);
			filterPixels(data, size, size, with_({ grain: 1 }));
			return data;
		};
		const a = make();
		const reds = new Set<number>();
		for (let i = 0; i < a.length; i += 4) reds.add(a[i]);
		expect(reds.size).toBeGreaterThan(8);
		expect([...make()]).toEqual([...a]);
	});
});
