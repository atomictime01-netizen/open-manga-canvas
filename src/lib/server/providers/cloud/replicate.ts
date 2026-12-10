/**
 * Replicate (https://replicate.com/docs/reference/http).
 *
 * Auth: `Authorization: Bearer r8_...`.
 *   Official models:  POST /v1/models/{owner}/{name}/predictions  { input }
 *   Community models: POST /v1/predictions  { version, input }; the latest version id comes from
 *                     GET /v1/models/{owner}/{name} → latest_version.id (cached for an hour).
 *   Poll:             GET /v1/predictions/{id}   status starting | processing | succeeded |
 *                     failed | canceled | aborted; `logs` carries the sampler's percentage.
 *   Cancel:           POST /v1/predictions/{id}/cancel  (sent when the job is stopped)
 *   Output:           a URL or an array of URLs on replicate.delivery, valid for one hour, so
 *                     results are downloaded at once.
 *   Image inputs:     data: URIs for small files; larger ones go through POST /v1/files first.
 *
 * Workflow → default model (override any of them with OMC_MODEL_REPLICATE_<WORKFLOW>)
 *   txt2img    flux-schnell (fast styles), flux-dev (illustration styles), flux-1.1-pro (detail),
 *              nano-banana-3 (GPT and Nano Banana styles), flux-2-pro (when reference pictures are sent)
 *   pose       lucataco/sdxl-controlnet-openpose: the skeleton goes in as the pose image
 *   sketch     flux-kontext-pro: the sketch is the input image, told to keep its composition
 *   img2img    flux-dev with image + prompt_strength
 *   inpaint    flux-fill-pro (mask white = repaint)
 *   erase      bria/eraser
 *   edit       flux-kontext-pro (nano-banana-3 when reference pictures are sent)
 *   bgRemove   bria/remove-background
 *   bgReplace  flux-kontext-pro with a "replace the background" instruction
 *   upscale    nightmareai/real-esrgan (scale 2 or 4)
 */
import type { ProviderCheckResponse } from '../../../api/providers';
import type { ProviderImage, ProviderJob } from '../types';
import { backoff, call, download, flattenMask, jsonOrFail, nearestAspect, ProviderError, sleep, toBlob, toDataUrl, extensionOf, type CallOptions } from './common';
import { modelFor, modelForSlot } from './models';
import { ERASE_PROMPT, SKETCH_INSTRUCTION, styledPrompt, styleOf } from './styles';
import type { CloudAdapter, CloudContext } from './types';

const BASE = 'https://api.replicate.com/v1';
const NAME = 'Replicate';
/** Files above this size are uploaded rather than sent inline. */
const INLINE_LIMIT = 700 * 1024;
const FLUX_ASPECTS = ['21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16', '9:21'] as const;
const KONTEXT_ASPECTS = ['21:9', '16:9', '4:3', '3:2', '1:1', '2:3', '3:4', '9:16', '9:21'] as const;
/** Longest a prediction may run before the job gives up (the job runner's own limit is 15 min). */
const PREDICTION_LIMIT_MS = 840_000;

export const REPLICATE_DEFAULTS = {
	fast: 'black-forest-labs/flux-schnell',
	illustration: 'black-forest-labs/flux-dev',
	detail: 'black-forest-labs/flux-1.1-pro',
	multimodal: 'google/nano-banana-3',
	references: 'black-forest-labs/flux-2-pro',
	img2img: 'black-forest-labs/flux-dev',
	inpaint: 'black-forest-labs/flux-fill-pro',
	erase: 'bria/eraser',
	edit: 'black-forest-labs/flux-kontext-pro',
	bgRemove: 'bria/remove-background',
	bgReplace: 'black-forest-labs/flux-kontext-pro',
	upscale: 'nightmareai/real-esrgan',
	pose: 'lucataco/sdxl-controlnet-openpose',
	sketch: 'black-forest-labs/flux-kontext-pro'
} as const;

