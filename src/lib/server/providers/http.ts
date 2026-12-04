/**
 * Image provider that forwards each job to an HTTP endpoint you run. Used when
 * OMC_IMAGE_API_URL is set.
 *
 * Request: POST {OMC_IMAGE_API_URL}
 *   headers: content-type: application/json
 *            authorization: Bearer {OMC_IMAGE_API_KEY}     (only when the key is set)
 *   body:
 *   {
 *     "id": "ledger id",                "op": "txt2img" | "img2img" | "inpaint" | "erase"
 *                                              | "upscale" | "edit" | "background",
 *     "model": "omc-anime-xl",         "family": "sdxl" | "flux" | "gpt" | "nano-banana" | null,
 *     "prompt": "...",                  "negativePrompt": "...",
 *     "width": 1024, "height": 1024,    "steps": 28, "guidance": 6,
 *     "seed": 1234, "count": 1,         "loras": [{ "id": "lora-chibi", "weight": 0.8 }],
 *     "strength": 0.6,                  // img2img, inpaint
 *     "scale": 2,                       // upscale
 *     "mode": "remove" | "replace",     // background
 *     "controlType": "pose" | "sketch",
 *     "image": "<base64>" | null,       "mask": "<base64>" | null,
 *     "control": "<base64>" | null,     "references": ["<base64>", ...]
 *   }
 *
 * Reply (200): { "images": [{ "base64": "<PNG, JPEG or WebP bytes>", "seed": 1234 }, ...] }
 * Any other status, or a body of { "error": "message" }, fails the job and refunds the user.
 * The endpoint answers once, when the pictures are ready; there is no progress channel, so
 * the browser sees "in progress" until then.
 */
import { env, envNumber } from '../env';
import type { ImageProvider, ProviderImage, ProviderJob, ProviderUpdate } from './types';

const base64 = (bytes: Uint8Array | undefined) => (bytes ? Buffer.from(bytes).toString('base64') : null);

interface HttpReply {
	images?: Array<{ base64?: unknown; seed?: unknown }>;
	error?: unknown;
}

export class HttpProvider implements ImageProvider {
	readonly name = 'http';

	constructor(
		private readonly url: string,
		private readonly apiKey: string | undefined = env('OMC_IMAGE_API_KEY'),
		private readonly timeoutMs = envNumber('OMC_IMAGE_API_TIMEOUT_MS', 600_000)
	) {}

	async generate(job: ProviderJob, emit: (update: ProviderUpdate) => void): Promise<ProviderImage[]> {
		emit({ queuePosition: 0 });
		emit({ progress: 0 });

		const response = await fetch(this.url, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {})
			},
			body: JSON.stringify({
				id: job.id,
				op: job.op,
				model: job.model,
				family: job.family,
				prompt: job.prompt,
				negativePrompt: job.negativePrompt,
				width: job.width,
				height: job.height,
				steps: job.steps,
				guidance: job.guidance,
				seed: job.seed,
				count: job.count,
				loras: job.loras,
				strength: job.strength,
				scale: job.scale,
				mode: job.mode,
				controlType: job.controlType,
				image: base64(job.source),
				mask: base64(job.mask),
				control: base64(job.control),
				references: job.references.map((bytes) => Buffer.from(bytes).toString('base64'))
			}),
			signal: AbortSignal.any([job.signal, AbortSignal.timeout(this.timeoutMs)])
		});

		let reply: HttpReply = {};
		try {
			reply = (await response.json()) as HttpReply;
		} catch {
			// Fall through to the status check below.
		}
		if (!response.ok || typeof reply.error === 'string') {
			throw new Error(typeof reply.error === 'string' ? reply.error : `The image service answered ${response.status}.`);
		}

		const images: ProviderImage[] = [];
		for (const [index, image] of (reply.images ?? []).entries()) {
			if (typeof image?.base64 !== 'string') continue;
			images.push({
				bytes: Buffer.from(image.base64, 'base64'),
				seed: typeof image.seed === 'number' ? image.seed >>> 0 : (job.seed + index) >>> 0
			});
		}
		if (images.length === 0) throw new Error('The image service returned no images.');
		emit({ progress: 100 });
		return images;
	}
}
