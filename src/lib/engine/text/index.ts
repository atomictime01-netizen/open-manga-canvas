/**
 * Text layers and speech bubbles: geometry, styles, layout, sizing and drawing (spec section 5).
 */
export {
	artPaths,
	backgroundPath,
	bubbleOutline,
	bubblePath,
	ellipseNormal,
	ellipsePoint,
	hasBubbleTail,
	isProceduralBubble,
	nearestEllipseAngle,
	roundedRectPath,
	tailFromPointer,
	tailGeometry
} from './bubble';

export {
	BUBBLE_STYLES,
	DEFAULT_BUBBLE_STYLE,
	SHOUT_BUBBLE_STYLE,
	THOUGHT_BUBBLE_STYLE,
	buildBubbleStyles,
	getBubbleStyle
} from './styles';
export type { BubblePathDef, BubbleStyle } from './styles';

export {
	breakJapanese,
	classifyVerticalGlyph,
	clearTextMeasureCache,
	containsJapanese,
	containsKana,
	fontString,
	layoutText,
	lineWidth,
	measureTextBlock,
	measureTextWidth,
	setTextMeasurer,
	verticalAdvance,
	verticalColumnHeight,
	wrapByChars,
	wrapToWidth
} from './layout';
export type { TextLayout, TextMeasurer, VerticalGlyphClass } from './layout';

export { computeTextSize, fitTextLayer } from './sizing';
export type { FitOptions } from './sizing';

export { drawTextBackground, drawTextContent, drawTextLayer, textCentre } from './draw';
export type { TextContext } from './draw';
