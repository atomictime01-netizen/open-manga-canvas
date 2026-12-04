/**
 * Image adjustments (spec section 6, formulas from analysis/04 section 10).
 *
 * Every value is 0 when it does nothing, so a fresh layer has no filter. Applied in this order:
 * exposure, saturation, contrast, highlights, shadows, whites, blacks, vignette, grain.
 *
 *   exposure    c = c * 2^exposure
 *   saturation  c = mix(luma, c, 1 + saturation)
 *   contrast    c = clamp((c - 0.5) * (1 + contrast) + 0.5)
 *   highlights  c = mix(c, white, highlights * smoothstep(0.5, 1, luma))
 *   shadows     weight |shadows| * (1 - smoothstep(0, 0.5, luma)); positive mixes toward black, negative toward white
 *   whites      c = c ^ (1 / 2^whites)
 *   blacks      c = 1 - (1 - c) ^ (2^blacks)
 *   vignette    c = c * (1 - smoothstep(0, 1, 4 * |uv - 0.5|^2) * vignette)
 *   grain       c = c + (rand - 0.5) * grain * (1 - 0.5 * luma)
 *
 * with luma = 0.299 R + 0.587 G + 0.114 B. The GPU path is one fragment shader; filterPixels() is the
 * same maths on the CPU, used when WebGL is missing and by the unit tests.
 */
import type { Bitmap } from '../host';
import type { FilterParams } from '../types';
import { bitmapSize, context2d, createCanvas } from './pixels';

export const FILTER_KEYS: (keyof FilterParams)[] = [
	'exposure',
	'saturation',
	'contrast',
	'highlights',
	'shadows',
	'whites',
	'blacks',
	'vignette',
	'grain'
];

/** Suggested slider ranges for the adjustments panel. */
export const FILTER_RANGES: Record<keyof FilterParams, { min: number; max: number; step: number }> = {
	exposure: { min: -2, max: 2, step: 0.01 },
	saturation: { min: -1, max: 1, step: 0.01 },
	contrast: { min: -1, max: 1, step: 0.01 },
	highlights: { min: -1, max: 1, step: 0.01 },
	shadows: { min: -1, max: 1, step: 0.01 },
	whites: { min: -1, max: 1, step: 0.01 },
	blacks: { min: -1, max: 1, step: 0.01 },
	vignette: { min: 0, max: 1, step: 0.01 },
	grain: { min: 0, max: 1, step: 0.01 }
};

