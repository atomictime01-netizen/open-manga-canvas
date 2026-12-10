/**
 * The cloud adapters against a fake service: request shapes, polling, cancelling, downloads,
 * error messages and key redaction. No network.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { decodePng, encodePngSync } from '../../png';
import type { ProviderJob, ProviderUpdate } from '../types';
import { checkKey, createCloudProvider } from './index';
import { invertMask, maskToAlpha, nearestAspect, redact } from './common';
import { sizeFor } from './openai';

/* ---------- fixtures ---------- */

function png(width = 8, height = 8, value = 200): Uint8Array {
	const rgba = new Uint8Array(width * height * 4).fill(value);
	for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
	return encodePngSync(rgba, width, height);
}
/** Left half white (repaint), right half black (keep). */
function halfMask(): Uint8Array {
	const w = 4;
	const h = 2;
	const rgba = new Uint8Array(w * h * 4);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const i = (y * w + x) * 4;
			const v = x < 2 ? 255 : 0;
			rgba[i] = rgba[i + 1] = rgba[i + 2] = v;
			rgba[i + 3] = 255;
		}
	return encodePngSync(rgba, w, h);
}
const PICTURE = png();
const B64 = Buffer.from(PICTURE).toString('base64');

function job(overrides: Partial<ProviderJob> = {}): ProviderJob {
	return {
		id: 'job-1',
		op: 'txt2img',
		model: 'omc-flux-fast',
		family: 'flux',
		prompt: 'a cat on a roof',
		negativePrompt: '',
		width: 1024,
		height: 768,
		steps: 4,
		guidance: 1,
		seed: 42,
		count: 1,
		loras: [],
		references: [],
		signal: new AbortController().signal,
		...overrides
	};
}

interface Call {
	url: string;
	method: string;
	headers: Record<string, string>;
	body: unknown;
}

/** A fake fetch: each handler answers the first request whose URL contains its key. */
function fakeService(handlers: Array<[match: string | RegExp, answer: (call: Call) => Response | Promise<Response>]>) {
	const calls: Call[] = [];
	const doFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
		const url = String(input);
		const headers = Object.fromEntries(new Headers(init.headers).entries());
		let body: unknown = init.body;
		if (typeof init.body === 'string') {
			try {
				body = JSON.parse(init.body);
			} catch {
				body = init.body;
			}
		}
		const call: Call = { url, method: init.method ?? 'GET', headers, body };
		calls.push(call);
		const handler = handlers.find(([match]) => (typeof match === 'string' ? url.includes(match) : match.test(url)));
		if (!handler) return new Response(JSON.stringify({ detail: `no fake for ${url}` }), { status: 599 });
		return handler[1](call);
	}) as typeof fetch;
	return { calls, doFetch };
}

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
	new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });
const image = () => new Response(new Uint8Array(PICTURE), { status: 200, headers: { 'content-type': 'image/png' } });

async function run(provider: 'replicate' | 'fal' | 'stability' | 'openai', j: ProviderJob, doFetch: typeof fetch, key = 'secret-key-123456') {
	const updates: ProviderUpdate[] = [];
	const images = await createCloudProvider(provider, key, doFetch).generate(j, (u) => updates.push(u));
	return { images, updates };
}

const ENV = ['OMC_MODEL_REPLICATE_TXT2IMG', 'OMC_MODEL_FAL_INPAINT'];
afterEach(() => {
	for (const name of ENV) delete process.env[name];
});

/* ---------- helpers ---------- */

describe('helpers', () => {
	it('picks the nearest aspect ratio', () => {
		expect(nearestAspect(1024, 768, ['1:1', '4:3', '16:9'])).toBe('4:3');
		expect(nearestAspect(600, 1400, ['1:1', '9:16', '2:3'])).toBe('9:16');
	});

	it('removes keys from messages', () => {
		expect(redact('bad token r8_AbCdEf123456 here')).toBe('bad token [key] here');
		expect(redact('Key my-own-secret-value was refused', 'my-own-secret-value')).toBe('Key [key] was refused');
	});

	it('turns the white-means-repaint mask into OpenAI transparency and back to black/white', async () => {
		const alpha = decodePng(await maskToAlpha(halfMask(), 'test'));
		expect(alpha.data[3]).toBe(0); // white → transparent: may paint
		expect(alpha.data[3 * 4 + 3]).toBe(255); // black → opaque: keep
		const inverted = decodePng(await invertMask(halfMask(), 'test'));
		expect(inverted.data[0]).toBe(0);
		expect(inverted.data[3 * 4]).toBe(255);
	});

	it('sizes GPT Image 2 pictures on 16 px steps and older models to the three fixed sizes', () => {
		expect(sizeFor('gpt-image-1.5', 1024, 768)).toBe('1536x1024');
		const [w, h] = sizeFor('gpt-image-2.5-sunburst', 1024, 768).split('x').map(Number);
		expect(w % 16).toBe(0);
		expect(h % 16).toBe(0);
		expect(w / h).toBeCloseTo(4 / 3, 1);
		const [tallW, tallH] = sizeFor('gpt-image-2.5-sunburst', 256, 2048).split('x').map(Number);
		expect(tallH / tallW).toBeLessThanOrEqual(3.01);
	});
});

