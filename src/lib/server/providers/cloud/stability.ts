/**
 * Stability AI, REST API v2beta (https://platform.stability.ai/docs/api-reference).
 *
 * Auth: `Authorization: Bearer sk-...`. Every call is multipart/form-data. With
 * `Accept: image/*` a synchronous endpoint answers with the picture's bytes and the headers
 * `finish-reason` (SUCCESS | CONTENT_FILTERED) and `seed`. Asynchronous endpoints answer
 * `{ id }`; the result is polled at /v2beta/results/{id} (202 while running).
 *
 * Workflow → endpoint
 *   txt2img     stable-image/generate/core       (style_preset from the catalogue model)
 *               stable-image/generate/sd3        (Flux Detail, Director: SD 3.5 Large)
 *   img2img     stable-image/generate/sd3        mode=image-to-image, strength
 *   edit        stable-image/generate/sd3        image-to-image guided by the instruction
 *   inpaint     stable-image/edit/inpaint        mask white = repaint
 *   erase       stable-image/edit/erase
 *   bgRemove    stable-image/edit/remove-background
 *   bgReplace   stable-image/edit/replace-background-and-relight   (async)
 *   upscale     stable-image/upscale/fast        (always 4x; 2x is scaled down here)
 *   sketch      stable-image/control/sketch
 *   pose        stable-image/control/structure   (no pose control exists: the skeleton guides the structure)
 */
import type { ProviderCheckResponse } from '../../../api/providers';
import { decodePng, encodePng } from '../../png';
import { resizeBilinear } from '../raster';
import type { ProviderImage, ProviderJob } from '../types';
import { backoff, call, describeFailure, errorDetail, flattenMask, jsonOrFail, nearestAspect, ProviderError, sleep, toBlob, type CallOptions } from './common';
import { modelFor } from './models';
import { styledPrompt, styleOf } from './styles';
import type { CloudAdapter, CloudContext } from './types';

const BASE = 'https://api.stability.ai';
const NAME = 'Stability AI';
const ASPECTS = ['21:9', '16:9', '3:2', '5:4', '1:1', '4:5', '2:3', '9:16', '9:21'] as const;
/** Generation endpoints cap the prompt at 10 000 characters. */
const MAX_PROMPT = 10_000;

type Fields = Record<string, string | number | Blob | undefined>;

function form(fields: Fields): FormData {
	const data = new FormData();
	for (const [name, value] of Object.entries(fields)) {
		if (value === undefined || value === '') continue;
		if (value instanceof Blob) data.append(name, value, `${name}.${value.type.split('/')[1] ?? 'png'}`);
		else data.append(name, String(value));
	}
	return data;
}

function options(ctx: CloudContext, job: ProviderJob, timeoutMs = 180_000): CallOptions {
	return { service: NAME, key: ctx.key, signal: job.signal, fetch: ctx.fetch, timeoutMs };
}

/** POST a synchronous endpoint and return the picture. */
async function postImage(path: string, fields: Fields, ctx: CloudContext, job: ProviderJob): Promise<{ bytes: Uint8Array; seed?: number }> {
	const opts = options(ctx, job);
	const response = await call(`${BASE}${path}`, { method: 'POST', headers: { authorization: `Bearer ${ctx.key}`, accept: 'image/*' }, body: form({ output_format: 'png', ...fields }) }, opts);
	if (!response.ok) await failFrom(response, ctx.key);
	return readImage(response);
}

async function readImage(response: Response): Promise<{ bytes: Uint8Array; seed?: number }> {
	if (response.headers.get('finish-reason') === 'CONTENT_FILTERED') {
		throw new ProviderError(`${NAME} blocked this picture with its content filter. Change the prompt or the image and try again.`);
	}
	const bytes = new Uint8Array(await response.arrayBuffer());
	const seed = Number(response.headers.get('seed'));
	return { bytes, seed: Number.isFinite(seed) ? seed >>> 0 : undefined };
}

async function failFrom(response: Response, key: string): Promise<never> {
	const text = await response.text().catch(() => '');
	let body: unknown = text;
	try {
		body = JSON.parse(text);
	} catch {
		// keep the text
	}
	throw new ProviderError(describeFailure(NAME, response.status, errorDetail(body), key), response.status);
}