export function hasActiveFilters(f: FilterParams | null | undefined): boolean {
	if (!f) return false;
	for (const key of FILTER_KEYS) {
		const v = f[key];
		if (typeof v === 'number' && Number.isFinite(v) && v !== 0) return true;
	}
	return false;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/* ---------- CPU ---------- */

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (e0: number, e1: number, x: number): number => {
	const t = clamp01((x - e0) / (e1 - e0));
	return t * t * (3 - 2 * t);
};
const fract = (v: number): number => v - Math.floor(v);
const hash = (x: number, y: number): number => fract(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453);

/**
 * Applies the adjustments to straight-alpha RGBA pixels in place. Alpha is left alone.
 * Slow next to the shader (one pass of pow() per channel), so it is only the fallback.
 */
export function filterPixels(data: Uint8ClampedArray | Uint8Array, width: number, height: number, f: FilterParams): void {
	const exposure = Math.pow(2, num(f.exposure));
	const saturation = 1 + num(f.saturation);
	const contrast = 1 + num(f.contrast);
	const highlights = num(f.highlights);
	const shadows = num(f.shadows);
	const shadowTarget = shadows > 0 ? 0 : 1;
	const shadowAmount = Math.abs(shadows);
	const whitesPow = 1 / Math.pow(2, num(f.whites));
	const blacksPow = Math.pow(2, num(f.blacks));
	const vignette = num(f.vignette);
	const grain = num(f.grain);

	for (let y = 0; y < height; y++) {
		const v = (y + 0.5) / height;
		for (let x = 0; x < width; x++) {
			const i = (y * width + x) * 4;
			let r = (data[i] / 255) * exposure;
			let g = (data[i + 1] / 255) * exposure;
			let b = (data[i + 2] / 255) * exposure;

			let l = 0.299 * r + 0.587 * g + 0.114 * b;
			r = l + (r - l) * saturation;
			g = l + (g - l) * saturation;
			b = l + (b - l) * saturation;

			r = clamp01((r - 0.5) * contrast + 0.5);
			g = clamp01((g - 0.5) * contrast + 0.5);
			b = clamp01((b - 0.5) * contrast + 0.5);

			if (highlights !== 0) {
				l = 0.299 * r + 0.587 * g + 0.114 * b;
				const w = highlights * smoothstep(0.5, 1, l);
				r += (1 - r) * w;
				g += (1 - g) * w;
				b += (1 - b) * w;
			}
			if (shadowAmount !== 0) {
				l = 0.299 * r + 0.587 * g + 0.114 * b;
				const w = shadowAmount * (1 - smoothstep(0, 0.5, l));
				r += (shadowTarget - r) * w;
				g += (shadowTarget - g) * w;
				b += (shadowTarget - b) * w;
			}
			r = clamp01(r);
			g = clamp01(g);
			b = clamp01(b);

			if (whitesPow !== 1) {
				r = Math.pow(r, whitesPow);
				g = Math.pow(g, whitesPow);
				b = Math.pow(b, whitesPow);
			}
			if (blacksPow !== 1) {
				r = 1 - Math.pow(1 - r, blacksPow);
				g = 1 - Math.pow(1 - g, blacksPow);
				b = 1 - Math.pow(1 - b, blacksPow);
			}

			if (vignette !== 0) {
				const u = (x + 0.5) / width;
				const d2 = (u - 0.5) * (u - 0.5) + (v - 0.5) * (v - 0.5);
				const k = 1 - smoothstep(0, 1, 4 * d2) * vignette;
				r *= k;
				g *= k;
				b *= k;
			}
			if (grain !== 0) {
				l = 0.299 * r + 0.587 * g + 0.114 * b;
				const n = (hash(x + 0.5, y + 0.5) - 0.5) * grain * (1 - 0.5 * l);
				r += n;
				g += n;
				b += n;
			}

			data[i] = Math.round(clamp01(r) * 255);
			data[i + 1] = Math.round(clamp01(g) * 255);
			data[i + 2] = Math.round(clamp01(b) * 255);
		}
	}
}

/* ---------- GPU ---------- */

const VERTEX_SHADER = `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
	vUv = aPosition * 0.5 + 0.5;
	gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vUv;
uniform sampler2D uImage;
uniform float uExposure;
uniform float uSaturation;
uniform float uContrast;
uniform float uHighlights;
uniform float uShadows;
uniform float uWhites;
uniform float uBlacks;
uniform float uVignette;
uniform float uGrain;

const vec3 LUMA = vec3(0.299, 0.587, 0.114);

float hash(vec2 p) {
	return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
	vec4 px = texture2D(uImage, vUv);
	vec3 c = px.rgb;

	c *= pow(2.0, uExposure);

	float l = dot(c, LUMA);
	c = mix(vec3(l), c, 1.0 + uSaturation);

	c = clamp((c - 0.5) * (1.0 + uContrast) + 0.5, 0.0, 1.0);

	l = dot(c, LUMA);
	c = mix(c, vec3(1.0), uHighlights * smoothstep(0.5, 1.0, l));

	l = dot(c, LUMA);
	float shadowWeight = abs(uShadows) * (1.0 - smoothstep(0.0, 0.5, l));
	c = mix(c, uShadows > 0.0 ? vec3(0.0) : vec3(1.0), shadowWeight);
	c = clamp(c, 0.0, 1.0);

	c = pow(c, vec3(1.0 / pow(2.0, uWhites)));
	c = 1.0 - pow(1.0 - c, vec3(pow(2.0, uBlacks)));

	vec2 d = vUv - 0.5;
	c *= 1.0 - smoothstep(0.0, 1.0, 4.0 * dot(d, d)) * uVignette;

	l = dot(c, LUMA);
	c += (hash(gl_FragCoord.xy) - 0.5) * uGrain * (1.0 - 0.5 * l);

	gl_FragColor = vec4(clamp(c, 0.0, 1.0), px.a);
}`;

interface GlState {
	canvas: HTMLCanvasElement;
	gl: WebGLRenderingContext;
	texture: WebGLTexture;
	uniforms: Record<keyof FilterParams, WebGLUniformLocation | null>;
	maxSize: number;
}

/** undefined = not tried yet, null = this browser has no usable WebGL. */
let glState: GlState | null | undefined;

const UNIFORM_NAMES: Record<keyof FilterParams, string> = {
	exposure: 'uExposure',
	saturation: 'uSaturation',
	contrast: 'uContrast',
	highlights: 'uHighlights',
	shadows: 'uShadows',
	whites: 'uWhites',
	blacks: 'uBlacks',
	vignette: 'uVignette',
	grain: 'uGrain'
};

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
	const shader = gl.createShader(type);
	if (!shader) throw new Error('Shader could not be created');
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		const log = gl.getShaderInfoLog(shader) ?? '';
		gl.deleteShader(shader);
		throw new Error(`Shader did not compile: ${log}`);
	}
	return shader;
}