/* ---------- Replicate ---------- */

describe('Replicate', () => {
	it('runs text to image on flux-schnell, follows the prediction and downloads every output', async () => {
		let polls = 0;
		const { calls, doFetch } = fakeService([
			['/models/black-forest-labs/flux-schnell/predictions', () => json({ id: 'p1', status: 'starting', urls: { get: 'https://api.replicate.com/v1/predictions/p1' } }, 201)],
			[
				'/predictions/p1',
				() =>
					++polls < 2
						? json({ id: 'p1', status: 'processing', logs: ' 50%|#####     | 2/4' })
						: json({ id: 'p1', status: 'succeeded', output: ['https://replicate.delivery/a.png', 'https://replicate.delivery/b.png'] })
			],
			['replicate.delivery', image]
		]);
		const { images, updates } = await run('replicate', job({ count: 2 }), doFetch);
		expect(images).toHaveLength(2);
		expect(images.map((i) => i.seed)).toEqual([42, 43]);
		const create = calls[0];
		expect(create.headers.authorization).toBe('Bearer secret-key-123456');
		expect(create.body).toMatchObject({ input: { aspect_ratio: '4:3', num_outputs: 2, seed: 42, output_format: 'png' } });
		expect((create.body as { input: { prompt: string } }).input.prompt).toMatch(/^a cat on a roof\. comic illustration/);
		expect(updates).toContainEqual({ progress: 50 });
	});

	it('looks up the latest version of the community openpose model for pose to character', async () => {
		const { calls, doFetch } = fakeService([
			[/\/v1\/models\/lucataco\/sdxl-controlnet-openpose$/, () => json({ latest_version: { id: 'v123' } })],
			[/\/v1\/predictions$/, () => json({ id: 'p2', status: 'succeeded', output: 'https://replicate.delivery/pose.png' })],
			['replicate.delivery', image]
		]);
		const { images } = await run('replicate', job({ model: 'omc-anime-xl', family: 'sdxl', control: PICTURE, controlType: 'pose', steps: 28, guidance: 6 }), doFetch);
		expect(images).toHaveLength(1);
		const create = calls.find((c) => c.url.endsWith('/v1/predictions'))!;
		expect(create.body).toMatchObject({ version: 'v123', input: { seed: 42, guidance_scale: 6, num_inference_steps: 28 } });
		expect((create.body as { input: { image: string } }).input.image).toMatch(/^data:image\/png;base64,/);
	});

	it('sends inpaint to flux-fill-pro with the source and the mask', async () => {
		const { calls, doFetch } = fakeService([
			['/models/black-forest-labs/flux-fill-pro/predictions', () => json({ id: 'p3', status: 'succeeded', output: 'https://replicate.delivery/fill.png' })],
			['replicate.delivery', image]
		]);
		await run('replicate', job({ op: 'inpaint', source: PICTURE, mask: halfMask(), strength: 1 }), doFetch);
		const input = (calls[0].body as { input: Record<string, string> }).input;
		expect(input.image).toMatch(/^data:image\/png/);
		expect(input.mask).toMatch(/^data:image\/png/);
	});

	it('uses the model named in the environment', async () => {
		process.env.OMC_MODEL_REPLICATE_TXT2IMG = 'someone/my-model';
		const { calls, doFetch } = fakeService([
			['/models/someone/my-model/predictions', () => json({ id: 'p4', status: 'succeeded', output: ['https://replicate.delivery/x.png'] })],
			['replicate.delivery', image]
		]);
		await run('replicate', job(), doFetch);
		expect(calls[0].url).toContain('/models/someone/my-model/predictions');
	});

	it('explains a refused key without repeating it', async () => {
		const { doFetch } = fakeService([['/predictions', () => json({ detail: 'Invalid token secret-key-123456' }, 401)]]);
		const failure = run('replicate', job(), doFetch);
		await expect(failure).rejects.toThrow(/did not accept the API key/);
		await expect(failure).rejects.not.toThrow(/secret-key-123456/);
	});

	it('reports a failed prediction and a safety block in plain words', async () => {
		const { doFetch } = fakeService([['/predictions', () => json({ id: 'p5', status: 'failed', error: 'NSFW content detected' })]]);
		await expect(run('replicate', job(), doFetch)).rejects.toThrow(/safety filter/);
	});

	it('cancels the prediction when the job is stopped', async () => {
		const controller = new AbortController();
		const { calls, doFetch } = fakeService([
			['/cancel', () => json({})],
			[
				'/predictions',
				() => {
					controller.abort(new Error('stopped'));
					return json({ id: 'p6', status: 'processing', urls: { get: 'https://api.replicate.com/v1/predictions/p6' } });
				}
			]
		]);
		await expect(run('replicate', job({ signal: controller.signal }), doFetch)).rejects.toThrow();
		await new Promise((r) => setTimeout(r, 0));
		expect(calls.some((c) => c.url.endsWith('/predictions/p6/cancel') && c.method === 'POST')).toBe(true);
	});

	it('checks a key against the account route', async () => {
		const { doFetch } = fakeService([['/v1/account', () => json({ username: 'inkpot' })]]);
		await expect(checkKey('replicate', 'r8_abcdefgh', undefined, doFetch)).resolves.toEqual({ ok: true, message: 'Key works. Signed in as inkpot.' });
		const refused = fakeService([['/v1/account', () => json({ detail: 'Unauthenticated' }, 401)]]);
		const result = await checkKey('replicate', 'r8_abcdefgh', undefined, refused.doFetch);
		expect(result.ok).toBe(false);
		expect(result.message).toMatch(/did not accept the API key/);
	});
});

