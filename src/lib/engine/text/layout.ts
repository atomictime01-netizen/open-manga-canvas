/**
 * Text layout (spec 5.4, 5.5): font strings, measuring, line breaking and the vertical-text
 * glyph rules. Nothing here draws; ./draw uses these results to paint.
 *
 * Measuring goes through a replaceable function so the maths can be tested without a canvas:
 * call setTextMeasurer(fn) in tests (or on a server) and every size below follows from it.
 */
import { DEFAULT_BUBBLE_FONT, JAPANESE_FONT_STACK } from '../constants';
import type { TextLayerData } from '../types';

/** Width in pixels of `text` set in the CSS font shorthand `font`, with normal letter spacing. */
export type TextMeasurer = (text: string, font: string) => number;

type MeasureContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

let customMeasurer: TextMeasurer | null = null;
let measureContext: MeasureContext | null | undefined;
const widthCache = new Map<string, number>();
const cacheListeners = new Set<() => void>();
const WIDTH_CACHE_LIMIT = 8000;

/** Replaces the measuring function. Pass null to go back to the canvas. */
export function setTextMeasurer(fn: TextMeasurer | null): void {
	customMeasurer = fn;
	clearTextMeasureCache();
}

/** Forgets cached widths. Called automatically when web fonts finish loading. */
export function clearTextMeasureCache(): void {
	widthCache.clear();
	for (const fn of cacheListeners) fn();
}

/** Lets other caches that depend on font metrics (glyph ink boxes) reset at the same moments. */
export function onTextMeasureReset(fn: () => void): () => void {
	cacheListeners.add(fn);
	return () => cacheListeners.delete(fn);
}

function getMeasureContext(): MeasureContext | null {
	if (measureContext !== undefined) return measureContext;
	measureContext = null;
	try {
		if (typeof document !== 'undefined') {
			measureContext = document.createElement('canvas').getContext('2d');
			// A width measured before a web font arrives is the fallback font's width.
			document.fonts?.addEventListener?.('loadingdone', clearTextMeasureCache);
		} else if (typeof OffscreenCanvas !== 'undefined') {
			measureContext = new OffscreenCanvas(8, 8).getContext('2d');
		}
	} catch {
		measureContext = null;
	}
	return measureContext;
}

const isWideChar = (code: number): boolean =>
	(code >= 0x1100 && code <= 0x115f) ||
	(code >= 0x2e80 && code <= 0xa4cf) ||
	(code >= 0xac00 && code <= 0xd7a3) ||
	(code >= 0xf900 && code <= 0xfaff) ||
	(code >= 0xfe30 && code <= 0xfe4f) ||
	(code >= 0xff00 && code <= 0xff60) ||
	(code >= 0xffe0 && code <= 0xffe6) ||
	code >= 0x1f300;

