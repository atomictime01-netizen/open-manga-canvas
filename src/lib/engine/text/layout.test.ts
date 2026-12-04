import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_TEXT_DATA, JAPANESE_FONT_STACK } from '../constants';
import type { TextLayerData } from '../types';
import {
	breakJapanese,
	classifyVerticalGlyph,
	containsKana,
	fontString,
	measureTextBlock,
	setTextMeasurer,
	verticalColumnHeight,
	wrapByChars,
	wrapToWidth
} from './layout';

const data = (patch: Partial<TextLayerData> = {}): TextLayerData => ({ ...DEFAULT_TEXT_DATA, ...patch });

// Every character is 10 px wide, whatever the font.
beforeEach(() => setTextMeasurer((text) => Array.from(text).length * 10));
afterEach(() => setTextMeasurer(null));

describe('wrapByChars', () => {
	it('breaks on spaces when the next word would pass the limit', () => {
		expect(wrapByChars('the quick brown fox jumps over', 15)).toBe('the quick brown\nfox jumps over');
		expect(wrapByChars('hello world foo', 15)).toBe('hello world foo');
		expect(wrapByChars('hello world fooo', 15)).toBe('hello world\nfooo');
	});

	it('keeps a single over-long word whole and trims the result', () => {
		expect(wrapByChars('  supercalifragilistic yes  ', 10)).toBe('supercalifragilistic\nyes');
	});

	it('keeps line breaks that are already there', () => {
		expect(wrapByChars('one two\nthree four five six', 10)).toBe('one two\nthree four\nfive six');
	});

	it('never produces a line longer than the limit unless one word is', () => {
		const text = 'It was the best of times, it was the worst of times, it was the age of wisdom';
		for (const line of wrapByChars(text, 15).split('\n')) expect(line.length).toBeLessThanOrEqual(15);
	});
});

describe('breakJapanese', () => {
	it('starts a new line after each full stop or comma', () => {
		expect(breakJapanese('こんにちは、世界。さようなら')).toBe('こんにちは、\n世界。\nさようなら');
		expect(breakJapanese('一，二．三')).toBe('一，\n二．\n三');
	});

	it('adds nothing at the end, before an existing break, or before a closing bracket', () => {
		expect(breakJapanese('おわり。')).toBe('おわり。');
		expect(breakJapanese('はい。\nいいえ')).toBe('はい。\nいいえ');
		expect(breakJapanese('「行こう。」と言った')).toBe('「行こう。」と言った');
	});

	it('leaves text without that punctuation alone', () => {
		expect(breakJapanese('Hello, world.')).toBe('Hello, world.');
	});
});

describe('containsKana', () => {
	it('looks for hiragana or katakana only', () => {
		expect(containsKana('ありがとう')).toBe(true);
		expect(containsKana('カタカナ')).toBe(true);
		expect(containsKana('Hello ね')).toBe(true);
		expect(containsKana('Hello')).toBe(false);
		expect(containsKana('漢字')).toBe(false);
	});
});

describe('fontString', () => {
	it('is optional bold, optional italic, size, family', () => {
		expect(fontString(data())).toBe('50px "Comic Neue", sans-serif');
		expect(fontString(data({ fontBold: true, fontItalic: true, fontSize: 32, fontName: 'Bangers' }))).toBe('bold italic 32px Bangers, sans-serif');
	});

	it('adds the Japanese stack for vertical text and for Japanese text', () => {
		expect(fontString(data({ vertical: true }))).toBe(`50px "Comic Neue", ${JAPANESE_FONT_STACK}`);
		expect(fontString(data({ text: 'やあ' }))).toBe(`50px "Comic Neue", ${JAPANESE_FONT_STACK}`);
	});
});

describe('measureTextBlock', () => {
	it('measures horizontal lines: widest line by line count x pitch', () => {
		const b = measureTextBlock(data({ text: 'abcd\nab', fontSize: 20, lineSpacing: 1.5 }));
		expect(b.lines).toEqual(['abcd', 'ab']);
		expect(b.width).toBe(40);
		expect(b.height).toBe(2 * 20 * 1.5);
	});

	it('adds letter spacing between characters, not after the last', () => {
		const b = measureTextBlock(data({ text: 'abcd', fontSize: 20, characterSpacing: 1.5 }));
		expect(b.width).toBe(40 + 3 * 0.5 * 20);
	});

	it('measures vertical text as columns', () => {
		const d = data({ text: 'あいう\nえ', vertical: true, fontSize: 20, lineSpacing: 1, characterSpacing: 1 });
		const b = measureTextBlock(d);
		// Two columns of one font size, with a gap of 0.3 x fontSize x lineSpacing.
		expect(b.width).toBeCloseTo(2 * 20 + 0.3 * 20, 9);
		// Three glyphs: two advances of 1.1 x fontSize and one full cell.
		expect(b.height).toBeCloseTo(2 * 1.1 * 20 + 20, 9);
	});

	it('scales the vertical advance with character spacing', () => {
		expect(verticalColumnHeight('あいう', 20, 2)).toBeCloseTo(2 * 1.1 * 20 * 2 + 20, 9);
		expect(verticalColumnHeight('', 20, 1)).toBe(0);
	});
});

describe('classifyVerticalGlyph', () => {
	it('sorts glyphs into the vertical-setting classes', () => {
		expect(classifyVerticalGlyph('。')).toBe('small');
		expect(classifyVerticalGlyph('、')).toBe('small');
		expect(classifyVerticalGlyph('ー')).toBe('rotated');
		expect(classifyVerticalGlyph('…')).toBe('rotated');
		expect(classifyVerticalGlyph('「')).toBe('bracket');
		expect(classifyVerticalGlyph('」')).toBe('bracket');
		expect(classifyVerticalGlyph('っ')).toBe('smallKana');
		expect(classifyVerticalGlyph('漢')).toBe('upright');
		expect(classifyVerticalGlyph('A')).toBe('upright');
	});
});

describe('wrapToWidth', () => {
	it('wraps Latin text at spaces', () => {
		const d = data({ fontSize: 20 });
		expect(wrapToWidth('aaa bbb ccc ddd', d, 75)).toBe('aaa bbb\nccc ddd');
		for (const line of wrapToWidth('one two three four five six seven', d, 100).split('\n')) {
			expect(line.length * 10).toBeLessThanOrEqual(100);
		}
	});

	it('cuts a word that cannot fit on a line of its own', () => {
		expect(wrapToWidth('abcdefgh', data(), 30)).toBe('abc\ndef\ngh');
	});

	it('wraps Japanese between characters but keeps punctuation off the line start', () => {
		const out = wrapToWidth('あいうえお。かきくけこ', data(), 50);
		const lines = out.split('\n');
		expect(lines.join('')).toBe('あいうえお。かきくけこ');
		for (const line of lines) expect(line.startsWith('。')).toBe(false);
	});

	it('keeps existing line breaks and ignores a non-positive width', () => {
		expect(wrapToWidth('aa bb\ncc', data(), 1000)).toBe('aa bb\ncc');
		expect(wrapToWidth('aa bb', data(), 0)).toBe('aa bb');
	});
});
