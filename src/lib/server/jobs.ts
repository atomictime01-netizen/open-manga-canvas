/**
 * The generation job runner. One path for every paid image operation:
 *
 *   1. charge the credits as a pending ledger row (402 when the balance is too low);
 *   2. record the job under the same id and start it, detached from the HTTP request;
 *   3. hand back a stream of newline-delimited JSON for the browser to follow;
 *   4. on success store the images, attach them to the job, settle the charge;
 *   5. on failure refund the charge and record why.
 *
 * The job keeps running when the browser goes away. Its result stays in the job record, and
 * `recoverJob` returns it for the ledger id, so a paid picture is never lost.
 */
import type { GeneratedImage, JobStatus, RecoverResponse, StreamMessage } from '../api/contract';
import { debitCredits, refundDebit, settleDebit } from './credits';
import { fail } from './errors';
import { storeImage } from './images';
import { getImageProvider, QueueTimeoutError, type ImageProvider, type ProviderJob, type ProviderUpdate } from './providers';
import { getStore, isSafeId, type JobRecord } from './store';

/** Jobs one user may have running at the same time. */
export const MAX_CONCURRENT_JOBS = 10;
/** A job that has not finished after this long is failed and refunded. */
export const JOB_TIMEOUT_MS = 900_000;

/** Ids of the jobs running in this process, per user. */
const running = new Map<string, Set<string>>();
/** Data folders whose leftover jobs have been cleaned up after a restart. */
const swept = new Set<string>();

export function runningJobCount(userId: string): number {
	return running.get(userId)?.size ?? 0;
}

/**
 * Jobs still marked as waiting or running that this process does not know were cut off by a
 * restart. Fail them and return the credits. Runs once per data folder.
 */
async function sweepOrphanedJobs(): Promise<void> {
	const store = getStore();
	if (swept.has(store.dir)) return;
	swept.add(store.dir);
	const stale = await store.jobs.filter(
		(job) => (job.status === 'IN_QUEUE' || job.status === 'IN_PROGRESS') && !running.get(job.userId)?.has(job.id)
	);
	for (const job of stale) {
		const refunded = await refundDebit(job.id, 'Refund');
		await store.jobs.update(job.id, {
			status: 'FAILED',
			error: 'The server restarted before this job finished.',
			code: 'interrupted',
			refunded,
			updatedAt: new Date().toISOString()
		});
	}
}

export interface JobSpec {
	userId: string;
	cost: number;
	/** Shown in the credit history. */
	description: string;
	/** The raw prompt, kept with the images for the gallery. */
	prompt: string;
	workspaceId?: string | null;
	/** Everything the provider needs, except the id and the abort signal. */
	input: Omit<ProviderJob, 'id' | 'signal'>;
	/** Override the configured provider (tests). */
	provider?: ImageProvider;
}

export interface StartedJob {
	debitId: string;
	cost: number;
	/** Newline-delimited JSON `StreamMessage`s. Cancelling it does not cancel the job. */
	stream: ReadableStream<Uint8Array>;
	/** Resolves with the final job record once the ledger is settled or refunded. */
	done: Promise<JobRecord>;
}

/** Fan-out of stream lines to whoever is still listening. */
class Broadcast {
	private readonly encoder = new TextEncoder();
	private readonly listeners = new Set<ReadableStreamDefaultController<Uint8Array>>();
	private closed = false;

	stream(first: StreamMessage): ReadableStream<Uint8Array> {
		let own: ReadableStreamDefaultController<Uint8Array> | null = null;
		return new ReadableStream<Uint8Array>({
			start: (controller) => {
				own = controller;
				controller.enqueue(this.line(first));
				if (this.closed) controller.close();
				else this.listeners.add(controller);
			},
			// The reader went away. The job itself carries on.
			cancel: () => {
				if (own) this.listeners.delete(own);
			}
		});
	}

	private line(message: StreamMessage): Uint8Array {
		return this.encoder.encode(`${JSON.stringify(message)}\n`);
	}

	send(message: StreamMessage): void {
		const bytes = this.line(message);
		for (const controller of this.listeners) {
			try {
				controller.enqueue(bytes);
			} catch {
				this.listeners.delete(controller);
			}
		}
	}

	close(): void {
		this.closed = true;
		for (const controller of this.listeners) {
			try {
				controller.close();
			} catch {
				// Already closed by the reader.
			}
		}
		this.listeners.clear();
	}
}

/**
 * Charge for a job and start it. Throws ApiFailure 429 when the user already has
 * MAX_CONCURRENT_JOBS running, and 402 when the balance is too low; nothing is charged then.
 */
