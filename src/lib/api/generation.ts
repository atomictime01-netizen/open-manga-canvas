/**
 * Streaming generation requests (spec 8.2, 8.3).
 *
 * The server answers a generation POST with newline-delimited JSON. This module reads it as it
 * arrives, reports queue position, progress and preview frames, and returns the finished images.
 * If the stream breaks after the server has charged for the job, the result is fetched from the
 * recovery route so a paid picture is never lost.
 */
import { keyHeaders } from './byok';
import { failureFromResponse } from './client';
import {
	COST_HEADER,
	DEBIT_HEADER,
	ROUTES,
	type GeneratedImage,
	type RecoverResponse,
	type StreamMessage
} from './contract';

export const GENERATION_TIMEOUT_MS = 900_000;
export const RECOVERY_POLL_MS = 5_000;
export const RECOVERY_WINDOW_MS = 60_000;
export const RECOVERY_WINDOW_SLOW_MS = 180_000;
const RECOVERY_FETCH_TIMEOUT_MS = 10_000;

export interface StreamHandlers {
	/** The server has charged for the job. Called once per debit id. */
	onDebit?(id: string, cost: number): void;
	onQueue?(position: number): void;
	/** The job left the queue. Called once. */
	onStart?(): void;
	/** 0 to 1. */
	onProgress?(fraction: number): void;
	onPreview?(dataUrl: string): void;
}

export interface GenerationResult {
	images: GeneratedImage[];
	debitId: string | null;
	cost: number | null;
	/** True when the stream broke and the result came from the recovery route. */
	recovered: boolean;
}

export class GenerationError extends Error {
	code: string;
	/** The server said the credits were given back. */
	refunded: boolean;
	/** The user cancelled. Nothing to report. */
	cancelled: boolean;
	debitId: string | null;

	constructor(message: string, code: string, opts: { refunded?: boolean; cancelled?: boolean; debitId?: string | null } = {}) {
		super(message);
		this.name = 'GenerationError';
		this.code = code;
		this.refunded = !!opts.refunded;
		this.cancelled = !!opts.cancelled;
		this.debitId = opts.debitId ?? null;
	}
}

/* ---------- parsing ---------- */

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/**
 * Reads a progress fraction out of a log line. Understands a percentage ("42%", "42 %|####"),
 * "Progress: 0.4" / "Progress: 40", and a step counter ("12/30"). The last match in the text wins.
 */
export function parseProgress(logs: string): number | null {
	if (typeof logs !== 'string' || !logs) return null;
	const percents = [...logs.matchAll(/(\d+(?:\.\d+)?)\s*%/g)];
	if (percents.length) {
		const v = Number(percents[percents.length - 1][1]);
		return Number.isFinite(v) ? clamp01(v / 100) : null;
	}
	const labelled = [...logs.matchAll(/progress\s*[:=]\s*(\d+(?:\.\d+)?)/gi)];
	if (labelled.length) {
		const v = Number(labelled[labelled.length - 1][1]);
		if (!Number.isFinite(v)) return null;
		return clamp01(v <= 1 ? v : v / 100);
	}
	const steps = [...logs.matchAll(/(\d+)\s*\/\s*(\d+)/g)];
	if (steps.length) {
		const [, a, b] = steps[steps.length - 1];
		const total = Number(b);
		if (total > 0) return clamp01(Number(a) / total);
	}
	return null;
}

/** Splits a byte stream into text lines. A line may arrive in pieces across any number of chunks. */
export class LineSplitter {
	private decoder = new TextDecoder();
	private rest = '';

	/** Feeds a chunk and returns every line it completed. */
	push(chunk: Uint8Array): string[] {
		this.rest += this.decoder.decode(chunk, { stream: true });
		const parts = this.rest.split('\n');
		this.rest = parts.pop() ?? '';
		return parts.map((l) => l.trim()).filter(Boolean);
	}

	/** Call at the end of the stream: returns the last line when it had no trailing newline. */
	finish(): string[] {
		this.rest += this.decoder.decode();
		const last = this.rest.trim();
		this.rest = '';
		return last ? [last] : [];
	}
}

/** One stream line as a message, or null when the line is not a JSON object. */
export function parseStreamLine(line: string): StreamMessage | null {
	try {
		const v = JSON.parse(line) as unknown;
		return v && typeof v === 'object' && !Array.isArray(v) ? (v as StreamMessage) : null;
	} catch {
		return null;
	}
}

/**
 * Reads a newline-delimited JSON body, calling `onMessage` for each parsed line in order.
 * Lines that are not JSON are skipped. Stops early when `onMessage` returns true.
 * Rejects when the connection drops; messages delivered before that have already been handled.
 */