/** Start an asynchronous job and wait for its picture. */
async function postAsync(path: string, fields: Fields, ctx: CloudContext, job: ProviderJob): Promise<Uint8Array> {
	const opts = options(ctx, job);
	const started = await call(`${BASE}${path}`, { method: 'POST', headers: { authorization: `Bearer ${ctx.key}`, accept: 'application/json' }, body: form({ output_format: 'png', ...fields }) }, opts);
	const { id } = await jsonOrFail<{ id?: string }>(started, opts);
	if (!id) throw new ProviderError(`${NAME} did not return a job id.`);
	const deadline = Date.now() + 600_000;
	for (let attempt = 0; Date.now() < deadline; attempt++) {
		await sleep(backoff(attempt, 2000, 6000), job.signal);
		ctx.emit({ progress: Math.min(90, 10 + attempt * 8) });
		const polled = await call(`${BASE}/v2beta/results/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${ctx.key}`, accept: 'image/*' } }, { ...opts, timeoutMs: 60_000 });
		if (polled.status === 202) continue;
		if (!polled.ok) await failFrom(polled, ctx.key);
		return (await readImage(polled)).bytes;
	}
	throw new ProviderError(`${NAME} did not finish within 10 minutes.`);
}

/** Run `count` single-image calls in turn (the v2beta endpoints return one picture each). */
async function repeat(job: ProviderJob, ctx: CloudContext, once: (seed: number) => Promise<{ bytes: Uint8Array; seed?: number }>): Promise<ProviderImage[]> {
	const out: ProviderImage[] = [];
	for (let i = 0; i < job.count; i++) {
		ctx.emit({ progress: Math.round((i / job.count) * 90) + 5 });
		const seed = (job.seed + i) >>> 0;
		const result = await once(seed);
		out.push({ bytes: result.bytes, seed: result.seed ?? seed });
	}
	return out;
}

/** Stability seeds go up to 4 294 967 294. */
const seedOf = (seed: number) => Math.min(seed >>> 0, 4_294_967_294);

function requireSource(job: ProviderJob): Uint8Array {
	if (!job.source) throw new ProviderError('This job needs a source picture.');
	return job.source;
}

async function upscale(job: ProviderJob, ctx: CloudContext): Promise<ProviderImage[]> {
	const source = requireSource(job);
	const model = modelFor('stability', 'upscale', null, 'fast');
	const { bytes } =
		model === 'conservative'
			? await postImage('/v2beta/stable-image/upscale/conservative', { image: toBlob(source), prompt: job.prompt || 'clean comic illustration, sharp lines' }, ctx, job)
			: await postImage('/v2beta/stable-image/upscale/fast', { image: toBlob(source) }, ctx, job);
	// The fast upscaler always makes 4x. For 2x, scale the result down to the size asked for.
	if ((job.scale ?? 2) === 4 || model === 'conservative') return [{ bytes, seed: job.seed }];
	try {
		const big = decodePng(bytes);
		const small = resizeBilinear(big, job.width * 2, job.height * 2);
		return [{ bytes: await encodePng(small.data, small.width, small.height), seed: job.seed }];
	} catch {
		return [{ bytes, seed: job.seed }];
	}
}

