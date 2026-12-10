/**
 * fal.ai queue API (https://fal.ai/docs/model-apis/model-endpoints/queue).
 *
 * Auth: `Authorization: Key <id>:<secret>`.
 *   Submit:  POST https://queue.fal.run/{endpoint}   → { request_id, status_url, response_url, cancel_url }
 *            The returned URLs are used as given (they drop the endpoint's sub-path).
 *   Status:  GET status_url?logs=1   IN_QUEUE (queue_position) | IN_PROGRESS | COMPLETED.
 *            A failed request is COMPLETED with `error`.
 *   Result:  GET response_url   → { images: [{ url }] } or { image: { url } }
 *   Cancel:  PUT cancel_url   (sent when the job is stopped)
 *   Inputs:  pictures are sent as data: URIs. `X-Fal-Store-IO: 0` asks fal not to keep them.
 *   Errors:  422 { detail: [{ msg }] } for bad input, { detail, error_type } otherwise.
 *
 * Workflow → default endpoint (override with OMC_MODEL_FAL_<WORKFLOW>)
 *   txt2img    fal-ai/flux/schnell (fast styles), fal-ai/flux/dev (others),
 *              fal-ai/flux-2-pro/edit (when reference pictures are sent)
 *   pose       fal-ai/z-image/turbo/controlnet, skeleton as image_url, preprocess "none"
 *   sketch     fal-ai/z-image/turbo/controlnet, sketch as image_url, preprocess "canny"
 *   img2img    fal-ai/flux/dev/image-to-image (strength)
 *   inpaint    fal-ai/flux-pro/v1/fill (mask white = repaint)
 *   erase      fal-ai/bria/eraser
 *   edit       fal-ai/flux-pro/kontext (fal-ai/flux-2-pro/edit with reference pictures)
 *   bgRemove   fal-ai/birefnet/v2
 *   bgReplace  fal-ai/flux-pro/kontext with a "replace the background" instruction
 *   upscale    fal-ai/esrgan (scale 2 or 4)
 */
import type { ProviderCheckResponse } from '../../../api/providers';
import type { ProviderImage, ProviderJob } from '../types';
import { backoff, call, download, flattenMask, jsonOrFail, ProviderError, sleep, toDataUrl, type CallOptions } from './common';
import { modelFor, modelForSlot } from './models';
import { ERASE_PROMPT, SKETCH_INSTRUCTION, styledPrompt, styleOf } from './styles';
import type { CloudAdapter, CloudContext } from './types';

const QUEUE = 'https://queue.fal.run';
const NAME = 'fal.ai';
const LIMIT_MS = 840_000;

export const FAL_DEFAULTS = {
	fast: 'fal-ai/flux/schnell',
	standard: 'fal-ai/flux/dev',
	references: 'fal-ai/flux-2-pro/edit',
	pose: 'fal-ai/z-image/turbo/controlnet',
	sketch: 'fal-ai/z-image/turbo/controlnet',
	img2img: 'fal-ai/flux/dev/image-to-image',
	inpaint: 'fal-ai/flux-pro/v1/fill',
	erase: 'fal-ai/bria/eraser',
	edit: 'fal-ai/flux-pro/kontext',
	bgRemove: 'fal-ai/birefnet/v2',
	bgReplace: 'fal-ai/flux-pro/kontext',
	upscale: 'fal-ai/esrgan'
} as const;

interface Submitted {
	request_id?: string;
	status_url?: string;
	response_url?: string;
	cancel_url?: string;
}
interface Status {
	status?: string;
	queue_position?: number;
	logs?: Array<{ message?: string }> | null;
	error?: unknown;
}
interface FalImage {
	url?: string;
}
interface FalResult {
	images?: FalImage[];
	image?: FalImage;
	seed?: number;
}

function options(ctx: CloudContext, job: ProviderJob, timeoutMs = 60_000): CallOptions {
	return { service: NAME, key: ctx.key, signal: job.signal, fetch: ctx.fetch, timeoutMs };
}

const auth = (key: string) => ({ authorization: `Key ${key}` });

