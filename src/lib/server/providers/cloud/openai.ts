/**
 * OpenAI Images API (https://developers.openai.com/api/reference/resources/images) with GPT Image.
 * Default model: gpt-image-2.5-sunburst (gpt-image-1 was shut down on 2026-10-23). Override with
 * OMC_MODEL_OPENAI_TXT2IMG, OMC_MODEL_OPENAI_EDIT and so on.
 *
 * Auth: `Authorization: Bearer sk-...`. GPT Image always answers with base64 (`data[].b64_json`).
 *   POST /v1/images/generations   JSON: model, prompt, n, size, quality, output_format
 *   POST /v1/images/edits         multipart: model, image[] (several), mask, prompt, n, size,
 *                                 quality. The mask is a PNG whose transparent pixels mark where
 *                                 the model may paint (same size as the image, under 4 MB),
 *                                 applied to the first image. Masking is prompt-guided: the edit
 *                                 may spill a little past the mask.
 * GPT Image 2 and later take any size with sides divisible by 16, aspect 1:3 to 3:1, up to
 * 3840x2160; older models take 1024x1024, 1536x1024 or 1024x1536.
 *
 * Workflow → call
 *   txt2img     generations (reference pictures → edits with the references as images)
 *   pose/sketch edits: the control picture plus references, with an instruction to follow it
 *   img2img     edits: the source as the image, the prompt as the instruction
 *   edit        edits: the source plus references
 *   inpaint     edits: the source with an alpha mask
 *   erase       edits: the source with an alpha mask and a "fill with background" prompt
 *   bgReplace   edits: the source with an instruction to replace the background
 * Not offered: upscale, background removal (no matching model).
 */
import type { ProviderCheckResponse } from '../../../api/providers';
import type { ProviderImage, ProviderJob } from '../types';
import { call, fromBase64, jsonOrFail, maskToAlpha, nearestSize, ProviderError, toBlob, type CallOptions } from './common';
import { env } from '../../env';
import { modelFor } from './models';
import { ERASE_PROMPT, POSE_INSTRUCTION, SKETCH_INSTRUCTION, styledPrompt } from './styles';
import type { CloudAdapter, CloudContext } from './types';

const BASE = 'https://api.openai.com/v1';
const NAME = 'OpenAI';
const SIZES = ['1024x1024', '1536x1024', '1024x1536'] as const;
export const DEFAULT_OPENAI_MODEL = 'gpt-image-2.5-sunburst';
/** GPT Image accepts up to 16 input images on an edit. */
const MAX_INPUT_IMAGES = 16;
const MAX_PROMPT = 32_000;

interface ImagesReply {
	data?: Array<{ b64_json?: string }>;
}

function options(ctx: CloudContext, job: ProviderJob): CallOptions {
	// GPT Image at high quality can take a couple of minutes.
	return { service: NAME, key: ctx.key, signal: job.signal, fetch: ctx.fetch, timeoutMs: 300_000 };
}

/** Quality by catalogue model: fast models draw at medium, the rest at high. OMC_OPENAI_QUALITY overrides. */
function qualityFor(job: ProviderJob): string {
	return env('OMC_OPENAI_QUALITY') ?? (job.model === 'omc-sketchbook' || job.model === 'omc-flux-fast' ? 'medium' : 'high');
}

function images(reply: ImagesReply, job: ProviderJob): ProviderImage[] {
	const out: ProviderImage[] = [];
	for (const [i, item] of (reply.data ?? []).entries()) {
		if (item.b64_json) out.push({ bytes: fromBase64(item.b64_json, NAME), seed: (job.seed + i) >>> 0 });
	}
	if (!out.length) throw new ProviderError(`${NAME} returned no images.`);
	return out;
}

/** Free sizes for GPT Image 2+, the three fixed ones for older models. */
export function sizeFor(model: string, width: number, height: number): string {
	const generation = Number(/^gpt-image-(\d+)/.exec(model)?.[1] ?? 0);
	if (generation < 2) return nearestSize(width, height, SIZES);
	// Aspect 1:3 to 3:1, at least about 1 MP, at most 3840x2160, sides divisible by 16.
	const ratio = Math.min(3, Math.max(1 / 3, width / height));
	let w = Math.sqrt(Math.max(width * height, 1024 * 1024) * ratio);
	let h = w / ratio;
	const shrink = Math.min(1, 3840 / Math.max(w, h), 2160 / Math.min(w, h), Math.sqrt((3840 * 2160) / (w * h)));
	w *= shrink;
	h *= shrink;
	const snap = (v: number) => Math.max(256, Math.floor(v / 16) * 16);
	let sw = snap(w);
	let sh = snap(h);
	// Snapping can push a 3:1 picture just past the limit: trim the long side.
	if (sw > sh * 3) sw = Math.floor((sh * 3) / 16) * 16;
	if (sh > sw * 3) sh = Math.floor((sw * 3) / 16) * 16;
	return `${sw}x${sh}`;
}

