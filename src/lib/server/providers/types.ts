/**
 * The seam between OpenMangaCanvas and whatever draws the pictures.
 * The job runner (../jobs.ts) builds a ProviderJob and forwards the updates to the browser.
 */
import type { LoraRef } from '../../engine/types';
import type { ModelFamily } from '../../api/contract';

export type JobOp = 'txt2img' | 'img2img' | 'inpaint' | 'erase' | 'upscale' | 'edit' | 'background';

export interface ProviderJob {
	/** The ledger id that paid for the job. */
	id: string;
	op: JobOp;
	/** Catalogue id, or an internal name for operations without a model. */
	model: string;
	family: ModelFamily | null;
	/** Fully assembled prompt (quality tags and trigger words already added). */
	prompt: string;
	negativePrompt: string;
	width: number;
	height: number;
	steps: number;
	guidance: number;
	/** Seed of the first image. Image i uses seed + i. */
	seed: number;
	count: number;
	loras: LoraRef[];
	/** img2img and inpaint: 0 to 1. */
	strength?: number;
	/** upscale: 2 or 4. */
	scale?: number;
	/** background: remove or replace. */
	mode?: 'remove' | 'replace';
	/** Encoded source image (PNG, JPEG or WebP). */
	source?: Uint8Array;
	/** Encoded mask, white where the picture should change. */
	mask?: Uint8Array;
	/** Encoded pose skeleton or sketch to follow. */
	control?: Uint8Array;
	controlType?: 'pose' | 'sketch';
	/** Encoded reference images, in the order the client sent them. */
	references: Uint8Array[];
	signal: AbortSignal;
}

export interface ProviderUpdate {
	/** Jobs ahead of this one. 0 means it is about to start. */
	queuePosition?: number;
	/** 0 to 100. */
	progress?: number;
	/** PNG bytes of a low-resolution preview frame. */
	preview?: Uint8Array;
}

export interface ProviderImage {
	/** Encoded PNG, JPEG or WebP. */
	bytes: Uint8Array;
	seed: number;
}

export interface ImageProvider {
	readonly name: string;
	/**
	 * Run one job to the end. Call `emit` as often as there is news. Reject with any Error to
	 * fail the job (the user is refunded), or with QueueTimeoutError when it never started.
	 * Must stop early and reject when `job.signal` aborts.
	 */
	generate(job: ProviderJob, emit: (update: ProviderUpdate) => void): Promise<ProviderImage[]>;
}

export class QueueTimeoutError extends Error {
	constructor(message = 'The job waited too long in the queue.') {
		super(message);
		this.name = 'QueueTimeoutError';
	}
}