/* ---------- fal.ai ---------- */

describe('fal.ai', () => {
	it('queues a pose job on the z-image controlnet and follows the returned URLs', async () => {
		let polls = 0;
		const { calls, doFetch } = fakeService([
			[
				/queue\.fal\.run\/fal-ai\/z-image\/turbo\/controlnet$/,
				() =>
					json({
						request_id: 'r1',
						status_url: 'https://queue.fal.run/fal-ai/z-image/requests/r1/status',
						response_url: 'https://queue.fal.run/fal-ai/z-image/requests/r1',
						cancel_url: 'https://queue.fal.run/fal-ai/z-image/requests/r1/cancel'
					})
			],
			['/requests/r1/status', () => (++polls < 2 ? json({ status: 'IN_QUEUE', queue_position: 3 }) : json({ status: 'COMPLETED' }))],
			[/\/requests\/r1$/, () => json({ images: [{ url: 'https://v3b.fal.media/files/out.png' }], seed: 7 })],
			['fal.media', image]
		]);
		const { images, updates } = await run('fal', job({ control: PICTURE, controlType: 'pose' }), doFetch);
		expect(images).toEqual([{ bytes: expect.any(Uint8Array), seed: 7 }]);
		expect(calls[0].headers.authorization).toBe('Key secret-key-123456');
		expect(calls[0].headers['x-fal-store-io']).toBe('0');
		expect(calls[0].body).toMatchObject({ preprocess: 'none', image_size: { width: 1024, height: 768 }, num_images: 1, seed: 42 });
		expect(updates).toContainEqual({ queuePosition: 3 });
	});

	it('reports a request that completed with an error', async () => {
		const { doFetch } = fakeService([
			[/queue\.fal\.run\/fal-ai\/flux\/schnell$/, () => json({ request_id: 'r2' })],
			['/requests/r2/status', () => json({ status: 'COMPLETED', error: 'Image could not be generated' })]
		]);
		await expect(run('fal', job(), doFetch)).rejects.toThrow(/fal\.ai's model failed: Image could not be generated/);
	});

	it('reads 422 validation details', async () => {
		const { doFetch } = fakeService([['queue.fal.run', () => json({ detail: [{ loc: ['body', 'strength'], msg: 'must be at most 1', type: 'value_error' }] }, 422)]]);
		await expect(run('fal', job({ op: 'img2img', source: PICTURE, strength: 0.5 }), doFetch)).rejects.toThrow(/rejected the request \(must be at most 1\)/);
	});

	it('sends inpaint to the endpoint named in the environment', async () => {
		process.env.OMC_MODEL_FAL_INPAINT = 'fal-ai/custom/fill';
		const { calls, doFetch } = fakeService([
			[/fal-ai\/custom\/fill$/, () => json({ request_id: 'r3' })],
			['/requests/r3/status', () => json({ status: 'COMPLETED' })],
			[/\/requests\/r3$/, () => json({ images: [{ url: 'https://v3b.fal.media/x.png' }] })],
			['fal.media', image]
		]);
		await run('fal', job({ op: 'inpaint', source: PICTURE, mask: halfMask() }), doFetch);
		expect(calls[0].body).toMatchObject({ image_url: expect.stringMatching(/^data:image\/png/), mask_url: expect.stringMatching(/^data:image\/png/) });
	});
});

/* ---------- Stability AI ---------- */

describe('Stability AI', () => {
	it('inpaints with a multipart form and reads the picture bytes', async () => {
		const { calls, doFetch } = fakeService([['/v2beta/stable-image/edit/inpaint', () => new Response(new Uint8Array(PICTURE), { headers: { 'content-type': 'image/png', 'finish-reason': 'SUCCESS', seed: '99' } })]]);
		const { images } = await run('stability', job({ op: 'inpaint', model: 'omc-anime-xl', family: 'sdxl', source: PICTURE, mask: halfMask() }), doFetch);
		expect(images[0].seed).toBe(99);
		const form = calls[0].body as FormData;
		expect(calls[0].headers.accept).toBe('image/*');
		expect(form.get('prompt')).toBe('a cat on a roof');
		expect(form.get('style_preset')).toBe('anime');
		expect(form.get('mask')).toBeInstanceOf(Blob);
		expect(form.get('image')).toBeInstanceOf(Blob);
	});

	it('refuses a picture its content filter blurred', async () => {
		const { doFetch } = fakeService([['/generate/core', () => new Response(new Uint8Array(PICTURE), { headers: { 'finish-reason': 'CONTENT_FILTERED' } })]]);
		await expect(run('stability', job({ model: 'omc-anime-xl', family: 'sdxl' }), doFetch)).rejects.toThrow(/content filter/);
	});

	it('guides pose with the structure control and reports an empty balance', async () => {
		const { calls, doFetch } = fakeService([['/control/structure', () => json({ name: 'payment_required', errors: ['You lack sufficient credits'] }, 402)]]);
		await expect(run('stability', job({ control: PICTURE, controlType: 'pose' }), doFetch)).rejects.toThrow(/no credit left.*sufficient credits/);
		expect(calls[0].url).toContain('/v2beta/stable-image/control/structure');
	});

	it('polls the asynchronous background replacement', async () => {
		let polls = 0;
		const { doFetch } = fakeService([
			['/replace-background-and-relight', () => json({ id: 'gen-1' })],
			['/v2beta/results/gen-1', () => (++polls < 2 ? new Response(null, { status: 202 }) : image())]
		]);
		const { images } = await run('stability', job({ op: 'background', mode: 'replace', source: PICTURE, prompt: 'a beach' }), doFetch);
		expect(images).toHaveLength(1);
		expect(polls).toBe(2);
	});
});

/* ---------- OpenAI ---------- */

describe('OpenAI', () => {
	it('generates with GPT Image and decodes base64', async () => {
		const { calls, doFetch } = fakeService([['/v1/images/generations', () => json({ data: [{ b64_json: B64 }, { b64_json: B64 }] })]]);
		const { images } = await run('openai', job({ model: 'omc-director', family: 'gpt', count: 2 }), doFetch);
		expect(images).toHaveLength(2);
		expect(calls[0].body).toMatchObject({ model: 'gpt-image-2.5-sunburst', n: 2, quality: 'high', output_format: 'png' });
	});

	it('inpaints through edits with the mask turned into transparency', async () => {
		const { calls, doFetch } = fakeService([['/v1/images/edits', () => json({ data: [{ b64_json: B64 }] })]]);
		await run('openai', job({ op: 'inpaint', model: 'omc-director', family: 'gpt', source: PICTURE, mask: halfMask() }), doFetch);
		const form = calls[0].body as FormData;
		expect(form.getAll('image[]')).toHaveLength(1);
		const mask = decodePng(new Uint8Array(await (form.get('mask') as Blob).arrayBuffer()));
		expect(mask.data[3]).toBe(0);
		// input_fidelity is only for gpt-image-1.5.
		expect(form.get('input_fidelity')).toBeNull();
	});

	it('passes the pose skeleton and references as pictures with an instruction', async () => {
		const { calls, doFetch } = fakeService([['/v1/images/edits', () => json({ data: [{ b64_json: B64 }] })]]);
		await run('openai', job({ model: 'omc-director', family: 'gpt', control: PICTURE, controlType: 'pose', references: [PICTURE] }), doFetch);
		const form = calls[0].body as FormData;
		expect(form.getAll('image[]')).toHaveLength(2);
		expect(String(form.get('prompt'))).toMatch(/OpenPose skeleton/);
	});

	it('refuses workflows it has no model for', async () => {
		const { doFetch } = fakeService([]);
		await expect(run('openai', job({ op: 'upscale', source: PICTURE, scale: 2 }), doFetch)).rejects.toThrow(/OpenAI cannot do "Upscale"/);
	});
});