export async function readNdjson(
	body: ReadableStream<Uint8Array> | null,
	onMessage: (message: StreamMessage) => boolean | void
): Promise<void> {
	if (!body) return;
	const reader = body.getReader();
	const splitter = new LineSplitter();
	const handle = (lines: string[]): boolean => {
		for (const line of lines) {
			const message = parseStreamLine(line);
			if (message && onMessage(message) === true) return true;
		}
		return false;
	};
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (value && handle(splitter.push(value))) {
				void reader.cancel().catch(() => {});
				return;
			}
		}
		handle(splitter.finish());
	} finally {
		try {
			reader.releaseLock();
		} catch {
			// The stream is already closed or errored.
		}
	}
}

const hasImages = (images: unknown): images is GeneratedImage[] =>
	Array.isArray(images) && images.length > 0 && images.every((i) => i && typeof i.id === 'string');

const parseCost = (raw: string | null): number | null => {
	if (raw === null || raw.trim() === '') return null;
	const v = Number(raw);
	return Number.isFinite(v) && v >= 0 ? v : null;
};

/* ---------- recovery ---------- */

/** Resolves after `ms`, or rejects at once when the signal aborts. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(new Error('aborted'));
		const onAbort = () => {
			clearTimeout(timer);
			reject(new Error('aborted'));
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener('abort', onAbort);
			resolve();
		}, ms);
		signal?.addEventListener('abort', onAbort, { once: true });
	});
}

async function fetchRecovery(debitId: string, doFetch: typeof fetch, signal?: AbortSignal): Promise<RecoverResponse | null> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), RECOVERY_FETCH_TIMEOUT_MS);
	const forward = () => controller.abort();
	signal?.addEventListener('abort', forward, { once: true });
	try {
		const res = await doFetch(`${ROUTES.recover}?debit=${encodeURIComponent(debitId)}`, {
			headers: { accept: 'application/json' },
			credentials: 'same-origin',
			signal: controller.signal
		});
		if (!res.ok) return null;
		const body = (await res.json()) as RecoverResponse;
		return body && typeof body === 'object' ? body : null;
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener('abort', forward);
	}
}

/**
 * Asks the recovery route for the result of a charged job: at once, then every 5 seconds until
 * the window closes. Resolves with the images, or null when nothing came back in time.
 * Rejects with a GenerationError when the server reports that the job failed.
 */
export async function recoverGeneration(
	debitId: string,
	opts: { slow?: boolean; signal?: AbortSignal; fetch?: typeof fetch } = {}
): Promise<GeneratedImage[] | null> {
	const doFetch = opts.fetch ?? fetch;
	const windowMs = opts.slow ? RECOVERY_WINDOW_SLOW_MS : RECOVERY_WINDOW_MS;
	const attempts = Math.floor(windowMs / RECOVERY_POLL_MS) + 1;
	for (let i = 0; i < attempts; i++) {
		if (i > 0) await sleep(RECOVERY_POLL_MS, opts.signal);
		if (opts.signal?.aborted) throw new Error('aborted');
		const reply = await fetchRecovery(debitId, doFetch, opts.signal);
		if (!reply) continue;
		if (reply.status === 'COMPLETED' && hasImages(reply.images)) return reply.images;
		if (reply.status === 'FAILED' || reply.status === 'QUEUE_TIMEOUT') {
			throw new GenerationError(
				reply.error || (reply.status === 'QUEUE_TIMEOUT' ? 'The job waited too long in the queue.' : 'The generation failed.'),
				reply.status === 'QUEUE_TIMEOUT' ? 'queue_timeout' : 'failed',
				{ refunded: reply.refunded === true, debitId }
			);
		}
	}
	return null;
}

/* ---------- the request ---------- */

export interface RunOptions {
	/** Abort to cancel. A cancel never triggers recovery. */
	signal?: AbortSignal;
	/** Slow models get a longer recovery window. */
	slow?: boolean;
	fetch?: typeof fetch;
}

/**
 * POSTs a generation request and follows its stream to the end.
 * Rejects with a GenerationError; never with anything else.
 */
