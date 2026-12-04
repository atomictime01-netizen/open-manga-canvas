import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StreamMessage } from '../api/contract';
import { getBalance, getLedgerRow, grantCredits } from './credits';
import { readImageBytes } from './images';
import { sniffImage } from './imagesize';
import { MAX_CONCURRENT_JOBS, recoverJob, runningJobCount, startJob, type JobSpec } from './jobs';
import { PlaceholderProvider } from './providers/placeholder';
import { QueueTimeoutError, type ImageProvider } from './providers/types';
import { getStore } from './store';
import { useTempDataDir } from './testing';

useTempDataDir();
afterEach(() => vi.restoreAllMocks());

const USER = 'user-jobs';

function spec(overrides: Partial<JobSpec> = {}): JobSpec {
	return {
		userId: USER,
		cost: 4,
		description: 'Generate 1 image',
		prompt: 'a lighthouse at dusk',
		provider: new PlaceholderProvider({ renderMs: 30, queueStepMs: 2 }),
		input: {
			op: 'txt2img',
			model: 'omc-anime-xl',
			family: 'sdxl',
			prompt: 'a lighthouse at dusk, clean line art',
			negativePrompt: '',
			width: 96,
			height: 64,
			steps: 20,
			guidance: 6,
			seed: 1234,
			count: 1,
			loras: [],
			references: []
		},
		...overrides
	};
}

async function readLines(stream: ReadableStream<Uint8Array>): Promise<StreamMessage[]> {
	const text = await new Response(stream).text();
	return text
		.split('\n')
		.filter((line) => line.trim())
		.map((line) => JSON.parse(line) as StreamMessage);
}

describe('job runner', () => {
	it('streams a job from the queue to the finished image and settles the charge', async () => {
		await grantCredits(USER, 20, 'Test grant');
		const job = await startJob(spec({ input: { ...spec().input, count: 2 } }));
		const lines = await readLines(job.stream);

		expect(lines[0]).toEqual({ debitId: job.debitId, cost: 4, status: 'IN_QUEUE' });
		expect(lines.some((line) => line.status === 'IN_QUEUE' && line.queue_position !== undefined)).toBe(true);
		expect(lines.filter((line) => line.status === 'IN_PROGRESS')).toHaveLength(1);
		expect(lines.some((line) => typeof line.logs === 'string')).toBe(true);
		expect(lines.some((line) => typeof line.preview === 'string' && line.preview.startsWith('data:image/png;base64,'))).toBe(true);

		const last = lines[lines.length - 1];
		expect(last.status).toBe('COMPLETED');
		expect(last.debitId).toBe(job.debitId);
		expect(last.output?.images).toHaveLength(2);
		expect(last.output?.images.map((image) => image.seed)).toEqual([1234, 1235]);

		const record = await job.done;
		expect(record.status).toBe('COMPLETED');
		expect((await getLedgerRow(job.debitId))?.status).toBe('settled');
		expect(await getBalance(USER)).toBe(16);
		expect(runningJobCount(USER)).toBe(0);
	});

	it('finishes, stores the image and settles after the reader stops listening', async () => {
		await grantCredits(USER, 20, 'Test grant');
		const job = await startJob(spec());

		// Read the first line only, then walk away as a closed browser tab would.
		const reader = job.stream.getReader();
		const first = await reader.read();
		expect(JSON.parse(new TextDecoder().decode(first.value)).debitId).toBe(job.debitId);
		await reader.cancel();

		const record = await job.done;
		expect(record.status).toBe('COMPLETED');
		expect(record.images).toHaveLength(1);

		const image = await getStore().images.get(record.images![0].id);
		expect(image).toMatchObject({ ownerId: USER, kind: 'generated', jobId: job.debitId, width: 96, height: 64, seed: 1234 });
		const bytes = await readImageBytes(image!);
		expect(sniffImage(bytes!)).toMatchObject({ mime: 'image/png', width: 96, height: 64 });

		expect((await getLedgerRow(job.debitId))?.status).toBe('settled');
		expect(await getBalance(USER)).toBe(16);

		// The client can pick the result up later with the ledger id.
		expect(await recoverJob(USER, job.debitId)).toEqual({ status: 'COMPLETED', images: record.images });
		expect(await recoverJob('someone-else', job.debitId)).toEqual({ status: 'UNKNOWN' });
	});

	it('refunds a job that fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => undefined);
		await grantCredits(USER, 20, 'Test grant');
		const broken: ImageProvider = {
			name: 'broken',
			generate: async () => {
				throw new Error('The renderer fell over.');
			}
		};
		const job = await startJob(spec({ provider: broken }));
		const lines = await readLines(job.stream);
		const last = lines[lines.length - 1];
		expect(last).toMatchObject({ debitId: job.debitId, status: 'FAILED', error: 'The renderer fell over.', refunded: true });

		const record = await job.done;
		expect(record).toMatchObject({ status: 'FAILED', refunded: true });
		expect((await getLedgerRow(job.debitId))?.status).toBe('refunded');
		expect(await getBalance(USER)).toBe(20);
		expect(await recoverJob(USER, job.debitId)).toMatchObject({ status: 'FAILED', refunded: true });
	});

	it('reports a queue timeout as its own status and refunds it', async () => {
		await grantCredits(USER, 20, 'Test grant');
		const stuck: ImageProvider = {
			name: 'stuck',
			generate: async () => {
				throw new QueueTimeoutError();
			}
		};
		const job = await startJob(spec({ provider: stuck }));
		const record = await job.done;
		expect(record).toMatchObject({ status: 'QUEUE_TIMEOUT', refunded: true });
		expect(await getBalance(USER)).toBe(20);
	});

	it('refuses a job the balance cannot cover and starts nothing', async () => {
		await grantCredits(USER, 3, 'Test grant');
		await expect(startJob(spec())).rejects.toMatchObject({ status: 402, code: 'insufficient_credits' });
		expect(await getBalance(USER)).toBe(3);
		expect(runningJobCount(USER)).toBe(0);
		expect(await getStore().jobs.filter(() => true)).toHaveLength(0);
	});

	it('allows ten jobs at a time and refuses the eleventh without charging', async () => {
		await grantCredits(USER, 1000, 'Test grant');
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const waiting: ImageProvider = {
			name: 'waiting',
			generate: async (job) => {
				await gate;
				return new PlaceholderProvider({ renderMs: 0, queueStepMs: 0 }).generate(job, () => undefined);
			}
		};

		const started = await Promise.all(Array.from({ length: MAX_CONCURRENT_JOBS }, () => startJob(spec({ provider: waiting }))));
		expect(runningJobCount(USER)).toBe(MAX_CONCURRENT_JOBS);
		await expect(startJob(spec({ provider: waiting }))).rejects.toMatchObject({ status: 429, code: 'too_many_jobs' });
		expect(await getBalance(USER)).toBe(1000 - MAX_CONCURRENT_JOBS * 4);

		release();
		const records = await Promise.all(started.map((job) => job.done));
		expect(records.every((record) => record.status === 'COMPLETED')).toBe(true);
		expect(runningJobCount(USER)).toBe(0);

		// With the slots free again a new job is accepted.
		const next = await startJob(spec());
		expect((await next.done).status).toBe('COMPLETED');
	});
});
