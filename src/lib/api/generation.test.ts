import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COST_HEADER, DEBIT_HEADER, ROUTES, type StreamMessage } from './contract';
import {
	GenerationError,
	LineSplitter,
	RECOVERY_POLL_MS,
	parseProgress,
	readNdjson,
	recoverGeneration,
	runGeneration
} from './generation';

const enc = new TextEncoder();

/** A body that delivers the given byte chunks one read at a time, then ends or breaks. */
function streamOf(chunks: Uint8Array[], breakAtEnd = false): ReadableStream<Uint8Array> {
	let i = 0;
	return new ReadableStream<Uint8Array>({
		pull(controller) {
			if (i < chunks.length) controller.enqueue(chunks[i++]);
			else if (breakAtEnd) controller.error(new TypeError('connection reset'));
			else controller.close();
		}
	});
}

const lines = (...messages: unknown[]): string => messages.map((m) => (typeof m === 'string' ? m : JSON.stringify(m)) + '\n').join('');

function streamResponse(text: string, opts: { headers?: Record<string, string>; breakAtEnd?: boolean; chunk?: number } = {}): Response {
	const bytes = enc.encode(text);
	const size = opts.chunk ?? bytes.length;
	const chunks: Uint8Array[] = [];
	for (let i = 0; i < bytes.length; i += size) chunks.push(bytes.slice(i, i + size));
	return new Response(streamOf(chunks, opts.breakAtEnd), {
		status: 200,
		headers: { 'content-type': 'application/x-ndjson', ...opts.headers }
	});
}

const json = (body: unknown, status = 200): Response =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const IMAGES = [
	{ id: 'img-1', width: 832, height: 1216, seed: 7 },
	{ id: 'img-2', width: 832, height: 1216, seed: 8 }
];

describe('parseProgress', () => {
	it('reads a percentage, taking the last one in the text', () => {
		expect(parseProgress('42%')).toBeCloseTo(0.42);
		expect(parseProgress(' 10%|#         | 3/30\n 50%|#####     | 15/30')).toBeCloseTo(0.5);
		expect(parseProgress('100 %')).toBe(1);
		expect(parseProgress('250%')).toBe(1);
	});

	it('reads "Progress:" as a fraction or a percentage', () => {
		expect(parseProgress('Progress: 0.4')).toBeCloseTo(0.4);
		expect(parseProgress('progress = 40')).toBeCloseTo(0.4);
	});

	it('reads a step counter', () => {
		expect(parseProgress('step 12/30')).toBeCloseTo(0.4);
		expect(parseProgress('3 / 4')).toBeCloseTo(0.75);
	});

	it('returns null when there is nothing to read', () => {
		expect(parseProgress('')).toBeNull();
		expect(parseProgress('loading model weights')).toBeNull();
		expect(parseProgress('0/0')).toBeNull();
		expect(parseProgress(undefined as unknown as string)).toBeNull();
	});
});

describe('LineSplitter', () => {
	it('joins a line that arrives in pieces and skips blank lines', () => {
		const s = new LineSplitter();
		expect(s.push(enc.encode('{"a":'))).toEqual([]);
		expect(s.push(enc.encode('1}\n\n{"b"'))).toEqual(['{"a":1}']);
		expect(s.push(enc.encode(':2}\r\n{"c":3}'))).toEqual(['{"b":2}']);
		expect(s.finish()).toEqual(['{"c":3}']);
		expect(s.finish()).toEqual([]);
	});

	it('keeps a multi-byte character that is cut in half between chunks', () => {
		const bytes = enc.encode('{"logs":"生成中"}\n');
		const cut = bytes.indexOf(0xe7) + 1; // inside the first kanji
		const s = new LineSplitter();
		const out = [...s.push(bytes.slice(0, cut)), ...s.push(bytes.slice(cut))];
		expect(out).toEqual(['{"logs":"生成中"}']);
	});
});

describe('readNdjson', () => {
	it('delivers every message in order when lines are split across chunks, skipping junk', async () => {
		const text = lines(
			{ debitId: 'd1', cost: 4 },
			{ status: 'IN_QUEUE', queue_position: 2 },
			'this is not json',
			'[1,2,3]',
			{ status: 'IN_PROGRESS', logs: '25%' },
			{ status: 'COMPLETED', output: { images: IMAGES } }
		);
		const seen: StreamMessage[] = [];
		// Seven bytes at a time: every line is cut several times.
		await readNdjson(streamResponse(text, { chunk: 7 }).body, (m) => void seen.push(m));
		expect(seen.map((m) => m.status ?? 'debit')).toEqual(['debit', 'IN_QUEUE', 'IN_PROGRESS', 'COMPLETED']);
		expect(seen[3].output?.images).toEqual(IMAGES);
	});

	it('reads a last line that has no newline, and stops early when asked', async () => {
		const seen: string[] = [];
		await readNdjson(streamResponse('{"status":"IN_PROGRESS"}\n{"status":"COMPLETED"}').body, (m) => void seen.push(m.status!));
		expect(seen).toEqual(['IN_PROGRESS', 'COMPLETED']);

		const first: string[] = [];
		await readNdjson(streamResponse(lines({ status: 'FAILED' }, { status: 'COMPLETED' })).body, (m) => {
			first.push(m.status!);
			return true;
		});
		expect(first).toEqual(['FAILED']);
	});

	it('rejects when the connection drops, after handling what arrived', async () => {
		const seen: string[] = [];
		const body = streamResponse(lines({ status: 'IN_PROGRESS' }), { breakAtEnd: true }).body;
		await expect(readNdjson(body, (m) => void seen.push(m.status!))).rejects.toThrow();
		expect(seen).toEqual(['IN_PROGRESS']);
	});
});

