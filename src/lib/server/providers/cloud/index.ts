/**
 * Built-in adapters for hosted image services, chosen per request by ./keys.ts.
 *
 *   replicate.ts  Replicate      (REPLICATE_API_TOKEN, or the user's key)
 *   fal.ts        fal.ai         (FAL_KEY)
 *   stability.ts  Stability AI   (STABILITY_API_KEY)
 *   openai.ts     OpenAI         (OPENAI_API_KEY)
 *
 * Each adapter maps the editor's workflows (text to image, pose to character, inpaint ...) to that
 * service's models. The model behind any workflow can be swapped with an environment variable,
 * see ./models.ts.
 */
import { serviceInfo, supports, workflowLabel, type ImageProviderId, type ProviderCheckResponse, type ServiceId } from '../../../api/providers';
import { workflowOf } from '../keys';
import type { ImageProvider, ProviderImage, ProviderJob, ProviderUpdate } from '../types';
import { checkAnthropicKey } from './anthropic';
import { ProviderError, redact } from './common';
import { falAdapter } from './fal';
import { openaiAdapter } from './openai';
import { replicateAdapter } from './replicate';
import { stabilityAdapter } from './stability';
import type { CloudAdapter } from './types';

export const ADAPTERS: Record<ImageProviderId, CloudAdapter> = {
	replicate: replicateAdapter,
	fal: falAdapter,
	stability: stabilityAdapter,
	openai: openaiAdapter
};

/** An ImageProvider bound to one service and one key, for one request. */
export class CloudProvider implements ImageProvider {
	readonly name: string;

	constructor(
		private readonly adapter: CloudAdapter,
		private readonly key: string,
		private readonly doFetch?: typeof fetch
	) {
		this.name = adapter.id;
	}

	async generate(job: ProviderJob, emit: (update: ProviderUpdate) => void): Promise<ProviderImage[]> {
		const workflow = workflowOf(job.op, { controlType: job.controlType, mode: job.mode });
		if (!supports(this.adapter.id, workflow)) {
			throw new ProviderError(`${this.adapter.name} cannot do "${workflowLabel(workflow)}".`);
		}
		emit({ queuePosition: 0 });
		try {
			const images = await this.adapter.run(job, { key: this.key, workflow, emit, fetch: this.doFetch });
			if (images.length === 0) throw new ProviderError(`${this.adapter.name} returned no images.`);
			emit({ progress: 100 });
			return images;
		} catch (error) {
			// Whatever went wrong, make sure the key cannot leak into the job record or the log.
			if (error instanceof ProviderError) throw new ProviderError(redact(error.message, this.key), error.status);
			if (job.signal.aborted) throw error;
			const message = error instanceof Error ? error.message : String(error);
			throw new ProviderError(`${this.adapter.name}: ${redact(message, this.key)}`);
		}
	}
}

export function createCloudProvider(id: ImageProviderId, key: string, doFetch?: typeof fetch): ImageProvider {
	return new CloudProvider(ADAPTERS[id], key, doFetch);
}

/** Try a key with a free call. Never throws: failures come back as `{ ok: false, message }`. */
export async function checkKey(service: ServiceId, key: string, signal?: AbortSignal, doFetch?: typeof fetch): Promise<ProviderCheckResponse> {
	const limit = AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(15_000)]);
	try {
		if (service === 'anthropic') return await checkAnthropicKey(key, limit, doFetch);
		return await ADAPTERS[service].check(key, limit, doFetch);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		const name = serviceInfo(service).name;
		// Messages from the adapters already name the service.
		return { ok: false, message: redact(error instanceof ProviderError || message.startsWith(name) ? message : `${name}: ${message}`, key) };
	}
}