export async function startJob(spec: JobSpec): Promise<StartedJob> {
	await sweepOrphanedJobs();
	const store = getStore();

	if (runningJobCount(spec.userId) >= MAX_CONCURRENT_JOBS) {
		fail(429, 'too_many_jobs', `You can run ${MAX_CONCURRENT_JOBS} generations at a time. Wait for one to finish.`);
	}
	// Reserve the slot before the first await so a burst of requests cannot slip past the limit.
	const slot = `pending-${crypto.randomUUID()}`;
	const slots = running.get(spec.userId) ?? new Set<string>();
	running.set(spec.userId, slots);
	slots.add(slot);

	let debitId: string;
	try {
		const debit = await debitCredits(spec.userId, spec.cost, spec.description);
		debitId = debit.id;
		const now = new Date().toISOString();
		await store.jobs.put({
			id: debitId,
			userId: spec.userId,
			op: spec.input.op,
			model: spec.input.model,
			prompt: spec.prompt,
			workspaceId: spec.workspaceId ?? null,
			cost: spec.cost,
			status: 'IN_QUEUE',
			createdAt: now,
			updatedAt: now
		});
	} catch (error) {
		slots.delete(slot);
		throw error;
	}
	slots.delete(slot);
	slots.add(debitId);

	const broadcast = new Broadcast();
	const stream = broadcast.stream({ debitId, cost: spec.cost, status: 'IN_QUEUE' });
	const done = runJob(spec, debitId, broadcast).finally(() => {
		slots.delete(debitId);
		if (slots.size === 0) running.delete(spec.userId);
		broadcast.close();
	});
	// The route does not await `done`; make sure a failure there is never an unhandled rejection.
	done.catch((error) => console.error('[openmangacanvas] job bookkeeping failed:', error));

	return { debitId, cost: spec.cost, stream, done };
}

async function runJob(spec: JobSpec, debitId: string, broadcast: Broadcast): Promise<JobRecord> {
	const store = getStore();
	const provider = spec.provider ?? getImageProvider();
	const abort = new AbortController();
	const timer = setTimeout(() => abort.abort(new Error('The job took too long and was stopped.')), JOB_TIMEOUT_MS);
	timer.unref?.();

	let started = false;
	let lastPercent = -1;
	const markStarted = () => {
		if (started) return;
		started = true;
		broadcast.send({ status: 'IN_PROGRESS' });
		void store.jobs
			.update(debitId, { status: 'IN_PROGRESS', updatedAt: new Date().toISOString() })
			.catch(() => undefined);
	};
	const onUpdate = (update: ProviderUpdate) => {
		if (update.queuePosition !== undefined && !started) {
			broadcast.send({ status: 'IN_QUEUE', queue_position: Math.max(0, Math.round(update.queuePosition)) });
		}
		if (update.progress !== undefined) {
			markStarted();
			const percent = Math.min(100, Math.max(0, Math.round(update.progress)));
			if (percent !== lastPercent) {
				lastPercent = percent;
				broadcast.send({ logs: `Rendering ${percent}%` });
			}
		}
		if (update.preview) {
			markStarted();
			broadcast.send({ preview: `data:image/png;base64,${Buffer.from(update.preview).toString('base64')}` });
		}
	};

	const finish = async (patch: Partial<JobRecord>): Promise<JobRecord> => {
		const record = await store.jobs.update(debitId, { ...patch, updatedAt: new Date().toISOString() });
		if (!record) throw new Error(`Job record ${debitId} disappeared`);
		return record;
	};

	try {
		const results = await provider.generate({ ...spec.input, id: debitId, signal: abort.signal }, onUpdate);
		if (results.length === 0) throw new Error('The image service returned no images.');

		const images: GeneratedImage[] = [];
		for (const result of results) {
			const stored = await storeImage({
				ownerId: spec.userId,
				bytes: result.bytes,
				kind: 'generated',
				prompt: spec.prompt || null,
				model: spec.input.model,
				seed: result.seed,
				workspaceId: spec.workspaceId ?? null,
				jobId: debitId
			});
			images.push({ id: stored.id, width: stored.width, height: stored.height, seed: result.seed });
		}

		// Record the result before settling: from here on the recover route can return it.
		const record = await finish({ status: 'COMPLETED', images });
		await settleDebit(debitId);
		broadcast.send({ debitId, status: 'COMPLETED', output: { images } });
		return record;
	} catch (error) {
		const status: JobStatus = error instanceof QueueTimeoutError ? 'QUEUE_TIMEOUT' : 'FAILED';
		const message = error instanceof Error && error.message ? error.message : 'The generation failed.';
		if (status === 'FAILED') console.error(`[openmangacanvas] job ${debitId} failed:`, message);
		const refunded = await refundDebit(debitId, 'Refund');
		const code = status === 'QUEUE_TIMEOUT' ? 'queue_timeout' : 'generation_failed';
		const record = await finish({ status, error: message, code, refunded });
		broadcast.send({ debitId, status, error: message, code, refunded });
		return record;
	} finally {
		clearTimeout(timer);
	}
}

/** The stored outcome of a job, for the ledger id that paid for it. */
export async function recoverJob(userId: string, debitId: string): Promise<RecoverResponse> {
	await sweepOrphanedJobs();
	const job = isSafeId(debitId) ? await getStore().jobs.get(debitId) : undefined;
	if (!job || job.userId !== userId) return { status: 'UNKNOWN' };
	if (job.status === 'COMPLETED') return { status: 'COMPLETED', images: job.images ?? [] };
	if (job.status === 'FAILED' || job.status === 'QUEUE_TIMEOUT') {
		return { status: job.status, error: job.error, refunded: job.refunded ?? false };
	}
	return { status: job.status };
}