function createGl(): GlState | null {
	if (typeof document === 'undefined') return null;
	try {
		const canvas = document.createElement('canvas');
		const attrs: WebGLContextAttributes = {
			alpha: true,
			premultipliedAlpha: false,
			antialias: false,
			depth: false,
			stencil: false,
			preserveDrawingBuffer: false
		};
		const gl = (canvas.getContext('webgl', attrs) ?? canvas.getContext('experimental-webgl', attrs)) as WebGLRenderingContext | null;
		if (!gl) return null;

		const program = gl.createProgram();
		if (!program) return null;
		gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER));
		gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
		gl.linkProgram(program);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			throw new Error(`Shader program did not link: ${gl.getProgramInfoLog(program) ?? ''}`);
		}
		gl.useProgram(program);

		const buffer = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
		const position = gl.getAttribLocation(program, 'aPosition');
		gl.enableVertexAttribArray(position);
		gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

		const texture = gl.createTexture();
		if (!texture) return null;
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, texture);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.uniform1i(gl.getUniformLocation(program, 'uImage'), 0);

		const uniforms = {} as GlState['uniforms'];
		for (const key of FILTER_KEYS) uniforms[key] = gl.getUniformLocation(program, UNIFORM_NAMES[key]);

		// After a lost context everything above is gone: build it again on the next call.
		canvas.addEventListener('webglcontextlost', () => {
			if (glState && glState.canvas === canvas) glState = undefined;
		});

		return { canvas, gl, texture, uniforms, maxSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number };
	} catch (err) {
		console.warn('Image filters: WebGL is not usable, falling back to the CPU', err);
		return null;
	}
}

function getGl(): GlState | null {
	if (glState && glState.gl.isContextLost()) glState = undefined;
	if (glState === undefined) glState = createGl();
	return glState;
}

function drawWithGl(state: GlState, source: Bitmap, width: number, height: number, f: FilterParams): void {
	const { gl, canvas } = state;
	if (canvas.width !== width) canvas.width = width;
	if (canvas.height !== height) canvas.height = height;
	gl.viewport(0, 0, width, height);
	gl.disable(gl.BLEND);

	gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
	gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
	gl.bindTexture(gl.TEXTURE_2D, state.texture);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource);

	for (const key of FILTER_KEYS) gl.uniform1f(state.uniforms[key], num(f[key]));

	gl.clearColor(0, 0, 0, 0);
	gl.clear(gl.COLOR_BUFFER_BIT);
	gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	if (gl.getError() !== gl.NO_ERROR) throw new Error('WebGL draw failed');
}

/** Above this many pixels the CPU fallback is skipped and the picture is returned unfiltered. */
const CPU_FALLBACK_MAX_PIXELS = 4096 * 4096;

/**
 * The source with the adjustments applied, on a new canvas of the same pixel size.
 * Uses one WebGL fragment shader. Without WebGL the same maths runs on the CPU; if that is not
 * possible either, the result is an unfiltered copy.
 */
export function applyFilters(source: Bitmap, f: FilterParams): HTMLCanvasElement {
	const { width, height } = bitmapSize(source);
	const out = createCanvas(width, height);
	const ctx = context2d(out);
	const w = out.width;
	const h = out.height;

	if (!hasActiveFilters(f)) {
		ctx.drawImage(source, 0, 0, w, h);
		return out;
	}

	const state = getGl();
	if (state && w <= state.maxSize && h <= state.maxSize) {
		try {
			drawWithGl(state, source, w, h, f);
			ctx.drawImage(state.canvas, 0, 0);
			return out;
		} catch (err) {
			console.warn('Image filters: WebGL pass failed, falling back to the CPU', err);
			ctx.clearRect(0, 0, w, h);
		}
	}

	ctx.drawImage(source, 0, 0, w, h);
	if (w * h <= CPU_FALLBACK_MAX_PIXELS) {
		try {
			const pixels = ctx.getImageData(0, 0, w, h);
			filterPixels(pixels.data, w, h, f);
			ctx.putImageData(pixels, 0, 0);
		} catch {
			// A tainted or oversized canvas cannot be read back: leave the copy unfiltered.
		}
	}
	return out;
}