/** Models that need a version id: community models have no /models/.../predictions route. */
const COMMUNITY = new Set(['lucataco/sdxl-controlnet-openpose']);

interface Prediction {
	id?: string;
	status?: string;
	output?: unknown;
	error?: unknown;
	logs?: string;
	urls?: { get?: string; cancel?: string };
}

const versions = new Map<string, { id: string; at: number }>();

function options(ctx: CloudContext, job: ProviderJob, timeoutMs = 60_000): CallOptions {
	return { service: NAME, key: ctx.key, signal: job.signal, fetch: ctx.fetch, timeoutMs };
}

const auth = (key: string) => ({ authorization: `Bearer ${key}` });

/** The latest version id of a model, cached for an hour. */
async function latestVersion(model: string, ctx: CloudContext, job: ProviderJob): Promise<string> {
	const cached = versions.get(model);
	if (cached && Date.now() - cached.at < 3_600_000) return cached.id;
	const opts = options(ctx, job);
	const reply = await jsonOrFail<{ latest_version?: { id?: string } }>(await call(`${BASE}/models/${model}`, { headers: auth(ctx.key) }, opts), opts);
	const id = reply.latest_version?.id;
	if (!id) throw new ProviderError(`${NAME} has no published version of ${model}.`);
	versions.set(model, { id, at: Date.now() });
	return id;
}

/** A picture as a model input: inline when small, uploaded through the files API when large. */
async function fileInput(bytes: Uint8Array, ctx: CloudContext, job: ProviderJob): Promise<string> {
	if (bytes.length <= INLINE_LIMIT) return toDataUrl(bytes);
	const opts = options(ctx, job, 120_000);
	const data = new FormData();
	data.append('content', toBlob(bytes), `input.${extensionOf(bytes)}`);
	const reply = await jsonOrFail<{ urls?: { get?: string } }>(await call(`${BASE}/files`, { method: 'POST', headers: auth(ctx.key), body: data }, opts), opts);
	const url = reply.urls?.get;
	if (!url) throw new ProviderError(`${NAME} did not return a link for the uploaded picture.`);
	return url;
}

/** Parse "45%|####" style sampler logs into a 0–100 number. */
export function progressFromLogs(logs: string | undefined): number | null {
	if (!logs) return null;
	const matches = [...logs.matchAll(/(\d{1,3})%\|/g)];
	if (!matches.length) return null;
	const value = Number(matches[matches.length - 1][1]);
	return Number.isFinite(value) ? Math.min(100, value) : null;
}

function predictionError(prediction: Prediction): string {
	const raw = typeof prediction.error === 'string' ? prediction.error : prediction.error ? JSON.stringify(prediction.error) : '';
	if (/nsfw|safety|flagged|sensitive/i.test(raw)) return `${NAME}'s model blocked this picture with its safety filter. Change the prompt or the image.`;
	return `${NAME}'s model failed${raw ? `: ${raw.slice(0, 300)}` : '.'}`;
}

