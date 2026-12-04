/**
 * Painting a text layer (spec 5.1): background, clip to the background shape, then for each
 * line the text outline (if on) and the text fill. The context is already in layer-local space.
 */
import type { Layer } from '../layers';
import type { Size, TextLayerData, Vec } from '../types';
import { artPaths, backgroundPath, bubblePath, roundedRectPath } from './bubble';
import {
	type TextLayout,
	VERTICAL_SMALL_SHIFT_X,
	VERTICAL_SMALL_SHIFT_Y,
	classifyVerticalGlyph,
	layoutText,
	measureTextWidth,
	onTextMeasureReset,
	verticalAdvance
} from './layout';
import { getBubbleStyle } from './styles';

export type TextContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Share of the font size from the baseline up to the middle of a capital letter. */
const CAP_MIDDLE = 0.35;
/** Japanese fonts put the baseline this far above the bottom of the glyph square. */
const EM_DESCENT = 0.12;

/**
 * Paints the background and returns the shape text should be clipped to (null for NONE).
 */
export function drawTextBackground(ctx: TextContext, size: Size, d: TextLayerData): Path2D | null {
	if (d.backgroundType === 'NONE') return null;
	const style = d.backgroundType === 'SPEECH_BUBBLE' ? getBubbleStyle(d.bubbleStyle) : null;

	if (style && !style.procedural) {
		// Art: ink shapes in the stroke colour, paper shapes in the background colour, stretched to the box.
		const paths = artPaths(style);
		ctx.save();
		ctx.scale(size.width / style.width, size.height / style.height);
		style.paths.forEach((p, i) => {
			ctx.fillStyle = p.fill === 'paper' ? d.backgroundColor : d.backgroundStrokeColor;
			ctx.fill(paths[i]);
		});
		ctx.restore();
		return backgroundPath(size, d);
	}

	// Rectangle or procedural bubble: one path, one fill, one stroke. The tail is part of the
	// bubble's path, so there is no seam where it joins the body.
	const path = style ? bubblePath(size, d) : roundedRectPath(size, d.rectRounding);
	ctx.fillStyle = d.backgroundColor;
	ctx.fill(path);
	if (d.backgroundBorderSize > 0) {
		ctx.lineWidth = d.backgroundBorderSize;
		ctx.strokeStyle = d.backgroundStrokeColor;
		ctx.lineJoin = 'round';
		ctx.stroke(path);
	}
	return path;
}

/** Where the middle of the text block goes: the box centre, or the art style's text area. */
export function textCentre(size: Size, d: TextLayerData): Vec {
	if (d.backgroundType === 'SPEECH_BUBBLE') {
		const style = getBubbleStyle(d.bubbleStyle);
		if (!style.procedural && style.textBox) {
			return {
				x: ((style.textBox.x + style.textBox.width / 2) / style.width) * size.width,
				y: ((style.textBox.y + style.textBox.height / 2) / style.height) * size.height
			};
		}
	}
	return { x: size.width / 2, y: size.height / 2 };
}

type Pass = 'stroke' | 'fill';

const paint = (ctx: TextContext, pass: Pass, text: string, x: number, y: number): void => {
	if (pass === 'stroke') ctx.strokeText(text, x, y);
	else ctx.fillText(text, x, y);
};

/** One horizontal run, left-aligned at x, with extra space after each character. */
function drawRun(ctx: TextContext, pass: Pass, text: string, x: number, y: number, spacing: number, font: string): void {
	if (!text) return;
	if (Math.abs(spacing) < 0.01) {
		paint(ctx, pass, text, x, y);
		return;
	}
	if ('letterSpacing' in ctx) {
		ctx.letterSpacing = `${spacing}px`;
		paint(ctx, pass, text, x, y);
		ctx.letterSpacing = '0px';
		return;
	}
	// No native letter spacing: place the characters one by one.
	let cx = x;
	for (const ch of Array.from(text)) {
		paint(ctx, pass, ch, cx, y);
		cx += measureTextWidth(ch, font) + spacing;
	}
}

function drawHorizontal(ctx: TextContext, d: TextLayerData, layout: TextLayout, origin: Vec, passes: Pass[]): void {
	const align = d.textAlign === 'left' ? 0 : d.textAlign === 'right' ? 1 : 0.5;
	const fs = Math.max(1, d.fontSize);
	for (const pass of passes) {
		layout.lines.forEach((line, k) => {
			const x = origin.x + (layout.width - layout.extents[k]) * align;
			// Each line gets a cell one pitch tall; capitals are centred in it.
			const y = origin.y + k * layout.pitch + layout.pitch / 2 + CAP_MIDDLE * fs;
			drawRun(ctx, pass, line, x, y, layout.letterSpacing, layout.font);
		});
	}
}

/* ---------- vertical text ---------- */

interface Ink {
	/** Ink box relative to the drawing origin (left-aligned, alphabetic baseline). */
	left: number;
	right: number;
	top: number;
	bottom: number;
	advance: number;
}

const inkCache = new Map<string, Ink>();
onTextMeasureReset(() => inkCache.clear());

function inkOf(ctx: TextContext, ch: string, font: string, fs: number): Ink {
	const key = font + '\n' + ch;
	const hit = inkCache.get(key);
	if (hit) return hit;
	const m = ctx.measureText(ch);
	const advance = m.width;
	let ink: Ink;
	if (Number.isFinite(m.actualBoundingBoxAscent) && Number.isFinite(m.actualBoundingBoxRight) && m.actualBoundingBoxRight + m.actualBoundingBoxLeft > 0) {
		ink = {
			left: -m.actualBoundingBoxLeft,
			right: m.actualBoundingBoxRight,
			top: -m.actualBoundingBoxAscent,
			bottom: m.actualBoundingBoxDescent,
			advance
		};
	} else {
		// No ink metrics: assume the glyph sits in the lower left of its advance box.
		ink = { left: 0, right: Math.min(advance, fs * 0.4), top: -fs * 0.22, bottom: 0, advance };
	}
	if (inkCache.size > 4000) inkCache.clear();
	inkCache.set(key, ink);
	return ink;
}