async function generate(job: ProviderJob, ctx: CloudContext, prompt: string): Promise<ProviderImage[]> {
	const opts = options(ctx, job);
	const model = modelFor('openai', 'txt2img', job.model, DEFAULT_OPENAI_MODEL);
	const response = await call(
		`${BASE}/images/generations`,
		{
			method: 'POST',
			headers: { authorization: `Bearer ${ctx.key}`, 'content-type': 'application/json' },
			body: JSON.stringify({
				model,
				prompt: prompt.slice(0, MAX_PROMPT),
				n: job.count,
				size: sizeFor(model, job.width, job.height),
				quality: qualityFor(job),
				output_format: 'png'
			})
		},
		opts
	);
	return images(await jsonOrFail<ImagesReply>(response, opts), job);
}

async function edit(job: ProviderJob, ctx: CloudContext, prompt: string, pictures: Uint8Array[], mask?: Uint8Array): Promise<ProviderImage[]> {
	const opts = options(ctx, job);
	const data = new FormData();
	const model = modelFor('openai', ctx.workflow, job.model, DEFAULT_OPENAI_MODEL);
	data.append('model', model);
	data.append('prompt', prompt.slice(0, MAX_PROMPT));
	data.append('n', String(job.count));
	data.append('size', sizeFor(model, job.width, job.height));
	data.append('quality', qualityFor(job));
	// Keeps faces and details of the inputs. Only gpt-image-1.5 takes it; later models always do.
	if (model.startsWith('gpt-image-1.5')) data.append('input_fidelity', 'high');
	for (const [i, bytes] of pictures.slice(0, MAX_INPUT_IMAGES).entries()) data.append('image[]', toBlob(bytes), `image-${i}.png`);
	if (mask) data.append('mask', new Blob([new Uint8Array(mask)], { type: 'image/png' }), 'mask.png');
	const response = await call(`${BASE}/images/edits`, { method: 'POST', headers: { authorization: `Bearer ${ctx.key}` }, body: data }, opts);
	return images(await jsonOrFail<ImagesReply>(response, opts), job);
}

function requireSource(job: ProviderJob): Uint8Array {
	if (!job.source) throw new ProviderError('This job needs a source picture.');
	return job.source;
}

export const openaiAdapter: CloudAdapter = {
	id: 'openai',
	name: NAME,

	async run(job, ctx) {
		ctx.emit({ progress: 5 });
		const prompt = styledPrompt(job.prompt, job.model);
		const refs = job.references;
		switch (ctx.workflow) {
			case 'txt2img':
				if (refs.length) return edit(job, ctx, `${prompt}\nUse the pictures as references for the characters' looks.`, refs);
				return generate(job, ctx, prompt);
			case 'pose':
			case 'sketch': {
				if (!job.control) throw new ProviderError('This job needs a control picture.');
				const instruction = ctx.workflow === 'pose' ? POSE_INSTRUCTION : SKETCH_INSTRUCTION;
				const refNote = refs.length ? ' The other pictures show what the characters look like.' : '';
				return edit(job, ctx, `${prompt}\n${instruction}${refNote}`, [job.control, ...refs]);
			}
			case 'img2img': {
				// No strength value: describe how much may change.
				const strength = job.strength ?? 0.75;
				const amount = strength < 0.35 ? 'Change it only slightly' : strength < 0.7 ? 'Keep the composition and redraw the details' : 'Redraw it freely, keeping only the general idea';
				return edit(job, ctx, `${prompt}\n${amount}.`, [requireSource(job), ...refs]);
			}
			case 'edit':
				return edit(job, ctx, job.prompt, [requireSource(job), ...refs]);
			case 'inpaint': {
				if (!job.mask) throw new ProviderError('Inpainting needs a mask.');
				const mask = await maskToAlpha(job.mask, NAME);
				return edit(job, ctx, `${prompt}\nOnly change the masked area and blend it with the rest.`, [requireSource(job)], mask);
			}
			case 'erase': {
				if (!job.mask) throw new ProviderError('Erasing needs a mask.');
				const mask = await maskToAlpha(job.mask, NAME);
				return edit({ ...job, count: 1 }, ctx, `Remove what is in the masked area: ${ERASE_PROMPT}.`, [requireSource(job)], mask);
			}
			case 'bgReplace':
				return edit({ ...job, count: 1 }, ctx, `Replace the background with: ${job.prompt || 'a simple clean background'}. Keep the main subject exactly as it is.`, [requireSource(job)]);
			default:
				throw new ProviderError(`${NAME} cannot do this.`);
		}
	},

	async check(key, signal, doFetch): Promise<ProviderCheckResponse> {
		const opts = { service: NAME, key, signal, fetch: doFetch, timeoutMs: 15_000 };
		const model = modelFor('openai', 'txt2img', null, DEFAULT_OPENAI_MODEL);
		const response = await call(`${BASE}/models/${encodeURIComponent(model)}`, { headers: { authorization: `Bearer ${key}` } }, opts);
		if (response.status === 404) {
			return { ok: true, message: `Key works, but this account cannot use ${model} yet. OpenAI may ask you to verify your organisation first.` };
		}
		await jsonOrFail(response, opts);
		return { ok: true, message: `Key works and ${model} is available.` };
	}
};