export const stabilityAdapter: CloudAdapter = {
	id: 'stability',
	name: NAME,

	async run(job, ctx) {
		const style = styleOf(job.model);
		const prompt = job.prompt.slice(0, MAX_PROMPT);
		const negative = job.negativePrompt ? job.negativePrompt.slice(0, MAX_PROMPT) : undefined;
		const aspect = nearestAspect(job.width, job.height, ASPECTS);

		switch (ctx.workflow) {
			case 'txt2img': {
				const sd3 = !style.fast && (job.family === 'flux' || job.family === 'gpt' || job.family === 'nano-banana');
				const model = modelFor('stability', 'txt2img', job.model, sd3 ? 'sd3.5-large' : 'core');
				if (model === 'core' || model === 'ultra') {
					return repeat(job, ctx, (seed) =>
						postImage(`/v2beta/stable-image/generate/${model}`, { prompt, negative_prompt: negative, aspect_ratio: aspect, seed: seedOf(seed), style_preset: style.stabilityPreset }, ctx, job)
					);
				}
				return repeat(job, ctx, (seed) =>
					postImage('/v2beta/stable-image/generate/sd3', { prompt: styledPrompt(prompt, job.model), negative_prompt: negative, aspect_ratio: aspect, seed: seedOf(seed), model, mode: 'text-to-image' }, ctx, job)
				);
			}
			case 'img2img':
			case 'edit': {
				const source = requireSource(job);
				const model = modelFor('stability', ctx.workflow, job.model, 'sd3.5-large');
				const strength = ctx.workflow === 'edit' ? 0.6 : Math.min(1, Math.max(0, job.strength ?? 0.75));
				const text = ctx.workflow === 'edit' ? `${job.prompt}. Keep everything else in the picture the same.` : styledPrompt(prompt, job.model);
				return repeat(job, ctx, (seed) =>
					postImage('/v2beta/stable-image/generate/sd3', { prompt: text, negative_prompt: negative, image: toBlob(source), strength, mode: 'image-to-image', seed: seedOf(seed), model }, ctx, job)
				);
			}
			case 'inpaint': {
				const source = requireSource(job);
				if (!job.mask) throw new ProviderError('Inpainting needs a mask.');
				const mask = toBlob(await flattenMask(job.mask, NAME));
				return repeat(job, ctx, (seed) =>
					postImage('/v2beta/stable-image/edit/inpaint', { prompt: prompt || 'continue the scene', negative_prompt: negative, image: toBlob(source), mask, grow_mask: 5, seed: seedOf(seed), style_preset: style.stabilityPreset }, ctx, job)
				);
			}
			case 'erase': {
				const source = requireSource(job);
				if (!job.mask) throw new ProviderError('Erasing needs a mask.');
				const mask = toBlob(await flattenMask(job.mask, NAME));
				const { bytes } = await postImage('/v2beta/stable-image/edit/erase', { image: toBlob(source), mask, grow_mask: 5, seed: seedOf(job.seed) }, ctx, job);
				return [{ bytes, seed: job.seed }];
			}
			case 'bgRemove': {
				const { bytes } = await postImage('/v2beta/stable-image/edit/remove-background', { image: toBlob(requireSource(job)) }, ctx, job);
				return [{ bytes, seed: job.seed }];
			}
			case 'bgReplace': {
				const bytes = await postAsync(
					'/v2beta/stable-image/edit/replace-background-and-relight',
					{ subject_image: toBlob(requireSource(job)), background_prompt: prompt || 'simple clean background', preserve_original_subject: 0.9, seed: seedOf(job.seed) },
					ctx,
					job
				);
				return [{ bytes, seed: job.seed }];
			}
			case 'upscale':
				return upscale(job, ctx);
			case 'sketch':
			case 'pose': {
				if (!job.control) throw new ProviderError('This job needs a control picture.');
				const control = toBlob(job.control);
				const endpoint = ctx.workflow === 'sketch' ? 'sketch' : 'structure';
				const text = ctx.workflow === 'pose' ? `${styledPrompt(prompt, job.model)}. One character, full figure, in the pose shown.` : styledPrompt(prompt, job.model);
				return repeat(job, ctx, (seed) =>
					postImage(`/v2beta/stable-image/control/${endpoint}`, { prompt: text, negative_prompt: negative, image: control, control_strength: ctx.workflow === 'pose' ? 0.6 : 0.7, seed: seedOf(seed), style_preset: style.stabilityPreset }, ctx, job)
				);
			}
		}
	},

	async check(key, signal, doFetch): Promise<ProviderCheckResponse> {
		const opts = { service: NAME, key, signal, fetch: doFetch, timeoutMs: 15_000 };
		const response = await call(`${BASE}/v1/user/balance`, { headers: { authorization: `Bearer ${key}` } }, opts);
		const body = await jsonOrFail<{ credits?: number }>(response, opts);
		const credits = typeof body.credits === 'number' ? ` ${Math.round(body.credits * 10) / 10} credits left.` : '';
		return { ok: true, message: `Key works.${credits}` };
	}
};