describe('runGeneration', () => {
	it('follows the stream and reports each stage', async () => {
		const text = lines(
			{ debitId: 'd1', cost: 4 },
			{ status: 'IN_QUEUE', queue_position: 3 },
			{ status: 'IN_QUEUE', queue_position: 1 },
			{ status: 'IN_PROGRESS' },
			{ status: 'IN_PROGRESS', logs: ' 50%|#####     | 14/28', preview: 'data:image/jpeg;base64,AAAA' },
			'garbage line',
			{ status: 'COMPLETED', output: { images: IMAGES } }
		);
		const fetchFn = vi.fn(async () => streamResponse(text, { chunk: 11, headers: { [DEBIT_HEADER]: 'd1', [COST_HEADER]: '4' } }));
		const events: string[] = [];
		const result = await runGeneration(
			ROUTES.txt2img,
			{ prompt: 'a cat' },
			{
				onDebit: (id, cost) => events.push(`debit ${id} ${cost}`),
				onQueue: (p) => events.push(`queue ${p}`),
				onStart: () => events.push('start'),
				onProgress: (f) => events.push(`progress ${f}`),
				onPreview: (url) => events.push(`preview ${url.slice(0, 15)}`)
			},
			{ fetch: fetchFn as unknown as typeof fetch }
		);
		expect(result).toEqual({ images: IMAGES, debitId: 'd1', cost: 4, recovered: false });
		// The debit is announced once although it came in the header and in the stream.
		expect(events).toEqual(['debit d1 4', 'queue 3', 'queue 1', 'start', 'preview data:image/jpeg', 'progress 0.5']);
		expect(fetchFn).toHaveBeenCalledTimes(1);
		const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe(ROUTES.txt2img);
		expect(init.method).toBe('POST');
		expect(JSON.parse(init.body as string)).toEqual({ prompt: 'a cat' });
	});

	it('turns a refused request into a GenerationError from the error body', async () => {
		const fetchFn = vi.fn(async () => json({ error: 'Not enough credits.', code: 'insufficient_credits' }, 402));
		const err = await runGeneration(ROUTES.txt2img, {}, {}, { fetch: fetchFn as unknown as typeof fetch }).catch((e) => e);
		expect(err).toBeInstanceOf(GenerationError);
		expect(err.code).toBe('insufficient_credits');
		expect(err.message).toBe('Not enough credits.');
		expect(err.cancelled).toBe(false);
		expect(fetchFn).toHaveBeenCalledTimes(1);
	});

	it('reports a failure line with its refund flag and does not try recovery', async () => {
		const text = lines({ debitId: 'd9', cost: 2 }, { status: 'FAILED', error: 'Blocked by the filter.', code: 'blocked', refunded: true });
		const fetchFn = vi.fn(async () => streamResponse(text));
		const err = await runGeneration(ROUTES.txt2img, {}, {}, { fetch: fetchFn as unknown as typeof fetch }).catch((e) => e);
		expect(err).toBeInstanceOf(GenerationError);
		expect(err).toMatchObject({ code: 'blocked', refunded: true, cancelled: false });
		expect(fetchFn).toHaveBeenCalledTimes(1);
	});

	it('fails with "incomplete" when the stream breaks before any debit was seen', async () => {
		const fetchFn = vi.fn(async () => streamResponse(lines({ status: 'IN_QUEUE', queue_position: 1 }), { breakAtEnd: true }));
		const err = await runGeneration(ROUTES.txt2img, {}, {}, { fetch: fetchFn as unknown as typeof fetch }).catch((e) => e);
		expect(err).toMatchObject({ code: 'incomplete' });
		expect(fetchFn).toHaveBeenCalledTimes(1);
	});

	it('rejects as cancelled when the signal is already aborted', async () => {
		const controller = new AbortController();
		controller.abort();
		const fetchFn = vi.fn();
		const err = await runGeneration(ROUTES.txt2img, {}, {}, { signal: controller.signal, fetch: fetchFn as unknown as typeof fetch }).catch((e) => e);
		expect(err).toMatchObject({ code: 'cancelled', cancelled: true });
		expect(fetchFn).not.toHaveBeenCalled();
	});
});