interface PlacedGlyph {
	ch: string;
	x: number;
	y: number;
	/** Centre to turn a quarter turn clockwise about, when the glyph is rotated. */
	pivot: Vec | null;
}

/**
 * Columns run right to left: the first line is the rightmost column. Each glyph gets a square
 * cell one font size wide. Small punctuation moves to the upper right of its cell; long-vowel
 * marks, dashes, ellipses and brackets are turned a quarter turn clockwise.
 */
function placeVertical(ctx: TextContext, d: TextLayerData, layout: TextLayout, origin: Vec): PlacedGlyph[] {
	const fs = Math.max(1, d.fontSize);
	const cs = Number.isFinite(d.characterSpacing) && d.characterSpacing > 0 ? d.characterSpacing : 1;
	const n = layout.lines.length;
	const out: PlacedGlyph[] = [];
	for (let col = 0; col < n; col++) {
		const line = layout.lines[n - 1 - col];
		const cellLeft = origin.x + col * layout.pitch;
		let cellTop = origin.y;
		for (const ch of Array.from(line)) {
			const cls = classifyVerticalGlyph(ch);
			const centre = { x: cellLeft + fs / 2, y: cellTop + fs / 2 };
			if (ch.trim()) {
				const ink = inkOf(ctx, ch, layout.font, fs);
				const inkCx = (ink.left + ink.right) / 2;
				const inkCy = (ink.top + ink.bottom) / 2;
				if (cls === 'small') {
					// Ink centred right of the column centre and above the cell bottom.
					out.push({
						ch,
						x: centre.x + VERTICAL_SMALL_SHIFT_X * fs - inkCx,
						y: cellTop + fs + VERTICAL_SMALL_SHIFT_Y * fs - inkCy,
						pivot: null
					});
				} else if (cls === 'rotated') {
					// Turned about the cell centre with the ink centred on it.
					out.push({ ch, x: centre.x - inkCx, y: centre.y - inkCy, pivot: centre });
				} else if (cls === 'bracket') {
					// Turned about the centre of the glyph's own square, so an opening bracket ends up
					// at the bottom of its cell and a closing bracket at the top.
					out.push({ ch, x: centre.x - ink.advance / 2, y: centre.y + (0.5 - EM_DESCENT) * fs, pivot: centre });
				} else {
					const nudge = cls === 'smallKana' ? 0.1 * fs : 0;
					out.push({
						ch,
						x: centre.x - ink.advance / 2 + nudge,
						y: cellTop + (1 - EM_DESCENT) * fs - nudge,
						pivot: null
					});
				}
			}
			cellTop += verticalAdvance(cls, fs, cs);
		}
	}
	return out;
}

function drawVertical(ctx: TextContext, d: TextLayerData, layout: TextLayout, origin: Vec, passes: Pass[]): void {
	const glyphs = placeVertical(ctx, d, layout, origin);
	for (const pass of passes) {
		for (const g of glyphs) {
			if (!g.pivot) {
				paint(ctx, pass, g.ch, g.x, g.y);
				continue;
			}
			ctx.save();
			ctx.translate(g.pivot.x, g.pivot.y);
			ctx.rotate(Math.PI / 2);
			paint(ctx, pass, g.ch, g.x - g.pivot.x, g.y - g.pivot.y);
			ctx.restore();
		}
	}
}

/**
 * Paints the text block: centred on the text area, nudged by the two text-padding values.
 * Returns the block size so callers can record it.
 */
export function drawTextContent(ctx: TextContext, size: Size, d: TextLayerData): { width: number; height: number } {
	const layout = layoutText(d);
	if (!d.text) return { width: layout.width, height: layout.height };
	const c = textCentre(size, d);
	const origin = {
		x: c.x - layout.width / 2 + (d.textPaddingHorizontal || 0),
		y: c.y - layout.height / 2 + (d.textPaddingVertical || 0)
	};
	ctx.font = layout.font;
	ctx.textAlign = 'left';
	ctx.textBaseline = 'alphabetic';
	ctx.fillStyle = d.fontColor;
	const passes: Pass[] = ['fill'];
	if (d.fontStroke && d.fontStrokeSize > 0) {
		// The stroke is centred on the glyph edge, so twice the size shows the size outside.
		ctx.strokeStyle = d.fontStrokeColor;
		ctx.lineWidth = d.fontStrokeSize * 2;
		ctx.lineJoin = 'round';
		ctx.miterLimit = 2;
		passes.unshift('stroke');
	}
	if (layout.vertical) drawVertical(ctx, d, layout, origin, passes);
	else drawHorizontal(ctx, d, layout, origin, passes);
	return { width: layout.width, height: layout.height };
}

/** Draws a text layer: bubble or box, then its text clipped to that shape. */
export function drawTextLayer(ctx: TextContext, layer: Layer<TextLayerData>): void {
	const d = layer.data;
	const size = layer.transform.size;
	if (!(size.width > 0) || !(size.height > 0)) return;
	ctx.save();
	const clip = drawTextBackground(ctx, size, d);
	if (clip) ctx.clip(clip);
	const block = drawTextContent(ctx, size, d);
	if (layer.textRuntime) {
		layer.textRuntime.lastMaxWidth = block.width;
		layer.textRuntime.lastMaxHeight = block.height;
	}
	ctx.restore();
}
