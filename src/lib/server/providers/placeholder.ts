/**
 * The default image provider. It needs no network and no key: it draws a storyboard
 * placeholder from the prompt and seed, and for image-to-image operations it works on the
 * source pixels where it can read them (PNG sources; JPEG and WebP sources fall back to a
 * fresh drawing of the same size, because decoding them needs a library).
 *
 * It behaves like a real job: a short queue, then progress with two preview frames.
 */
import { envNumber } from '../env';
import { sniffImage } from '../imagesize';
import { decodePng, encodePng, encodePngSync } from '../png';
import {
	blendByCoverage,
	blendInto,
	compositeOver,
	createRaster,
	drawText,
	fillEllipse,
	fillFromSurroundings,
	fillRect,
	fillVerticalGradient,
	hashString,
	hsl,
	maskCoverage,
	removeBackdrop,
	resizeBilinear,
	resizeNearest,
	seededRandom,
	textWidth,
	type Raster,
	type Rgb
} from './raster';
import type { ImageProvider, ProviderImage, ProviderJob, ProviderUpdate } from './types';

const SKIN_TONES: Rgb[] = [
	[255, 224, 196],
	[241, 194, 160],
	[214, 160, 120],
	[160, 110, 78],
	[108, 72, 52]
];

export interface SceneOptions {
	/** Draw the people. Off for backdrops. */
	characters?: boolean;
	/** Stamp the "placeholder" caption strip. */
	label?: boolean;
}

/**
 * Draw the placeholder scene: a sky and ground in a hue taken from the prompt, a sun, clouds
 * and hills, and one or two simple figures with round heads, eyes and a hair cap, so that
 * face-aware framing and bubble tails have something to aim at. The same prompt and seed
 * always give the same picture; another seed gives another composition.
 */
export function renderScene(prompt: string, seed: number, width: number, height: number, options: SceneOptions = {}): Raster {
	const { characters = true, label = true } = options;
	const promptHash = hashString(prompt.trim().toLowerCase());
	const random = seededRandom(promptHash ^ Math.imul(seed | 0, 0x9e3779b1));
	const between = (lo: number, hi: number) => lo + (hi - lo) * random();
	const unit = Math.min(width, height);
	const raster = createRaster(width, height);

	const hue = (promptHash % 360) + between(-12, 12);
	const night = random() < 0.25;
	const horizon = height * between(0.56, 0.72);

	// Sky.
	const skyTop = hsl(hue, 0.55, night ? 0.14 : 0.42);
	const skyLow = hsl(hue + 28, 0.62, night ? 0.34 : 0.8);
	fillVerticalGradient(raster, 0, horizon, skyTop, skyLow);

	// Sun or moon with a glow.
	const sunX = width * between(0.15, 0.85);
	const sunY = horizon * between(0.18, 0.6);
	const sunR = unit * between(0.06, 0.11);
	const sunColor: Rgb = night ? [236, 240, 255] : hsl(hue + 45, 0.95, 0.9);
	fillEllipse(raster, sunX, sunY, sunR * 3, sunR * 3, sunColor, 0.35, 1);
	fillEllipse(raster, sunX, sunY, sunR, sunR, sunColor, 1, 0.06);

	// Clouds.
	const cloudCount = 2 + Math.floor(random() * 3);
	for (let i = 0; i < cloudCount; i++) {
		const cx = width * between(0, 1);
		const cy = horizon * between(0.1, 0.75);
		const rx = unit * between(0.12, 0.26);
		fillEllipse(raster, cx, cy, rx, rx * between(0.22, 0.34), [255, 255, 255], night ? 0.14 : 0.4, 0.8);
	}

	// Hills behind the ground line.
	const hillCount = 2 + Math.floor(random() * 2);
	for (let i = 0; i < hillCount; i++) {
		const cx = width * between(-0.1, 1.1);
		const rx = width * between(0.3, 0.6);
		const ry = height * between(0.08, 0.2);
		const color = hsl(hue + 140 + i * 14, 0.32, night ? 0.16 + i * 0.03 : 0.36 + i * 0.05);
		fillEllipse(raster, cx, horizon + ry * 0.15, rx, ry, color, 1, 0.02, horizon);
	}

	// Ground.
	fillVerticalGradient(raster, horizon, height, hsl(hue + 165, 0.3, night ? 0.2 : 0.5), hsl(hue + 175, 0.36, night ? 0.1 : 0.3));

	if (characters) {
		const count = random() < 0.5 ? 1 : 2;
		const centres = count === 1 ? [between(0.36, 0.64)] : [between(0.24, 0.36), between(0.64, 0.76)];
		for (const centre of centres) {
			const headR = unit * (count === 1 ? between(0.12, 0.16) : between(0.09, 0.12));
			const cx = width * centre;
			const cy = height * between(0.36, 0.46);
			const skin = SKIN_TONES[Math.floor(random() * SKIN_TONES.length)];
			const hair = hsl(between(0, 360), between(0.25, 0.7), between(0.12, 0.34));
			const clothes = hsl(hue + between(150, 240), 0.55, 0.45);
			const ink: Rgb = [34, 28, 36];

			// Body: shoulders and torso running off the bottom of the frame.
			fillEllipse(raster, cx, cy + headR * 3.3, headR * 1.75, headR * 2.4, clothes, 1, 0.02);
			fillRect(raster, cx - headR * 1.2, cy + headR * 3.3, headR * 2.4, height, clothes, 1);
			// Neck.
			fillRect(raster, cx - headR * 0.28, cy + headR * 0.6, headR * 0.56, headR * 0.7, mixDown(skin, 0.86), 1);
			// Hair mass behind the face, then the face over it: the hair shows as a cap.
			fillEllipse(raster, cx, cy - headR * 0.08, headR * 1.08, headR * 1.1, hair, 1, 0.02);
			fillEllipse(raster, cx, cy + headR * 0.14, headR * 0.84, headR * 0.9, skin, 1, 0.03);
			// Fringe.
			fillEllipse(raster, cx, cy - headR * 0.62, headR * 0.86, headR * 0.42, hair, 1, 0.04);
			// Eyes and mouth.
			fillEllipse(raster, cx - headR * 0.32, cy + headR * 0.16, headR * 0.1, headR * 0.13, ink, 1, 0.1);
			fillEllipse(raster, cx + headR * 0.32, cy + headR * 0.16, headR * 0.1, headR * 0.13, ink, 1, 0.1);
			fillEllipse(raster, cx, cy + headR * 0.58, headR * 0.16, headR * 0.05, mixDown(skin, 0.55), 1, 0.2);
		}
	}

	if (label && unit >= 96) stampLabel(raster, prompt, seed);
	return raster;
}

