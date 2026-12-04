/**
 * Plain RGBA pixel buffers and the few drawing and resampling operations the placeholder
 * provider needs. No dependencies.
 */

export interface Raster {
	width: number;
	height: number;
	/** RGBA, 4 bytes per pixel, straight (not premultiplied) alpha. */
	data: Uint8ClampedArray;
}

export type Rgb = [number, number, number];

export function createRaster(width: number, height: number): Raster {
	return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

/** 32-bit FNV-1a hash of a string. */
export function hashString(text: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

/** A small seeded random generator (mulberry32). Returns numbers in [0, 1). */
export function seededRandom(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** h in degrees, s and l in 0..1. */
export function hsl(h: number, s: number, l: number): Rgb {
	const hue = (((h % 360) + 360) % 360) / 360;
	const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
	const p = 2 * l - q;
	const channel = (t: number) => {
		t = ((t % 1) + 1) % 1;
		if (t < 1 / 6) return p + (q - p) * 6 * t;
		if (t < 1 / 2) return q;
		if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
		return p;
	};
	return [Math.round(channel(hue + 1 / 3) * 255), Math.round(channel(hue) * 255), Math.round(channel(hue - 1 / 3) * 255)];
}

export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
	a[0] + (b[0] - a[0]) * t,
	a[1] + (b[1] - a[1]) * t,
	a[2] + (b[2] - a[2]) * t
];

/** Fill rows y0..y1 with a top-to-bottom gradient. */
export function fillVerticalGradient(r: Raster, y0: number, y1: number, top: Rgb, bottom: Rgb): void {
	const from = Math.max(0, Math.floor(y0));
	const to = Math.min(r.height, Math.ceil(y1));
	const span = Math.max(1, to - from - 1);
	for (let y = from; y < to; y++) {
		const [cr, cg, cb] = mix(top, bottom, (y - from) / span);
		let i = y * r.width * 4;
		for (let x = 0; x < r.width; x++, i += 4) {
			r.data[i] = cr;
			r.data[i + 1] = cg;
			r.data[i + 2] = cb;
			r.data[i + 3] = 255;
		}
	}
}

/**
 * Blend an ellipse over the picture. `soft` is the width of the fade at the rim as a share of
 * the radius: near 0 gives a crisp anti-aliased edge, 1 fades from the centre outwards.
 * `clipBelow` skips rows at or under that y (used for hills behind the ground).
 */
export function fillEllipse(
	r: Raster,
	cx: number,
	cy: number,
	rx: number,
	ry: number,
	color: Rgb,
	alpha = 1,
	soft = 0,
	clipBelow = Infinity
): void {
	if (rx <= 0 || ry <= 0) return;
	const x0 = Math.max(0, Math.floor(cx - rx - 1));
	const x1 = Math.min(r.width - 1, Math.ceil(cx + rx + 1));
	const y0 = Math.max(0, Math.floor(cy - ry - 1));
	const y1 = Math.min(r.height - 1, Math.ceil(cy + ry + 1), Math.ceil(clipBelow) - 1);
	// At least one pixel of fade so the rim is anti-aliased.
	const fade = Math.max(soft, 1.5 / Math.min(rx, ry));
	for (let y = y0; y <= y1; y++) {
		const dy = (y + 0.5 - cy) / ry;
		for (let x = x0; x <= x1; x++) {
			const dx = (x + 0.5 - cx) / rx;
			const d = Math.sqrt(dx * dx + dy * dy);
			if (d >= 1) continue;
			const coverage = Math.min(1, (1 - d) / fade) * alpha;
			const i = (y * r.width + x) * 4;
			r.data[i] += (color[0] - r.data[i]) * coverage;
			r.data[i + 1] += (color[1] - r.data[i + 1]) * coverage;
			r.data[i + 2] += (color[2] - r.data[i + 2]) * coverage;
		}
	}
}

export function fillRect(r: Raster, x: number, y: number, w: number, h: number, color: Rgb, alpha = 1): void {
	const x0 = Math.max(0, Math.round(x));
	const y0 = Math.max(0, Math.round(y));
	const x1 = Math.min(r.width, Math.round(x + w));
	const y1 = Math.min(r.height, Math.round(y + h));
	for (let py = y0; py < y1; py++) {
		let i = (py * r.width + x0) * 4;
		for (let px = x0; px < x1; px++, i += 4) {
			r.data[i] += (color[0] - r.data[i]) * alpha;
			r.data[i + 1] += (color[1] - r.data[i + 1]) * alpha;
			r.data[i + 2] += (color[2] - r.data[i + 2]) * alpha;
		}
	}
}

/* A 3 x 5 pixel font: 15 bits per glyph, row by row, most significant bit first. */
const GLYPHS: Record<string, number> = {
	A: 0b010101111101101, B: 0b110101110101110, C: 0b011100100100011, D: 0b110101101101110,
	E: 0b111100110100111, F: 0b111100110100100, G: 0b011100101101011, H: 0b101101111101101,
	I: 0b111010010010111, J: 0b001001001101010, K: 0b101101110101101, L: 0b100100100100111,
	M: 0b101111111101101, N: 0b110101101101101, O: 0b010101101101010, P: 0b110101110100100,
	Q: 0b010101101110011, R: 0b110101110101101, S: 0b011100010001110, T: 0b111010010010010,
	U: 0b101101101101111, V: 0b101101101101010, W: 0b101101111111101, X: 0b101101010101101,
	Y: 0b101101010010010, Z: 0b111001010100111,
	'0': 0b111101101101111, '1': 0b010110010010111, '2': 0b110001010100111, '3': 0b110001010001110,
	'4': 0b101101111001001, '5': 0b111100110001110, '6': 0b011100110101010, '7': 0b111001010010010,
	'8': 0b010101010101010, '9': 0b010101011001110,
	'-': 0b000000111000000, '.': 0b000000000000010, ',': 0b000000000010100, '!': 0b010010010000010,
	'?': 0b110001010000010, ':': 0b000010000010000, '#': 0b101111101111101, '/': 0b001001010100100
};

/** Width in pixels of `text` drawn at `scale`. */
export function textWidth(text: string, scale: number): number {
	return text.length * 4 * scale - scale;
}

/** Draw upper-case text in the built-in pixel font. Unknown characters become spaces. */
export function drawText(r: Raster, text: string, x: number, y: number, scale: number, color: Rgb, alpha = 1): void {
	let penX = x;
	for (const ch of text.toUpperCase()) {
		const glyph = GLYPHS[ch];
		if (glyph !== undefined) {
			for (let row = 0; row < 5; row++) {
				for (let col = 0; col < 3; col++) {
					if (glyph & (1 << (14 - (row * 3 + col)))) {
						fillRect(r, penX + col * scale, y + row * scale, scale, scale, color, alpha);
					}
				}
			}
		}
		penX += 4 * scale;
	}
}

/** Resample with bilinear filtering. */
export function resizeBilinear(src: Raster, width: number, height: number): Raster {
	if (src.width === width && src.height === height) {
		return { width, height, data: new Uint8ClampedArray(src.data) };
	}
	const out = createRaster(width, height);
	const sx = src.width / width;
	const sy = src.height / height;
	const s = src.data;
	const d = out.data;
	for (let y = 0; y < height; y++) {
		const fy = Math.min(src.height - 1, Math.max(0, (y + 0.5) * sy - 0.5));
		const y0 = Math.floor(fy);
		const y1 = Math.min(src.height - 1, y0 + 1);
		const wy = fy - y0;
		for (let x = 0; x < width; x++) {
			const fx = Math.min(src.width - 1, Math.max(0, (x + 0.5) * sx - 0.5));
			const x0 = Math.floor(fx);
			const x1 = Math.min(src.width - 1, x0 + 1);
			const wx = fx - x0;
			const a = (y0 * src.width + x0) * 4;
			const b = (y0 * src.width + x1) * 4;
			const c = (y1 * src.width + x0) * 4;
			const e = (y1 * src.width + x1) * 4;
			const o = (y * width + x) * 4;
			for (let k = 0; k < 4; k++) {
				const top = s[a + k] + (s[b + k] - s[a + k]) * wx;
				const bottom = s[c + k] + (s[e + k] - s[c + k]) * wx;
				d[o + k] = top + (bottom - top) * wy;
			}
		}
	}
	return out;
}

/** Resample by picking the nearest source pixel. Fast; used for previews. */
export function resizeNearest(src: Raster, width: number, height: number): Raster {
	const out = createRaster(width, height);
	const src32 = new Uint32Array(src.data.buffer, src.data.byteOffset, src.width * src.height);
	const out32 = new Uint32Array(out.data.buffer);
	for (let y = 0; y < height; y++) {
		const sy = Math.min(src.height - 1, Math.floor(((y + 0.5) * src.height) / height));
		for (let x = 0; x < width; x++) {
			const sx = Math.min(src.width - 1, Math.floor(((x + 0.5) * src.width) / width));
			out32[y * width + x] = src32[sy * src.width + sx];
		}
	}
	return out;
}

/** Blend `top` over `base` (same size) by a fixed amount, ignoring alpha. */
export function blendInto(base: Raster, top: Raster, amount: number): void {
	const t = Math.min(1, Math.max(0, amount));
	const a = base.data;
	const b = top.data;
	for (let i = 0; i < a.length; i += 4) {
		a[i] += (b[i] - a[i]) * t;
		a[i + 1] += (b[i + 1] - a[i + 1]) * t;
		a[i + 2] += (b[i + 2] - a[i + 2]) * t;
	}
}

/**
 * How strongly each pixel of a mask says "change this": brightness times opacity, 0..255.
 * The mask is resampled to the given size first.
 */
export function maskCoverage(mask: Raster, width: number, height: number): Uint8Array {
	const m = mask.width === width && mask.height === height ? mask : resizeBilinear(mask, width, height);
	const out = new Uint8Array(width * height);
	for (let p = 0, i = 0; p < out.length; p++, i += 4) {
		const lum = (m.data[i] * 2 + m.data[i + 1] * 5 + m.data[i + 2]) >> 3;
		out[p] = (lum * m.data[i + 3]) / 255;
	}
	return out;
}

/** Blend `paint` into `base` where the coverage map is high. */
export function blendByCoverage(base: Raster, paint: Raster, coverage: Uint8Array): void {
	const a = base.data;
	const b = paint.data;
	for (let p = 0, i = 0; p < coverage.length; p++, i += 4) {
		const t = coverage[p] / 255;
		if (t === 0) continue;
		a[i] += (b[i] - a[i]) * t;
		a[i + 1] += (b[i + 1] - a[i + 1]) * t;
		a[i + 2] += (b[i + 2] - a[i + 2]) * t;
		a[i + 3] += (b[i + 3] - a[i + 3]) * t;
	}
}

/**
 * Fill the covered area from its surroundings: every covered run of pixels is replaced by a
 * blend between the pixels just outside it, once along rows and once along columns, and the
 * two results are averaged.
 */
export function fillFromSurroundings(src: Raster, coverage: Uint8Array, threshold = 96): Raster {
	const { width, height } = src;
	const s = src.data;
	const horizontal = new Uint8ClampedArray(s);
	const vertical = new Uint8ClampedArray(s);

	const fillRun = (target: Uint8ClampedArray, start: number, step: number, count: number, before: number, after: number) => {
		// before/after are pixel indexes of the neighbours outside the run, or -1.
		for (let n = 0; n < count; n++) {
			const t = (n + 1) / (count + 1);
			const o = (start + n * step) * 4;
			for (let k = 0; k < 4; k++) {
				const a = before >= 0 ? s[before * 4 + k] : s[after * 4 + k];
				const b = after >= 0 ? s[after * 4 + k] : s[before * 4 + k];
				target[o + k] = a + (b - a) * t;
			}
		}
	};

	for (let y = 0; y < height; y++) {
		let x = 0;
		while (x < width) {
			if (coverage[y * width + x] < threshold) {
				x++;
				continue;
			}
			const begin = x;
			while (x < width && coverage[y * width + x] >= threshold) x++;
			const before = begin > 0 ? y * width + begin - 1 : -1;
			const after = x < width ? y * width + x : -1;
			if (before >= 0 || after >= 0) fillRun(horizontal, y * width + begin, 1, x - begin, before, after);
		}
	}
	for (let x = 0; x < width; x++) {
		let y = 0;
		while (y < height) {
			if (coverage[y * width + x] < threshold) {
				y++;
				continue;
			}
			const begin = y;
			while (y < height && coverage[y * width + x] >= threshold) y++;
			const before = begin > 0 ? (begin - 1) * width + x : -1;
			const after = y < height ? y * width + x : -1;
			if (before >= 0 || after >= 0) fillRun(vertical, begin * width + x, width, y - begin, before, after);
		}
	}

	const out = createRaster(width, height);
	for (let i = 0; i < s.length; i++) out.data[i] = (horizontal[i] + vertical[i]) / 2;
	return out;
}

/**
 * Make the backdrop transparent: starting from the border, spread through pixels whose colour
 * is close to the neighbour they were reached from, and clear them. Smooth backdrops and
 * gradients go; anything behind a clear edge stays.
 */
export function removeBackdrop(src: Raster, tolerance = 14): Raster {
	const { width, height } = src;
	const out: Raster = { width, height, data: new Uint8ClampedArray(src.data) };
	const d = out.data;
	const s = src.data;
	const seen = new Uint8Array(width * height);
	const queue = new Int32Array(width * height);
	let head = 0;
	let tail = 0;
	const push = (p: number) => {
		if (!seen[p]) {
			seen[p] = 1;
			queue[tail++] = p;
		}
	};
	for (let x = 0; x < width; x++) {
		push(x);
		push((height - 1) * width + x);
	}
	for (let y = 0; y < height; y++) {
		push(y * width);
		push(y * width + width - 1);
	}
	const close = (a: number, b: number) =>
		Math.abs(s[a * 4] - s[b * 4]) + Math.abs(s[a * 4 + 1] - s[b * 4 + 1]) + Math.abs(s[a * 4 + 2] - s[b * 4 + 2]) <= tolerance;
	while (head < tail) {
		const p = queue[head++];
		d[p * 4 + 3] = 0;
		const x = p % width;
		const y = (p - x) / width;
		if (x > 0 && !seen[p - 1] && close(p, p - 1)) push(p - 1);
		if (x < width - 1 && !seen[p + 1] && close(p, p + 1)) push(p + 1);
		if (y > 0 && !seen[p - width] && close(p, p - width)) push(p - width);
		if (y < height - 1 && !seen[p + width] && close(p, p + width)) push(p + width);
	}
	return out;
}

/** Draw `top` over `base` (same size) using the alpha of `top`. The result is opaque. */
export function compositeOver(base: Raster, top: Raster): void {
	const a = base.data;
	const b = top.data;
	for (let i = 0; i < a.length; i += 4) {
		const t = b[i + 3] / 255;
		a[i] += (b[i] - a[i]) * t;
		a[i + 1] += (b[i + 1] - a[i + 1]) * t;
		a[i + 2] += (b[i + 2] - a[i + 2]) * t;
		a[i + 3] = 255;
	}
}