/** Only follow links on fal's own hosts: they carry the key. */
function falUrl(url: string | undefined, fallback: string): string {
	if (!url) return fallback;
	try {
		const host = new URL(url).hostname;
		return host === 'fal.run' || host.endsWith('.fal.run') || host.endsWith('.fal.ai') ? url : fallback;
	} catch {
		return fallback;
	}
}

/** "Rendering 40%", "12/28" or a bare step counter in the logs, as 0–100. */
export function falProgress(logs: Status['logs']): number | null {
	const text = (logs ?? []).map((l) => l.message ?? '').join('\n');
	const percent = [...text.matchAll(/(\d{1,3})%/g)].pop();
	if (percent) return Math.min(100, Number(percent[1]));
	const steps = [...text.matchAll(/(\d+)\s*\/\s*(\d+)/g)].pop();
	if (steps && Number(steps[2]) > 0) return Math.min(100, Math.round((Number(steps[1]) / Number(steps[2])) * 100));
	return null;
}

/** Submit to the queue, follow the request to the end, and return the result body. */
async function runQueued(endpoint: string, input: Record<string, unknown>, ctx: CloudContext, job: ProviderJob): Promise<FalResult> {
	const opts = options(ctx, job);
	const submitted = await jsonOrFail<Submitted>(
		await call(`${QUEUE}/${endpoint}`, { method: 'POST', headers: { ...auth(ctx.key), 'content-type': 'application/json', 'x-fal-store-io': '0' }, body: JSON.stringify(input) }, opts),
		opts
	);
	if (!submitted.request_id) throw new ProviderError(`${NAME} did not return a request id.`);
	const root = `${QUEUE}/${endpoint.split('/').slice(0, 2).join('/')}/requests/${submitted.request_id}`;
	const statusUrl = falUrl(submitted.status_url, `${root}/status`);
	const responseUrl = falUrl(submitted.response_url, root);
	const cancelUrl = falUrl(submitted.cancel_url, `${root}/cancel`);

	const stop = () => void call(cancelUrl, { method: 'PUT', headers: auth(ctx.key) }, { ...opts, signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
	if (job.signal.aborted) stop();
	else job.signal.addEventListener('abort', stop, { once: true });
	try {
		const deadline = Date.now() + LIMIT_MS;
		for (let attempt = 0; ; attempt++) {
			const status = await jsonOrFail<Status>(await call(`${statusUrl}${statusUrl.includes('?') ? '&' : '?'}logs=1`, { headers: auth(ctx.key) }, opts), opts);
			if (status.status === 'COMPLETED') {
				if (status.error) throw new ProviderError(`${NAME}'s model failed: ${String(typeof status.error === 'string' ? status.error : JSON.stringify(status.error)).slice(0, 300)}`);
				break;
			}
			if (status.status === 'IN_QUEUE') ctx.emit({ queuePosition: status.queue_position ?? 0 });
			else ctx.emit({ progress: falProgress(status.logs) ?? Math.min(90, 5 + attempt * 5) });
			if (Date.now() > deadline) {
				stop();
				throw new ProviderError(`${NAME} did not finish in time. The request was cancelled.`);
			}
			await sleep(backoff(attempt, 700, 2500), job.signal);
		}
	} finally {
		job.signal.removeEventListener('abort', stop);
	}
	return jsonOrFail<FalResult>(await call(responseUrl, { headers: auth(ctx.key) }, opts), opts);
}

async function pictures(result: FalResult, ctx: CloudContext, job: ProviderJob, firstSeed: number, limit = Infinity): Promise<ProviderImage[]> {
	const items = (result.images ?? (result.image ? [result.image] : [])).filter((i) => typeof i.url === 'string').slice(0, limit);
	if (!items.length) throw new ProviderError(`${NAME} finished without a picture.`);
	const seed = typeof result.seed === 'number' ? result.seed >>> 0 : firstSeed;
	const out: ProviderImage[] = [];
	for (const [i, item] of items.entries()) out.push({ bytes: await download(item.url!, options(ctx, job, 120_000)), seed: (seed + i) >>> 0 });
	return out;
}

/** fal takes an exact size for most text-to-image models; keep it inside 2048 and on 16 px steps. */
function imageSize(width: number, height: number): { width: number; height: number } {
	const k = Math.min(1, 2048 / Math.max(width, height));
	return { width: Math.max(256, Math.round((width * k) / 16) * 16), height: Math.max(256, Math.round((height * k) / 16) * 16) };
}

const seedOf = (seed: number) => seed % 2_147_483_647;
const count = (job: ProviderJob) => Math.min(4, Math.max(1, job.count));

function requireSource(job: ProviderJob): Uint8Array {
	if (!job.source) throw new ProviderError('This job needs a source picture.');
	return job.source;
}

async function instructionEdit(job: ProviderJob, ctx: CloudContext, image: Uint8Array, instruction: string, workflow: 'edit' | 'bgReplace'): Promise<ProviderImage[]> {
	if (job.references.length && workflow === 'edit') {
		const endpoint = modelForSlot('fal', 'references', FAL_DEFAULTS.references);
		const image_urls = [toDataUrl(image), ...job.references.slice(0, 7).map(toDataUrl)];
		const prompt = `${instruction}\nThe first picture is the one to change; the others show what the characters look like.`;
		return pictures(await runQueued(endpoint, { prompt, image_urls, seed: seedOf(job.seed), output_format: 'png' }, ctx, job), ctx, job, job.seed);
	}
	const endpoint = modelFor('fal', workflow, job.model, FAL_DEFAULTS[workflow]);
	const result = await runQueued(endpoint, { prompt: instruction, image_url: toDataUrl(image), seed: seedOf(job.seed), num_images: workflow === 'bgReplace' ? 1 : count(job), output_format: 'png' }, ctx, job);
	return pictures(result, ctx, job, job.seed);
}

export const falAdapter: CloudAdapter = {
	id: 'fal',
	name: NAME,

	async run(job, ctx) {
		const prompt = styledPrompt(job.prompt, job.model);
		switch (ctx.workflow) {
			case 'txt2img': {
				if (job.references.length) {
					const endpoint = modelForSlot('fal', 'references', FAL_DEFAULTS.references);
					const image_urls = job.references.slice(0, 8).map(toDataUrl);
					const result = await runQueued(endpoint, { prompt: `${prompt}\nUse the pictures as references for the characters' looks.`, image_urls, image_size: imageSize(job.width, job.height), seed: seedOf(job.seed), output_format: 'png' }, ctx, job);
					return pictures(result, ctx, job, job.seed);
				}
				const fast = styleOf(job.model).fast;
				const endpoint = modelFor('fal', 'txt2img', job.model, fast ? FAL_DEFAULTS.fast : FAL_DEFAULTS.standard);
				const result = await runQueued(
					endpoint,
					{
						prompt,
						image_size: imageSize(job.width, job.height),
						num_images: count(job),
						seed: seedOf(job.seed),
						num_inference_steps: fast ? Math.min(12, Math.max(1, job.steps)) : Math.min(50, Math.max(1, job.steps)),
						...(fast ? {} : { guidance_scale: Math.min(20, Math.max(1, job.guidance)) }),
						output_format: 'png',
						enable_safety_checker: true
					},
					ctx,
					job
				);
				return pictures(result, ctx, job, job.seed);
			}
			case 'pose':
			case 'sketch': {
				if (!job.control) throw new ProviderError('This job needs a control picture.');
				const endpoint = modelFor('fal', ctx.workflow, job.model, FAL_DEFAULTS[ctx.workflow]);
				const text = ctx.workflow === 'pose' ? `${prompt}, one character, full figure` : `${prompt}. ${SKETCH_INSTRUCTION}`;
				const result = await runQueued(
					endpoint,
					{
						prompt: text,
						image_url: toDataUrl(job.control),
						// The pose layer is already a skeleton; a sketch is reduced to its edges.
						preprocess: ctx.workflow === 'pose' ? 'none' : 'canny',
						control_scale: ctx.workflow === 'pose' ? 0.8 : 0.7,
						image_size: imageSize(job.width, job.height),
						num_images: count(job),
						seed: seedOf(job.seed),
						output_format: 'png'
					},
					ctx,
					job
				);
				return pictures(result, ctx, job, job.seed);
			}
			case 'img2img': {
				const endpoint = modelFor('fal', 'img2img', job.model, FAL_DEFAULTS.img2img);
				const result = await runQueued(
					endpoint,
					{
						prompt,
						image_url: toDataUrl(requireSource(job)),
						strength: Math.min(1, Math.max(0.01, job.strength ?? 0.75)),
						num_images: count(job),
						num_inference_steps: Math.min(50, Math.max(1, job.steps)),
						guidance_scale: Math.min(20, Math.max(1, job.guidance)),
						seed: seedOf(job.seed),
						output_format: 'png'
					},
					ctx,
					job
				);
				return pictures(result, ctx, job, job.seed);
			}
			case 'inpaint': {
				if (!job.mask) throw new ProviderError('Inpainting needs a mask.');
				const endpoint = modelFor('fal', 'inpaint', job.model, FAL_DEFAULTS.inpaint);
				const result = await runQueued(
					endpoint,
					{
						prompt: prompt || 'continue the scene',
						image_url: toDataUrl(requireSource(job)),
						mask_url: toDataUrl(await flattenMask(job.mask, NAME)),
						num_images: count(job),
						seed: seedOf(job.seed),
						output_format: 'png'
					},
					ctx,
					job
				);
				return pictures(result, ctx, job, job.seed);
			}
			case 'erase': {
				if (!job.mask) throw new ProviderError('Erasing needs a mask.');
				const endpoint = modelFor('fal', 'erase', null, FAL_DEFAULTS.erase);
				const mask_url = toDataUrl(await flattenMask(job.mask, NAME));
				const input = endpoint.includes('bria') ? { image_url: toDataUrl(requireSource(job)), mask_url } : { image_url: toDataUrl(requireSource(job)), mask_url, prompt: ERASE_PROMPT };
				return pictures(await runQueued(endpoint, input, ctx, job), ctx, job, job.seed, 1);
			}
			case 'edit':
				return instructionEdit(job, ctx, requireSource(job), job.prompt, 'edit');
			case 'bgRemove': {
				const endpoint = modelFor('fal', 'bgRemove', null, FAL_DEFAULTS.bgRemove);
				return pictures(await runQueued(endpoint, { image_url: toDataUrl(requireSource(job)), output_format: 'png' }, ctx, job), ctx, job, job.seed, 1);
			}
			case 'bgReplace':
				return instructionEdit(
					job,
					ctx,
					requireSource(job),
					`Replace the background with: ${job.prompt || 'a simple clean background'}. Keep the main subject, its pose and its colours exactly as they are.`,
					'bgReplace'
				);
			case 'upscale': {
				const endpoint = modelFor('fal', 'upscale', null, FAL_DEFAULTS.upscale);
				const factor = job.scale ?? 2;
				const input = endpoint.includes('esrgan') ? { image_url: toDataUrl(requireSource(job)), scale: factor } : { image_url: toDataUrl(requireSource(job)), upscale_factor: factor };
				return pictures(await runQueued(endpoint, input, ctx, job), ctx, job, job.seed, 1);
			}
		}
	},

	async check(key, signal, doFetch): Promise<ProviderCheckResponse> {
		// fal has no account route on the queue API. Ask for the status of a request that does not
		// exist: a refused key answers 401 or 403, an accepted one answers 404 (or 400).
		const opts = { service: NAME, key, signal, fetch: doFetch, timeoutMs: 15_000 };
		const response = await call(`${QUEUE}/fal-ai/flux/requests/00000000-0000-0000-0000-000000000000/status`, { headers: auth(key) }, opts);
		if (response.status === 401 || response.status === 403) {
			await jsonOrFail(response, opts);
		}
		if (response.status >= 500) return { ok: false, message: `${NAME} could not be reached right now (${response.status}). Try again shortly.` };
		return { ok: true, message: 'Key accepted by fal.ai.' };
	}
};