function mixDown(color: Rgb, factor: number): Rgb {
	return [color[0] * factor, color[1] * factor, color[2] * factor];
}

/** A caption strip along the bottom, so nobody mistakes the picture for a finished render. */
function stampLabel(raster: Raster, prompt: string, seed: number): void {
	const scale = Math.max(1, Math.round(Math.min(raster.width, raster.height) / 256));
	const pad = scale * 3;
	const lineHeight = scale * 7;
	const maxChars = Math.max(8, Math.floor((raster.width - pad * 4) / (4 * scale)));
	const lines = [`PLACEHOLDER #${seed >>> 0}`.slice(0, maxChars), prompt.replace(/\s+/g, ' ').trim().slice(0, maxChars)].filter(Boolean);
	const stripHeight = lines.length * lineHeight + pad * 2 - scale * 2;
	const stripWidth = Math.max(...lines.map((line) => textWidth(line, scale))) + pad * 2;
	const top = raster.height - stripHeight - pad;
	fillRect(raster, pad, top, stripWidth, stripHeight, [18, 16, 24], 0.62);
	lines.forEach((line, i) => drawText(raster, line, pad * 2, top + pad + i * lineHeight, scale, [255, 255, 255], 0.92));
}

/** Decode a source image when it is a PNG this server can read. */
function tryDecode(bytes: Uint8Array | undefined): Raster | null {
	if (!bytes) return null;
	try {
		return decodePng(bytes);
	} catch {
		return null;
	}
}

/** The size of an encoded image from its header, or the fallback. */
function sizeOf(bytes: Uint8Array | undefined, fallback: { width: number; height: number }): { width: number; height: number } {
	const info = bytes ? sniffImage(bytes) : null;
	return info ? { width: info.width, height: info.height } : fallback;
}