describe('recovery after a broken stream', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	/** A fetch whose POST stream breaks after the debit, and whose recovery route answers from `replies`. */
	function brokenThenRecover(replies: (() => Response | Promise<Response>)[]) {
		const polls: number[] = [];
		const urls: string[] = [];
		const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
			if (init?.method === 'POST') {
				return streamResponse(lines({ debitId: 'debit 42', cost: 6 }, { status: 'IN_PROGRESS', logs: '30%' }), { breakAtEnd: true });
			}
			polls.push(Date.now());
			urls.push(url);
			const next = replies[Math.min(polls.length - 1, replies.length - 1)];
			return next();
		});
		return { fetchFn, polls, urls };
	}

	it('polls at once and then every 5 seconds until the result is there', async () => {
		const { fetchFn, polls, urls } = brokenThenRecover([
			() => json({ status: 'IN_PROGRESS' }),
			() => json({ status: 'UNKNOWN' }),
			() => json({ error: 'busy', code: 'server' }, 503),
			() => json({ status: 'COMPLETED', images: IMAGES })
		]);
		const started = Date.now();
		const progress: number[] = [];
		const pending = runGeneration(ROUTES.txt2img, {}, { onProgress: (f) => progress.push(f) }, { fetch: fetchFn as unknown as typeof fetch });
		let settled = false;
		void pending.then(
			() => (settled = true),
			() => (settled = true)
		);

		await vi.advanceTimersByTimeAsync(0);
		expect(polls).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(RECOVERY_POLL_MS - 1);
		expect(polls).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(polls).toHaveLength(2);
		expect(settled).toBe(false);
		await vi.advanceTimersByTimeAsync(RECOVERY_POLL_MS * 2);

		const result = await pending;
		expect(result).toEqual({ images: IMAGES, debitId: 'debit 42', cost: 6, recovered: true });
		expect(progress).toEqual([0.3]);
		expect(polls.map((t) => t - started)).toEqual([0, 5000, 10000, 15000]);
		expect(fetchFn).toHaveBeenCalledTimes(5);
		expect(new Set(urls)).toEqual(new Set([`${ROUTES.recover}?debit=debit%2042`]));
	});

	it('gives up after 60 seconds, or 180 for slow models', async () => {
		for (const [slow, expectedPolls] of [
			[false, 13],
			[true, 37]
		] as const) {
			const { fetchFn, polls } = brokenThenRecover([() => json({ status: 'IN_PROGRESS' })]);
			const pending = runGeneration(ROUTES.txt2img, {}, {}, { fetch: fetchFn as unknown as typeof fetch, slow }).catch((e) => e);
			await vi.advanceTimersByTimeAsync(200_000);
			const err = await pending;
			expect(err).toBeInstanceOf(GenerationError);
			expect(err).toMatchObject({ code: 'incomplete', debitId: 'debit 42', cancelled: false });
			expect(polls).toHaveLength(expectedPolls);
			expect(polls[polls.length - 1] - polls[0]).toBe(slow ? 180_000 : 60_000);
		}
	});

	it('stops with the server error when recovery reports a failed job', async () => {
		const { fetchFn, polls } = brokenThenRecover([
			() => json({ status: 'IN_QUEUE' }),
			() => json({ status: 'FAILED', error: 'The model crashed.', refunded: true })
		]);
		const pending = runGeneration(ROUTES.txt2img, {}, {}, { fetch: fetchFn as unknown as typeof fetch }).catch((e) => e);
		await vi.advanceTimersByTimeAsync(60_000);
		const err = await pending;
		expect(err).toMatchObject({ code: 'failed', message: 'The model crashed.', refunded: true });
		expect(polls).toHaveLength(2);
	});

	it('never polls after the user cancelled', async () => {
		const controller = new AbortController();
		const { fetchFn, polls } = brokenThenRecover([() => json({ status: 'IN_PROGRESS' })]);
		const pending = runGeneration(ROUTES.txt2img, {}, {}, { fetch: fetchFn as unknown as typeof fetch, signal: controller.signal }).catch((e) => e);
		await vi.advanceTimersByTimeAsync(RECOVERY_POLL_MS + 10);
		expect(polls).toHaveLength(2);
		controller.abort();
		await vi.advanceTimersByTimeAsync(60_000);
		const err = await pending;
		expect(err).toMatchObject({ code: 'cancelled', cancelled: true });
		expect(polls).toHaveLength(2);
	});

	it('recoverGeneration resolves null when the window closes without a result', async () => {
		const fetchFn = vi.fn(async () => json({ status: 'UNKNOWN' }));
		const pending = recoverGeneration('d1', { fetch: fetchFn as unknown as typeof fetch });
		await vi.advanceTimersByTimeAsync(61_000);
		expect(await pending).toBeNull();
		expect(fetchFn).toHaveBeenCalledTimes(13);
	});
});