/** Rough width when there is no canvas at all (server rendering). */
function estimateWidth(text: string, font: string): number {
	const m = /(\d+(?:\.\d+)?)px/.exec(font);
	const size = m ? parseFloat(m[1]) : 16;
	let em = 0;
	for (const ch of text) {
		const code = ch.codePointAt(0) ?? 0;
		if (isWideChar(code)) em += 1;
		else if (ch === ' ') em += 0.3;
		else if (/[A-Z0-9MWmw@#%&]/.test(ch)) em += 0.64;
		else if (/[iljtfI.,:;'!|]/.test(ch)) em += 0.3;
		else em += 0.52;
	}
	return em * size * (/\bbold\b/.test(font) ? 1.05 : 1);
}

/** Width of a run of text with normal letter spacing. */
export function measureTextWidth(text: string, font: string): number {
	if (!text) return 0;
	if (customMeasurer) return customMeasurer(text, font);
	const key = font + '\n' + text;
	const hit = widthCache.get(key);
	if (hit !== undefined) return hit;
	const ctx = getMeasureContext();
	let width: number;
	if (ctx) {
		ctx.font = font;
		width = ctx.measureText(text).width;
	} else {
		width = estimateWidth(text, font);
	}
	if (widthCache.size >= WIDTH_CACHE_LIMIT) widthCache.clear();
	widthCache.set(key, width);
	return width;
}

/* ---------- fonts ---------- */

const KANA = /[\u3040-\u30ff\uff66-\uff9f]/;
const JAPANESE = /[\u3000-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;

/** True when the text has at least one hiragana or katakana character. */
export const containsKana = (text: string): boolean => KANA.test(text);

/** Kana, kanji or full-width forms: text that needs a Japanese font to look right. */
export const containsJapanese = (text: string): boolean => JAPANESE.test(text);

function quoteFamily(name: string): string {
	const n = (name || '').trim() || DEFAULT_BUBBLE_FONT;
	// A ready-made stack, or a plain identifier, is used as written.
	if (n.includes(',') || n.includes('"') || n.includes("'") || /^[A-Za-z][A-Za-z0-9-]*$/.test(n)) return n;
	return `"${n.replace(/["\\]/g, '')}"`;
}

/** CSS font shorthand: optional bold, optional italic, size, family with fallbacks. */
export function fontString(d: Pick<TextLayerData, 'fontBold' | 'fontItalic' | 'fontSize' | 'fontName' | 'vertical' | 'text'>): string {
	const size = Math.max(1, Number.isFinite(d.fontSize) ? d.fontSize : 16);
	const fallback = d.vertical || containsJapanese(d.text ?? '') ? JAPANESE_FONT_STACK : 'sans-serif';
	return `${d.fontBold ? 'bold ' : ''}${d.fontItalic ? 'italic ' : ''}${size}px ${quoteFamily(d.fontName)}, ${fallback}`;
}

/* ---------- line breaking ---------- */

const splitLines = (text: string): string[] => (text ?? '').replace(/\r\n?/g, '\n').split('\n');

/**
 * Greedy wrap on spaces: a word that would make the line longer than `maxChars` starts a new
 * line. Line breaks already in the text are kept. A single over-long word is left whole.
 */
export function wrapByChars(text: string, maxChars: number): string {
	const limit = Math.max(1, Math.floor(maxChars));
	return splitLines(text)
		.map((paragraph) => {
			const out: string[] = [];
			let line = '';
			for (const word of paragraph.split(/\s+/)) {
				if (!word) continue;
				if (line && line.length + 1 + word.length > limit) {
					out.push(line);
					line = word;
				} else {
					line = line ? `${line} ${word}` : word;
				}
			}
			out.push(line);
			return out.join('\n');
		})
		.join('\n')
		.trim();
}

const JAPANESE_BREAK_AFTER = new Set(['。', '、', '，', '．']);
const NO_BREAK_BEFORE = new Set(['\n', '。', '、', '，', '．', '」', '』', '）', ')', '】', '〉', '》', '！', '？', '!', '?', '…', '‥']);

/** Starts a new line after each Japanese full stop or comma (not before a closing bracket). */
export function breakJapanese(text: string): string {
	const chars = Array.from(text ?? '');
	let out = '';
	for (let i = 0; i < chars.length; i++) {
		out += chars[i];
		if (!JAPANESE_BREAK_AFTER.has(chars[i])) continue;
		const next = chars[i + 1];
		if (next === undefined || NO_BREAK_BEFORE.has(next)) continue;
		out += '\n';
	}
	return out;
}

/* ---------- vertical text ---------- */

/** Column gap = fontSize x COLUMN_GAP x lineSpacing, so the pitch is fontSize x (1 + 0.3 x lineSpacing). */
export const VERTICAL_COLUMN_GAP = 0.3;
/** One glyph cell plus a tenth of a cell: the advance is 1.1 x fontSize x characterSpacing. */
export const VERTICAL_ADVANCE = 1.1;
/** Small punctuation sits right of the column centre and well above the cell bottom. */
export const VERTICAL_SMALL_SHIFT_X = 0.2;
export const VERTICAL_SMALL_SHIFT_Y = -0.65;
/** Extra advance after small punctuation; brackets give the same amount back. */
export const VERTICAL_ADVANCE_TWEAK = 0.25;

export type VerticalGlyphClass = 'upright' | 'small' | 'smallKana' | 'rotated' | 'bracket';

const V_SMALL = new Set(['。', '、', '．', '，', '.', ',']);
const V_ROTATED = new Set(['ー', 'ｰ', '〜', '～', '…', '‥', '―', '—', '–', '‐', '-', '＝', '=', '：', '；', ':', ';', '→', '←']);
const V_BRACKET = new Set([
	'「', '」', '『', '』', '（', '）', '(', ')', '【', '】', '〔', '〕', '［', '］', '[', ']',
	'｛', '｝', '{', '}', '〈', '〉', '《', '》', '＜', '＞', '<', '>'
]);
const V_SMALL_KANA = new Set(Array.from('ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ'));

/** How one character is set in a vertical column. */
export function classifyVerticalGlyph(ch: string): VerticalGlyphClass {
	if (V_SMALL.has(ch)) return 'small';
	if (V_ROTATED.has(ch)) return 'rotated';
	if (V_BRACKET.has(ch)) return 'bracket';
	if (V_SMALL_KANA.has(ch)) return 'smallKana';
	return 'upright';
}

/** Distance from the top of one glyph cell to the top of the next. */
export function verticalAdvance(cls: VerticalGlyphClass, fontSize: number, characterSpacing: number): number {
	const tweak = cls === 'small' ? VERTICAL_ADVANCE_TWEAK : cls === 'bracket' ? -VERTICAL_ADVANCE_TWEAK : 0;
	return (VERTICAL_ADVANCE + tweak) * fontSize * characterSpacing;
}

/** Height of one column: every advance but the last, plus one full cell for the last glyph. */
export function verticalColumnHeight(line: string, fontSize: number, characterSpacing: number): number {
	const chars = Array.from(line);
	if (!chars.length) return 0;
	let h = fontSize;
	for (let i = 0; i < chars.length - 1; i++) h += verticalAdvance(classifyVerticalGlyph(chars[i]), fontSize, characterSpacing);
	return h;
}

/* ---------- block layout ---------- */

export interface TextLayout {
	vertical: boolean;
	font: string;
	lines: string[];
	/** Horizontal: width of each line. Vertical: height of each column, in line order. */
	extents: number[];
	width: number;
	height: number;
	/** Horizontal: distance between baselines. Vertical: distance between columns. */
	pitch: number;
	/** Extra space after each character, horizontal text only. */
	letterSpacing: number;
}

const fontSizeOf = (d: Pick<TextLayerData, 'fontSize'>): number => Math.max(1, Number.isFinite(d.fontSize) ? d.fontSize : 16);
const spacingOf = (v: number): number => (Number.isFinite(v) && v > 0 ? v : 1);

/** Width of one horizontal line, letter spacing included. */
export function lineWidth(line: string, d: TextLayerData, font: string = fontString(d)): number {
	const count = Array.from(line).length;
	const spacing = (spacingOf(d.characterSpacing) - 1) * fontSizeOf(d);
	return Math.max(0, measureTextWidth(line, font) + Math.max(0, count - 1) * spacing);
}

/** Full layout of a text layer's block, shared by measuring, sizing and drawing. */
export function layoutText(d: TextLayerData): TextLayout {
	const lines = splitLines(d.text);
	const fs = fontSizeOf(d);
	const font = fontString(d);
	const lineSpacing = spacingOf(d.lineSpacing);
	const characterSpacing = spacingOf(d.characterSpacing);
	if (d.vertical) {
		const gap = fs * VERTICAL_COLUMN_GAP * lineSpacing;
		const extents = lines.map((l) => verticalColumnHeight(l, fs, characterSpacing));
		return {
			vertical: true,
			font,
			lines,
			extents,
			width: lines.length * fs + (lines.length - 1) * gap,
			height: Math.max(0, ...extents),
			pitch: fs + gap,
			letterSpacing: 0
		};
	}
	const extents = lines.map((l) => lineWidth(l, d, font));
	const pitch = fs * lineSpacing;
	return {
		vertical: false,
		font,
		lines,
		extents,
		width: Math.max(0, ...extents),
		height: lines.length * pitch,
		pitch,
		letterSpacing: (characterSpacing - 1) * fs
	};
}

/** Size of the text block alone: horizontal lines, or right-to-left columns when vertical. */
export function measureTextBlock(d: TextLayerData): { lines: string[]; width: number; height: number } {
	const l = layoutText(d);
	return { lines: l.lines, width: l.width, height: l.height };
}

/* ---------- wrapping to a width ---------- */

const NO_LINE_START = new Set(Array.from('。、．，！？!?」』）)】〉》ー…‥ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ'));
const NO_LINE_END = new Set(Array.from('「『（(【〈《'));

interface Token {
	text: string;
	/** A space sat before this token in the source. */
	spaced: boolean;
}

/** Words for Latin text; single characters for Japanese, with punctuation kept on the right side. */
function tokenize(paragraph: string): Token[] {
	const tokens: Token[] = [];
	let pendingSpace = false;
	/** The next character must stay on the same line as the last token (it follows an opening bracket). */
	let glue = false;
	/** The last token is an open run of Latin characters. */
	let latin = false;
	for (const ch of Array.from(paragraph)) {
		if (/\s/.test(ch)) {
			pendingSpace = tokens.length > 0;
			latin = false;
			glue = false;
			continue;
		}
		const wide = isWideChar(ch.codePointAt(0) ?? 0);
		const last = tokens[tokens.length - 1];
		if (last && !pendingSpace && (glue || NO_LINE_START.has(ch) || (!wide && latin))) last.text += ch;
		else tokens.push({ text: ch, spaced: pendingSpace });
		pendingSpace = false;
		latin = !wide;
		glue = NO_LINE_END.has(ch);
	}
	return tokens;
}

/**
 * Greedy wrap so no line is wider than `maxWidth` when set in the layer's font. Breaks at
 * spaces, between Japanese characters, and inside a single word only when it cannot fit alone.
 * For vertical text `maxWidth` limits the column length instead. Existing line breaks are kept.
 */
export function wrapToWidth(text: string, d: TextLayerData, maxWidth: number): string {
	if (!(maxWidth > 0)) return text;
	const font = fontString({ ...d, text });
	const fs = fontSizeOf(d);
	const cs = spacingOf(d.characterSpacing);
	const extent = (s: string): number => (d.vertical ? verticalColumnHeight(s, fs, cs) : lineWidth(s, d, font));
	const out: string[] = [];
	for (const paragraph of splitLines(text)) {
		let line = '';
		const place = (piece: string): void => {
			// A piece that cannot fit on a line of its own is cut between characters.
			if (extent(piece) <= maxWidth) {
				line = piece;
				return;
			}
			let part = '';
			for (const ch of Array.from(piece)) {
				if (part && extent(part + ch) > maxWidth) {
					out.push(part);
					part = ch;
				} else {
					part += ch;
				}
			}
			line = part;
		};
		for (const tok of tokenize(paragraph)) {
			if (!line) {
				place(tok.text);
				continue;
			}
			const joined = line + (tok.spaced ? ' ' : '') + tok.text;
			if (extent(joined) <= maxWidth) {
				line = joined;
			} else {
				out.push(line);
				place(tok.text);
			}
		}
		out.push(line);
	}
	return out.join('\n');
}