/** Draw the result of one job image. Pure: no timers, no I/O. */
export function renderJobImage(job: Omit<ProviderJob, 'signal' | 'id'>, index: number): Raster {
	const seed = (job.seed + index) >>> 0;
	const requested = { width: job.width, height: job.height };
	const source = tryDecode(job.source);

	switch (job.op) {
		case 'txt2img': {
			const out = renderScene(job.prompt, seed, job.width, job.height);
			const control = tryDecode(job.control);
			// Let a pose skeleton or sketch show through faintly.
			if (control) {
				const guide = resizeBilinear(control, job.width, job.height);
				blendByCoverage(out, guide, maskCoverage(guide, job.width, job.height).map((v) => v * 0.45));
			}
			return out;
		}
		case 'img2img': {
			const out = renderScene(job.prompt, seed, job.width, job.height);
			if (!source) return out;
			const base = resizeBilinear(source, job.width, job.height);
			blendInto(base, out, job.strength ?? 0.6);
			for (let i = 3; i < base.data.length; i += 4) base.data[i] = 255;
			return base;
		}
		case 'inpaint': {
			if (!source) {
				const size = sizeOf(job.source, requested);
				return renderScene(job.prompt, seed, size.width, size.height);
			}
			const paint = renderScene(job.prompt, seed, source.width, source.height, { label: false });
			const mask = tryDecode(job.mask);
			if (!mask) return paint;
			const out: Raster = { width: source.width, height: source.height, data: new Uint8ClampedArray(source.data) };
			blendByCoverage(out, paint, maskCoverage(mask, source.width, source.height));
			return out;
		}
		case 'erase': {
			if (!source) {
				const size = sizeOf(job.source, requested);
				return renderScene('cleaned background', seed, size.width, size.height, { characters: false });
			}
			const mask = tryDecode(job.mask);
			if (!mask) return source;
			const coverage = maskCoverage(mask, source.width, source.height);
			const filled = fillFromSurroundings(source, coverage);
			const out: Raster = { width: source.width, height: source.height, data: new Uint8ClampedArray(source.data) };
			blendByCoverage(out, filled, coverage);
			return out;
		}
		case 'upscale': {
			const scale = job.scale === 4 ? 4 : 2;
			if (source) return resizeBilinear(source, source.width * scale, source.height * scale);
			const size = sizeOf(job.source, requested);
			return renderScene(job.prompt || 'upscaled image', seed, size.width * scale, size.height * scale);
		}
		case 'edit': {
			if (!source) {
				const size = sizeOf(job.source, requested);
				return renderScene(job.prompt, seed, size.width, size.height);
			}
			// Stand in for an instruction edit: a colour wash chosen by the instruction, plus a
			// light blend of a scene drawn from it.
			const out: Raster = { width: source.width, height: source.height, data: new Uint8ClampedArray(source.data) };
			const wash = createRaster(source.width, source.height);
			const tint = hsl(hashString(job.prompt) % 360, 0.6, 0.55);
			for (let i = 0; i < wash.data.length; i += 4) {
				wash.data[i] = tint[0];
				wash.data[i + 1] = tint[1];
				wash.data[i + 2] = tint[2];
			}
			blendInto(out, wash, 0.22);
			blendInto(out, renderScene(job.prompt, seed, source.width, source.height, { label: false }), 0.25);
			return out;
		}
		case 'background': {
			if (!source) {
				const size = sizeOf(job.source, requested);
				return renderScene(job.prompt || 'new background', seed, size.width, size.height, { characters: job.mode !== 'replace' });
			}
			const cut = removeBackdrop(source);
			if (job.mode !== 'replace') return cut;
			const backdrop = renderScene(job.prompt || 'new background', seed, source.width, source.height, {
				characters: false,
				label: false
			});
			compositeOver(backdrop, cut);
			return backdrop;
		}
	}
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) return reject(abortError(signal));
		const timer = setTimeout(() => {
			signal.removeEventListener('abort', onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(abortError(signal));
		};
		signal.addEventListener('abort', onAbort, { once: true });
	});
}

function abortError(signal: AbortSignal): Error {
	return signal.reason instanceof Error ? signal.reason : new Error('The job was cancelled.');
}

/** A small, deliberately rough preview of a picture. `blocks` is the number of cells across. */
function previewOf(image: Raster, blocks: number): Uint8Array {
	const longest = Math.max(image.width, image.height);
	const small = resizeNearest(
		image,
		Math.max(1, Math.round((image.width / longest) * blocks)),
		Math.max(1, Math.round((image.height / longest) * blocks))
	);
	const shown = resizeNearest(small, Math.max(1, Math.round((image.width / longest) * 128)), Math.max(1, Math.round((image.height / longest) * 128)));
	return encodePngSync(shown.data, shown.width, shown.height);
}

export interface PlaceholderOptions {
	/** How long the simulated rendering takes, in milliseconds. */
	renderMs?: number;
	/** How long each queue position is held, in milliseconds. */
	queueStepMs?: number;
}

export class PlaceholderProvider implements ImageProvider {
	readonly name = 'placeholder';
	private readonly renderMs: number;
	private readonly queueStepMs: number;

	constructor(options: PlaceholderOptions = {}) {
		this.renderMs = options.renderMs ?? envNumber('OMC_PLACEHOLDER_MS', 1500);
		this.queueStepMs = options.queueStepMs ?? Math.min(150, this.renderMs / 6);
	}

	async generate(job: ProviderJob, emit: (update: ProviderUpdate) => void): Promise<ProviderImage[]> {
		for (const position of [2, 1, 0]) {
			emit({ queuePosition: position });
			await sleep(this.queueStepMs, job.signal);
		}
		emit({ progress: 0 });

		const rasters: Raster[] = [];
		for (let i = 0; i < job.count; i++) {
			rasters.push(renderJobImage(job, i));
			// Give other requests a turn between pictures.
			await sleep(0, job.signal);
		}

		const steps = 10;
		for (let step = 1; step <= steps; step++) {
			await sleep(this.renderMs / steps, job.signal);
			if (step === 4) emit({ preview: previewOf(rasters[0], 16) });
			if (step === 7) emit({ preview: previewOf(rasters[0], 48) });
			emit({ progress: Math.min(99, step * 10) });
		}

		const images: ProviderImage[] = [];
		for (let i = 0; i < rasters.length; i++) {
			if (job.signal.aborted) throw abortError(job.signal);
			const raster = rasters[i];
			images.push({ bytes: await encodePng(raster.data, raster.width, raster.height), seed: (job.seed + i) >>> 0 });
		}
		emit({ progress: 100 });
		return images;
	}
}