export async function runGeneration(route: string, body: unknown, handlers: StreamHandlers = {}, opts: RunOptions = {}): Promise<GenerationResult> {
	const doFetch = opts.fetch ?? fetch;
	const user = opts.signal;
	const cancelled = () => !!user?.aborted;
	const cancelError = (debitId: string | null = null) => new GenerationError('Cancelled.', 'cancelled', { cancelled: true, debitId });
	if (cancelled()) throw cancelError();

	// One controller for the request: aborted by the user's signal or by the 900 s limit.
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), GENERATION_TIMEOUT_MS);
	const forward = () => controller.abort();
	user?.addEventListener('abort', forward, { once: true });
	const cleanup = () => {
		clearTimeout(timer);
		user?.removeEventListener('abort', forward);
	};

	// Mutated from callbacks, so kept on an object (the compiler cannot follow closures).
	const job: { debitId: string | null; cost: number | null; images: GeneratedImage[] | null; failure: GenerationError | null } = {
		debitId: null,
		cost: null,
		images: null,
		failure: null
	};
	const announced = new Set<string>();
	const sawDebit = (id: unknown, c: unknown) => {
		if (typeof c === 'number' && Number.isFinite(c)) job.cost = c;
		const next = typeof id === 'string' && id ? id : typeof id === 'number' ? String(id) : null;
		if (!next) return;
		job.debitId = next;
		if (!announced.has(next)) {
			announced.add(next);
			handlers.onDebit?.(next, job.cost ?? 0);
		}
	};

	let res: Response;
	try {
		res = await doFetch(route, {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/x-ndjson, application/json', ...keyHeaders() },
			credentials: 'same-origin',
			body: JSON.stringify(body),
			signal: controller.signal
		});
	} catch (err) {
		cleanup();
		if (cancelled()) throw cancelError();
		if (controller.signal.aborted) throw new GenerationError('The server took too long to answer.', 'timeout');
		throw new GenerationError(
			err instanceof Error && err.message ? `Could not reach the server (${err.message}).` : 'Could not reach the server.',
			'network'
		);
	}

	if (!res.ok) {
		cleanup();
		const failure = await failureFromResponse(res);
		const extra = failure.body && typeof failure.body === 'object' ? (failure.body as { refunded?: unknown }) : {};
		throw new GenerationError(failure.message, failure.code, { refunded: extra.refunded === true });
	}

	job.cost = parseCost(res.headers.get(COST_HEADER));
	sawDebit(res.headers.get(DEBIT_HEADER), undefined);

	let started = false;
	try {
		await readNdjson(res.body, (m) => {
			if (m.debitId !== undefined || m.cost !== undefined) sawDebit(m.debitId, m.cost);
			if (typeof m.preview === 'string' && m.preview) handlers.onPreview?.(m.preview);
			if (typeof m.logs === 'string') {
				const p = parseProgress(m.logs);
				if (p !== null) handlers.onProgress?.(p);
			}
			switch (m.status) {
				case 'IN_QUEUE':
					handlers.onQueue?.(typeof m.queue_position === 'number' ? m.queue_position : 0);
					return;
				case 'IN_PROGRESS':
					if (!started) {
						started = true;
						handlers.onStart?.();
					}
					return;
				case 'COMPLETED':
					// A COMPLETED line without pictures is treated as a broken stream (recovery may still find them).
					if (hasImages(m.output?.images)) job.images = m.output.images;
					return true;
				case 'FAILED':
				case 'QUEUE_TIMEOUT':
					job.failure = new GenerationError(
						m.error || (m.status === 'QUEUE_TIMEOUT' ? 'The job waited too long in the queue.' : 'The generation failed.'),
						m.code || (m.status === 'QUEUE_TIMEOUT' ? 'queue_timeout' : 'failed'),
						{ refunded: m.refunded === true, debitId: job.debitId }
					);
					return true;
			}
		});
	} catch {
		// The connection dropped mid-stream. Whatever arrived has been handled; recovery decides the rest.
	}
	cleanup();

	const { debitId, cost } = job;
	if (job.failure) throw job.failure;
	if (job.images) return { images: job.images, debitId, cost, recovered: false };
	if (cancelled()) throw cancelError(debitId);

	// The stream ended or broke without a result.
	if (debitId) {
		let recovered: GeneratedImage[] | null;
		try {
			recovered = await recoverGeneration(debitId, { slow: opts.slow, signal: user, fetch: doFetch });
		} catch (err) {
			if (err instanceof GenerationError) throw err;
			if (cancelled()) throw cancelError(debitId);
			recovered = null;
		}
		if (recovered) return { images: recovered, debitId, cost, recovered: true };
		throw new GenerationError(
			'The connection was lost and the result could not be recovered. If credits were taken, the picture will be in your gallery once it finishes.',
			'incomplete',
			{ debitId }
		);
	}
	throw new GenerationError('The connection was lost before the server confirmed the job.', 'incomplete');
}
