import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_TEXT_DATA } from '../constants';
import { createTextLayer } from '../layers';
import type { TextLayerData } from '../types';
import { measureTextBlock, setTextMeasurer } from './layout';
import { computeTextSize, fitTextLayer } from './sizing';
import { getBubbleStyle } from './styles';

const data = (patch: Partial<TextLayerData> = {}): TextLayerData => ({ ...DEFAULT_TEXT_DATA, ...patch });

// Every character is 0.5 x the font size wide.
beforeEach(() =>
	setTextMeasurer((text, font) => {
		const px = parseFloat(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? '16');
		return Array.from(text).length * px * 0.5;
	})
);
afterEach(() => setTextMeasurer(null));

describe('computeTextSize', () => {
	it('is the text block for plain text', () => {
		const d = data({ text: 'abcdef\nab', fontSize: 40, lineSpacing: 1.2 });
		expect(computeTextSize(d)).toEqual({ width: 6 * 20, height: 2 * 40 * 1.2 });
	});

	it('reserves 2.4 x the text padding and 2.6 x the background padding', () => {
		const d = data({
			text: 'abcd',
			fontSize: 20,
			backgroundType: 'RECTANGLE',
			textPaddingHorizontal: 10,
			textPaddingVertical: 5,
			backgroundPaddingHorizontal: 12,
			backgroundPaddingVertical: 8
		});
		const s = computeTextSize(d);
		expect(s.width).toBeCloseTo(40 + 24 + 31.2, 9);
		expect(s.height).toBeCloseTo(20 + 12 + 20.8, 9);
		// Plain text ignores the background padding.
		const plain = computeTextSize({ ...d, backgroundType: 'NONE' });
		expect(plain.width).toBeCloseTo(40 + 24, 9);
	});

	it('follows the bubble steps: tail room, wobble, font margin', () => {
		const d = data({
			text: 'abcdefghij',
			fontSize: 40,
			backgroundType: 'SPEECH_BUBBLE',
			tailLength: 100,
			tailAngle: Math.PI / 3,
			wobbleAmplitude: 4
		});
		// Block 200 x 40. extra = 100 - min(200, 40) / 2 = 80.
		let w = 200 + Math.abs(Math.cos(Math.PI / 3)) * 80 * 2;
		let h = 40 + Math.abs(Math.sin(Math.PI / 3)) * 80 * 2;
		w += 10 + 40;
		h += 10 + 40;
		const k = (200 / w) ** 2 + (40 / h) ** 2;
		if (k > 1) {
			w *= Math.sqrt(k);
			h *= Math.sqrt(k);
		}
		const s = computeTextSize(d);
		expect(s.width).toBeCloseTo(w, 9);
		expect(s.height).toBeCloseTo(h, 9);
	});

	it('grows the bubble until the corners of the text rectangle are inside the ellipse', () => {
		const texts = ['a', 'Enter Text', 'a much longer line of dialogue than usual', 'one\ntwo\nthree\nfour\nfive\nsix', 'wide wide wide wide\nx'];
		for (const text of texts) {
			for (const hasTail of [true, false]) {
				for (const fontSize of [12, 50]) {
					const d = data({ text, fontSize, hasTail, backgroundType: 'SPEECH_BUBBLE', tailLength: 20 });
					const block = measureTextBlock(d);
					const s = computeTextSize(d);
					// Corner of the centred text rectangle, in ellipse units.
					const k = (block.width / s.width) ** 2 + (block.height / s.height) ** 2;
					expect(k).toBeLessThanOrEqual(1 + 1e-9);
				}
			}
		}
	});

	it('touches the ellipse exactly when the fit step is what decides the size', () => {
		// A big block with no tail: half a font size of margin is not enough to clear the corners.
		const line = 'abcdefghijklmnopqrst';
		const d = data({ text: Array(8).fill(line).join('\n'), fontSize: 10, hasTail: false, backgroundType: 'SPEECH_BUBBLE' });
		const block = measureTextBlock(d);
		expect(block).toMatchObject({ width: 100, height: 80 });
		const s = computeTextSize(d);
		// The proportions are those of the box before the fit step: (100 + 10) by (80 + 10).
		expect(s.width / s.height).toBeCloseTo(110 / 90, 9);
		expect((block.width / s.width) ** 2 + (block.height / s.height) ** 2).toBeCloseTo(1, 9);
	});

	it('gives no tail or wobble room to art styles, and scales up from their text area', () => {
		const base = data({ text: 'abcdefgh', fontSize: 20, backgroundType: 'SPEECH_BUBBLE', bubbleStyle: 'b1', tailLength: 400, wobbleAmplitude: 30 });
		const style = getBubbleStyle('b1');
		const box = style.textBox!;
		// Block 80 x 20, plus the font margin, fits the ellipse test as it is.
		const s = computeTextSize(base);
		expect(s.width).toBeCloseTo((100 * style.width) / box.width, 9);
		expect(s.height).toBeCloseTo((40 * style.height) / box.height, 9);
	});

	it('never returns a degenerate size', () => {
		const s = computeTextSize(data({ text: '', fontSize: 1 }));
		expect(s.width).toBeGreaterThanOrEqual(4);
		expect(s.height).toBeGreaterThanOrEqual(4);
	});
});

describe('fitTextLayer', () => {
	it('sets the size and keeps the centre by default', () => {
		const layer = createTextLayer(100, 200, { text: 'abcdef', fontSize: 40 });
		const cx = layer.transform.x + layer.width / 2;
		const cy = layer.transform.y + layer.height / 2;
		const revision = layer.revision;
		expect(fitTextLayer(layer)).toBe(true);
		expect(layer.transform.size).toEqual({ width: 120, height: 40 });
		expect(layer.originalSize).toEqual({ width: 120, height: 40 });
		expect(layer.transform.x + layer.width / 2).toBeCloseTo(cx, 9);
		expect(layer.transform.y + layer.height / 2).toBeCloseTo(cy, 9);
		expect(layer.revision).toBeGreaterThan(revision);
		// Already fitted: nothing to do.
		expect(fitTextLayer(layer)).toBe(false);
	});

	it('can keep the top-left corner instead', () => {
		const layer = createTextLayer(100, 200, { text: 'abcdef', fontSize: 40 });
		fitTextLayer(layer, { anchor: 'topLeft' });
		expect(layer.transform.x).toBe(100);
		expect(layer.transform.y).toBe(200);
	});

	it('leaves a hand-sized layer alone unless forced', () => {
		const layer = createTextLayer(0, 0, { text: 'abcdef', fontSize: 40 });
		layer.textRuntime!.userResized = true;
		expect(fitTextLayer(layer)).toBe(false);
		expect(layer.transform.size).toEqual({ width: 300, height: 120 });
		expect(fitTextLayer(layer, { force: true })).toBe(true);
		expect(layer.transform.size).toEqual({ width: 120, height: 40 });
	});
});
