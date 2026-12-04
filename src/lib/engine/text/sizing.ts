/**
 * Sizing a text layer's box to its text (spec 5.4).
 */
import { MIN_LAYER_SIDE } from '../constants';
import type { Layer } from '../layers';
import type { Size, TextLayerData } from '../types';
import { measureTextBlock } from './layout';
import { getBubbleStyle } from './styles';

/**
 * The box a text layer needs for its text.
 *
 *   text block + text padding            (padding nudges the text, so both sides are reserved)
 *   + background padding                 (rectangle and bubble)
 *   + room for a long tail and wobble    (procedural bubble)
 *   + half a font size on every side     (any bubble)
 *   then grown until the corners of the text rectangle lie inside the bubble's ellipse.
 *
 * Art styles keep their text in an inner area, so the result is scaled up from that area to
 * the whole art box.
 */
export function computeTextSize(d: TextLayerData): Size {
	const block = measureTextBlock(d);
	const tw = block.width + Math.abs(d.textPaddingHorizontal || 0) * 2.4;
	const th = block.height + Math.abs(d.textPaddingVertical || 0) * 2.4;
	let w = tw;
	let h = th;
	if (d.backgroundType !== 'NONE') {
		w += (d.backgroundPaddingHorizontal || 0) * 2.6;
		h += (d.backgroundPaddingVertical || 0) * 2.6;
	}
	if (d.backgroundType === 'SPEECH_BUBBLE') {
		const style = getBubbleStyle(d.bubbleStyle);
		if (style.procedural) {
			if (d.hasTail && d.tailLength > 0) {
				const extra = Math.max(0, d.tailLength - Math.min(w, h) / 2);
				w += Math.abs(Math.cos(d.tailAngle)) * extra * 2;
				h += Math.abs(Math.sin(d.tailAngle)) * extra * 2;
			}
			if (d.wobbleAmplitude > 0) {
				w += 2.5 * d.wobbleAmplitude;
				h += 2.5 * d.wobbleAmplitude;
			}
		}
		w += d.fontSize;
		h += d.fontSize;
		// Do the corners of the text rectangle fit inside the ellipse inscribed in w x h?
		if (w > 0 && h > 0) {
			const k = (tw / w) ** 2 + (th / h) ** 2;
			if (k > 1) {
				const s = Math.sqrt(k);
				w *= s;
				h *= s;
			}
		}
		if (!style.procedural && style.textBox && style.textBox.width > 0 && style.textBox.height > 0) {
			w *= style.width / style.textBox.width;
			h *= style.height / style.textBox.height;
		}
	}
	return {
		width: Math.max(MIN_LAYER_SIDE, w),
		height: Math.max(MIN_LAYER_SIDE, h)
	};
}

export interface FitOptions {
	/** Re-fit even when the user has sized the layer by hand. */
	force?: boolean;
	/** Which point of the box stays put. Default 'center'. */
	anchor?: 'center' | 'topLeft';
}

/**
 * Sets the layer's size from its text. Does nothing once the user has resized the layer by hand,
 * unless forced. Returns true when the size changed.
 */
export function fitTextLayer(layer: Layer<TextLayerData>, opts: FitOptions = {}): boolean {
	if (layer.textRuntime?.userResized && !opts.force) return false;
	const size = computeTextSize(layer.data);
	const t = layer.transform;
	const dw = size.width - t.size.width;
	const dh = size.height - t.size.height;
	if (Math.abs(dw) < 0.01 && Math.abs(dh) < 0.01) return false;
	if ((opts.anchor ?? 'center') === 'center') {
		// The layer rotates about its centre, so keeping the centre keeps it in place when rotated too.
		t.x -= dw / 2;
		t.y -= dh / 2;
	}
	t.size = { width: size.width, height: size.height };
	layer.originalSize = { width: size.width, height: size.height };
	layer.touch();
	return true;
}
