import type { ImageProviderId, ProviderCheckResponse, Workflow } from '../../../api/providers';
import type { ProviderImage, ProviderJob, ProviderUpdate } from '../types';

/** What an adapter gets besides the job. */
export interface CloudContext {
	key: string;
	workflow: Workflow;
	emit: (update: ProviderUpdate) => void;
	/** Replacement for the global fetch (tests). */
	fetch?: typeof fetch;
}

/** One cloud service: runs the editor's workflows and checks a key. */
export interface CloudAdapter {
	readonly id: ImageProviderId;
	readonly name: string;
	run(job: ProviderJob, ctx: CloudContext): Promise<ProviderImage[]>;
	/** A free, read-only call that proves the key works. */
	check(key: string, signal: AbortSignal, doFetch?: typeof fetch): Promise<ProviderCheckResponse>;
}
