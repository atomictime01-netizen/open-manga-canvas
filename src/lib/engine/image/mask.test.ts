import { describe, expect, it } from 'vitest';
import { gaussianBlurChannel, maskBlurSettings, maskBounds } from './mask';
import { clampRect, dataUrlToBlob } from './pixels';

describe('gaussianBlurChannel', () => {
	it('returns a copy when sigma is zero', () => {
		const src = new Uint8ClampedArray([0, 255, 0, 10, 20, 30]);
		const out = gaussianBlurChannel(src, 3, 2, 0);
		expect([...out]).toEqual([...src]);
		expect(out).not.toBe(src);
	});

	it('spreads a point symmetrically and keeps its total', () => {
		const size = 41;
		const src = new Uint8ClampedArray(size * size);
		const c = 20;
		src[c * size + c] = 255;
		// Work in a wider range than 8 bits allows for one pixel: use a 3x3 block instead.
		for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) src[(c + dy) * size + (c + dx)] = 255;
		const out = gaussianBlurChannel(src, size, size, 3);
		const at = (x: number, y: number) => out[y * size + x];

		expect(at(c, c)).toBeLessThan(255);
		expect(at(c, c)).toBeGreaterThan(at(c + 4, c));
		expect(at(c + 4, c)).toBeGreaterThan(at(c + 8, c));
		expect(at(c + 3, c)).toBe(at(c - 3, c));
		expect(at(c, c + 3)).toBe(at(c, c - 3));
		expect(at(c + 3, c)).toBe(at(c, c + 3));
		expect(at(0, 0)).toBe(0);

		let total = 0;
		for (const v of out) total += v;
		// Rounding to 8 bits loses a little; the blur itself keeps the sum.
		expect(Math.abs(total - 9 * 255) / (9 * 255)).toBeLessThan(0.15);
	});

	it('fades toward the border, like a canvas blur', () => {
		const size = 32;
		const src = new Uint8ClampedArray(size * size).fill(255);
		const out = gaussianBlurChannel(src, size, size, 4);
		expect(out[16 * size + 16]).toBeGreaterThan(250);
		expect(out[16 * size]).toBeLessThan(160);
		expect(out[0]).toBeLessThan(out[16 * size]);
	});

	it('turns a hard edge into a ramp', () => {
		const w = 64;
		const h = 4;
		const src = new Uint8ClampedArray(w * h);
		for (let y = 0; y < h; y++) for (let x = 32; x < w; x++) src[y * w + x] = 255;
		const out = gaussianBlurChannel(src, w, h, 5);
		const row = [...out.slice(w, w * 2)];
		expect(row[10]).toBe(0);
		expect(row[31]).toBeGreaterThan(0);
		expect(row[31]).toBeLessThan(row[33]);
		for (let x = 20; x < 44; x++) expect(row[x + 1]).toBeGreaterThanOrEqual(row[x]);
	});
});

describe('maskBlurSettings', () => {
	it('uses half the blur radius as sigma', () => {
		expect(maskBlurSettings({ blurRadius: 20, feathering: 0 })).toEqual({ sigma: 10, shrink: 1 });
	});
	it('treats feathering below 1 as a fraction to shrink by', () => {
		expect(maskBlurSettings({ blurRadius: 50, feathering: 0.1 })).toEqual({ sigma: 25, shrink: 0.9 });
	});
	it('adds feathering of 1 or more to the blur', () => {
		expect(maskBlurSettings({ blurRadius: 5, feathering: 5 })).toEqual({ sigma: 5, shrink: 1 });
	});
	it('copes with bad numbers', () => {
		expect(maskBlurSettings({ blurRadius: Number.NaN, feathering: -3 })).toEqual({ sigma: 0, shrink: 1 });
	});
});

describe('maskBounds', () => {
	it('is null without dabs', () => {
		expect(maskBounds({ mask: [] })).toBeNull();
	});
	it('covers every dab including its radius', () => {
		expect(
			maskBounds({
				mask: [
					{ x: 10, y: 10, radius: 5 },
					{ x: 100, y: 40, radius: 20 }
				]
			})
		).toEqual({ x: 5, y: 5, width: 115, height: 55 });
	});
});

describe('pixel helpers that need no canvas', () => {
	it('clampRect intersects with the image', () => {
		expect(clampRect({ x: -10, y: 20, width: 50, height: 500 }, { width: 100, height: 200 })).toEqual({ x: 0, y: 20, width: 40, height: 180 });
		expect(clampRect({ x: 200, y: 0, width: 10, height: 10 }, { width: 100, height: 100 })).toBeNull();
		expect(clampRect({ x: 0, y: 0, width: 0, height: 10 }, { width: 100, height: 100 })).toBeNull();
	});

	it('dataUrlToBlob decodes base64 and plain data URLs', async () => {
		const b64 = dataUrlToBlob('data:text/plain;base64,aGVsbG8=');
		expect(b64.type).toBe('text/plain');
		expect(await b64.text()).toBe('hello');
		const plain = dataUrlToBlob('data:text/plain,hi%20there');
		expect(await plain.text()).toBe('hi there');
		expect(() => dataUrlToBlob('https://example.com/a.png')).toThrow();
	});
});