/** Create a prediction, follow it to the end and return the output URLs. */
async function predict(model: string, input: Record<string, unknown>, ctx: CloudContext, job: ProviderJob): Promise<string[]> {
	const opts = options(ctx, job);
	const headers = { ...auth(ctx.key), 'content-type': 'application/json', prefer: 'wait=5' };
	const [ref, pinned] = model.split(':');
	const body =
		pinned || COMMUNITY.has(ref)
			? JSON.stringify({ version: pinned ?? (await latestVersion(ref, ctx, job)), input })
			: JSON.stringify({ input });
	const url = pinned || COMMUNITY.has(ref) ? `${BASE}/predictions` : `${BASE}/models/${ref}/predictions`;
	let prediction = await jsonOrFail<Prediction>(await call(url, { method: 'POST', headers, body }, opts), opts);

	const stop = () => {
		if (prediction.id) void call(`${BASE}/predictions/${prediction.id}/cancel`, { method: 'POST', headers: auth(ctx.key) }, { ...opts, signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
	};
	// The job may have been stopped while the prediction was being created.
	if (job.signal.aborted) stop();
	else job.signal.addEventListener('abort', stop, { once: true });
	try {
		const deadline = Date.now() + PREDICTION_LIMIT_MS;
		for (let attempt = 0; ; attempt++) {
			const status = prediction.status ?? 'starting';
			if (status === 'succeeded') break;
			if (status === 'failed') throw new ProviderError(predictionError(prediction));
			if (status === 'canceled' || status === 'aborted') throw new ProviderError(`${NAME} cancelled the prediction.`);
			if (status === 'starting') ctx.emit({ queuePosition: 0 });
			else ctx.emit({ progress: progressFromLogs(prediction.logs) ?? Math.min(90, 5 + attempt * 4) });
			if (Date.now() > deadline) {
				stop();
				throw new ProviderError(`${NAME} did not finish in time. The prediction was cancelled.`);
			}
			await sleep(backoff(attempt), job.signal);
			const next = prediction.urls?.get ?? `${BASE}/predictions/${prediction.id}`;
			prediction = await jsonOrFail<Prediction>(await call(next, { headers: auth(ctx.key) }, opts), opts);
		}
	} finally {
		job.signal.removeEventListener('abort', stop);
	}

	const output = prediction.output;
	const urls = (Array.isArray(output) ? output : [output]).filter((item): item is string => typeof item === 'string' && item.length > 0);
	if (!urls.length) throw new ProviderError(`${NAME} finished without a picture.`);
	return urls;
}

async function fetchAll(urls: string[], ctx: CloudContext, job: ProviderJob, firstSeed: number): Promise<ProviderImage[]> {
	const out: ProviderImage[] = [];
	for (const [i, url] of urls.entries()) out.push({ bytes: await download(url, options(ctx, job, 120_000)), seed: (firstSeed + i) >>> 0 });
	return out;
}

/** One prediction per picture, for models that return a single image. */
async function each(job: ProviderJob, ctx: CloudContext, model: string, input: (seed: number) => Record<string, unknown>): Promise<ProviderImage[]> {
	const out: ProviderImage[] = [];
	for (let i = 0; i < job.count; i++) {
		const seed = (job.seed + i) >>> 0;
		const urls = await predict(model, input(seed), ctx, job);
		out.push(...(await fetchAll(urls.slice(0, 1), ctx, job, seed)));
	}
	return out;
}

function requireSource(job: ProviderJob): Uint8Array {
	if (!job.source) throw new ProviderError('This job needs a source picture.');
	return job.source;
}

/** Replicate seeds are signed 32-bit in some models; keep them in range. */
const seedOf = (seed: number) => seed % 2_147_483_647;

/** Text to image: model by catalogue style, with reference pictures when the user gave some. */
async function textToImage(job: ProviderJob, ctx: CloudContext): Promise<ProviderImage[]> {
	const prompt = styledPrompt(job.prompt, job.model);
	const aspect = nearestAspect(job.width, job.height, FLUX_ASPECTS);
	const style = styleOf(job.model);

	if (job.references.length) {
		const multimodal = job.family === 'gpt' || job.family === 'nano-banana';
		const model = multimodal ? modelForSlot('replicate', 'multimodal', REPLICATE_DEFAULTS.multimodal) : modelForSlot('replicate', 'references', REPLICATE_DEFAULTS.references);
		const refs = await Promise.all(job.references.slice(0, 8).map((bytes) => fileInput(bytes, ctx, job)));
		const input = multimodal
			? () => ({ prompt: `${prompt}\nUse the pictures as references for the characters' looks.`, image_input: refs, aspect_ratio: aspect, output_format: 'png' })
			: (seed: number) => ({ prompt, input_images: refs, aspect_ratio: aspect, seed: seedOf(seed), output_format: 'png', safety_tolerance: 2 });
		return each(job, ctx, model, input);
	}

	if (job.family === 'gpt' || job.family === 'nano-banana') {
		const model = modelForSlot('replicate', 'multimodal', REPLICATE_DEFAULTS.multimodal);
		return each(job, ctx, model, () => ({ prompt, aspect_ratio: aspect, output_format: 'png' }));
	}
	if (job.family === 'flux' && !style.fast) {
		const model = modelForSlot('replicate', 'detail', REPLICATE_DEFAULTS.detail);
		return each(job, ctx, model, (seed) => ({ prompt, aspect_ratio: aspect, seed: seedOf(seed), output_format: 'png', safety_tolerance: 2 }));
	}
	// flux-schnell and flux-dev draw up to 4 pictures in one prediction.
	const fast = style.fast;
	const model = modelFor('replicate', 'txt2img', job.model, fast ? REPLICATE_DEFAULTS.fast : REPLICATE_DEFAULTS.illustration);
	const urls = await predict(
		model,
		{
			prompt,
			aspect_ratio: aspect,
			num_outputs: job.count,
			seed: seedOf(job.seed),
			output_format: 'png',
			...(fast ? { num_inference_steps: Math.min(4, Math.max(1, job.steps)) } : { num_inference_steps: Math.min(50, Math.max(1, job.steps)), guidance: Math.min(10, Math.max(0, job.guidance)) })
		},
		ctx,
		job
	);
	return fetchAll(urls, ctx, job, job.seed);
}

/** An instruction edit with flux-kontext-pro (or nano-banana-3 with reference pictures). */
async function instructionEdit(job: ProviderJob, ctx: CloudContext, image: Uint8Array, instruction: string, workflow: 'edit' | 'bgReplace' | 'sketch'): Promise<ProviderImage[]> {
	const input = await fileInput(image, ctx, job);
	if (job.references.length && workflow !== 'bgReplace') {
		const model = modelForSlot('replicate', 'multimodal', REPLICATE_DEFAULTS.multimodal);
		const refs = await Promise.all(job.references.slice(0, 8).map((bytes) => fileInput(bytes, ctx, job)));
		return each(job, ctx, model, () => ({ prompt: `${instruction}\nThe first picture is the one to change; the others show what the characters look like.`, image_input: [input, ...refs], output_format: 'png' }));
	}
	const model = modelFor('replicate', workflow, job.model, REPLICATE_DEFAULTS[workflow]);
	const aspect = workflow === 'sketch' ? nearestAspect(job.width, job.height, KONTEXT_ASPECTS) : 'match_input_image';
	return each(job, ctx, model, (seed) => ({ prompt: instruction, input_image: input, aspect_ratio: aspect, seed: seedOf(seed), output_format: 'png', safety_tolerance: 2 }));
}

export const replicateAdapter: CloudAdapter = {
	id: 'replicate',
	name: NAME,

	async run(job, ctx) {
		switch (ctx.workflow) {
			case 'txt2img':
				return textToImage(job, ctx);
			case 'pose': {
				if (!job.control) throw new ProviderError('This job needs a pose picture.');
				const model = modelFor('replicate', 'pose', job.model, REPLICATE_DEFAULTS.pose);
				const image = await fileInput(job.control, ctx, job);
				const prompt = `${styledPrompt(job.prompt, job.model)}, one character, full figure`;
				return each(job, ctx, model, (seed) => ({
					image,
					prompt,
					negative_prompt: job.negativePrompt || 'extra limbs, missing limbs, deformed hands, blurry',
					num_inference_steps: Math.min(50, Math.max(10, job.steps)),
					guidance_scale: Math.min(15, Math.max(1, job.guidance)),
					seed: seedOf(seed)
				}));
			}
			case 'sketch': {
				if (!job.control) throw new ProviderError('This job needs a sketch.');
				return instructionEdit(job, ctx, job.control, `${styledPrompt(job.prompt, job.model)}\n${SKETCH_INSTRUCTION}`, 'sketch');
			}
			case 'img2img': {
				const model = modelFor('replicate', 'img2img', job.model, REPLICATE_DEFAULTS.img2img);
				const image = await fileInput(requireSource(job), ctx, job);
				const urls = await predict(
					model,
					{
						prompt: styledPrompt(job.prompt, job.model),
						image,
						prompt_strength: Math.min(1, Math.max(0, job.strength ?? 0.75)),
						num_outputs: job.count,
						num_inference_steps: Math.min(50, Math.max(1, job.steps)),
						guidance: Math.min(10, Math.max(0, job.guidance)),
						seed: seedOf(job.seed),
						output_format: 'png'
					},
					ctx,
					job
				);
				return fetchAll(urls, ctx, job, job.seed);
			}
			case 'inpaint': {
				if (!job.mask) throw new ProviderError('Inpainting needs a mask.');
				const model = modelFor('replicate', 'inpaint', job.model, REPLICATE_DEFAULTS.inpaint);
				const image = await fileInput(requireSource(job), ctx, job);
				const mask = await fileInput(await flattenMask(job.mask, NAME), ctx, job);
				const prompt = styledPrompt(job.prompt, job.model) || 'continue the scene';
				return each(job, ctx, model, (seed) => ({ prompt, image, mask, seed: seedOf(seed), output_format: 'png', safety_tolerance: 2 }));
			}
			case 'erase': {
				if (!job.mask) throw new ProviderError('Erasing needs a mask.');
				const model = modelFor('replicate', 'erase', null, REPLICATE_DEFAULTS.erase);
				const image = await fileInput(requireSource(job), ctx, job);
				const mask = await fileInput(await flattenMask(job.mask, NAME), ctx, job);
				const input: Record<string, unknown> = model.startsWith('bria/') ? { image, mask } : { image, mask, prompt: ERASE_PROMPT, output_format: 'png' };
				return fetchAll((await predict(model, input, ctx, job)).slice(0, 1), ctx, job, job.seed);
			}
			case 'edit':
				return instructionEdit(job, ctx, requireSource(job), job.prompt, 'edit');
			case 'bgRemove': {
				const model = modelFor('replicate', 'bgRemove', null, REPLICATE_DEFAULTS.bgRemove);
				const image = await fileInput(requireSource(job), ctx, job);
				return fetchAll((await predict(model, { image }, ctx, job)).slice(0, 1), ctx, job, job.seed);
			}
			case 'bgReplace':
				return instructionEdit(
					{ ...job, count: 1 },
					ctx,
					requireSource(job),
					`Replace the background with: ${job.prompt || 'a simple clean background'}. Keep the main subject, its pose and its colours exactly as they are.`,
					'bgReplace'
				);
			case 'upscale': {
				const model = modelFor('replicate', 'upscale', null, REPLICATE_DEFAULTS.upscale);
				const image = await fileInput(requireSource(job), ctx, job);
				const scale = job.scale ?? 2;
				const input = model.startsWith('topazlabs/') ? { image, upscale_factor: `${scale}x`, output_format: 'png' } : { image, scale };
				return fetchAll((await predict(model, input, ctx, job)).slice(0, 1), ctx, job, job.seed);
			}
		}
	},

	async check(key, signal, doFetch): Promise<ProviderCheckResponse> {
		const opts = { service: NAME, key, signal, fetch: doFetch, timeoutMs: 15_000 };
		const reply = await jsonOrFail<{ username?: string }>(await call(`${BASE}/account`, { headers: auth(key) }, opts), opts);
		return { ok: true, message: reply.username ? `Key works. Signed in as ${reply.username}.` : 'Key works.' };
	}
};
