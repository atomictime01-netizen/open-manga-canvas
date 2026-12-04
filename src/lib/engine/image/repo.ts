/**
 * Browser-side image store (spec 8.4).
 *
 *   memory cache -> in-flight map -> batched signed-URL request -> download with retries -> decode
 *
 * The document only ever holds image ids. This class turns an id into pixels and keeps them
 * until release() is called. Ids that start with "local:" never touch the server: they exist
 * only through put() (previews, composed canvases, decoded masks).
 */
import { ROUTES, SIGNED_URL_BATCH, type SignedUrlsResponse, type UploadImageResponse } from '../../api/contract';
import type { Bitmap, ImageSource } from '../host';
import { bitmapToBlob, blobToBitmap, closeBitmap } from './pixels';

export const LOCAL_ID_PREFIX = 'local:';
export const isLocalImageId = (id: string): boolean => id.startsWith(LOCAL_ID_PREFIX);

let localCounter = 0;
/** A fresh id for pixels that only live in this tab. */
export function newLocalImageId(hint = 'img'): string {
	localCounter++;
	return `${LOCAL_ID_PREFIX}${hint}:${Date.now().toString(36)}${localCounter.toString(36)}`;
}

export class ImageRepoError extends Error {
	/** HTTP status, when the failure was an HTTP reply. */
	readonly status?: number;
	/** Machine-readable reason, from the server's error body when there was one. */
	readonly code?: string;
	constructor(message: string, status?: number, code?: string) {
		super(message);
		this.name = 'ImageRepoError';
		this.status = status;
		this.code = code;
	}
}

export interface ImageRepoOptions {
	fetch?: typeof fetch;
	signedUrlRoute?: string;
	uploadRoute?: string;
	/** Turns encoded bytes into pixels. Replaceable for tests; defaults to createImageBitmap. */
	decode?: (blob: Blob) => Promise<Bitmap>;
	/** Ids asked for within this many milliseconds share one signed-URL request. Default 15. */
	batchDelayMs?: number;
	/** Tries per request before giving up. Default 3. */
	attempts?: number;
	/** Wait before the second try; doubles for each try after that. Default 500. */
	retryDelayMs?: number;
	/** Per-try timeout. Default 30 s. */
	timeoutMs?: number;
	/** How long a signed URL is reused before asking for a new one. Default 5 minutes. */
	urlTtlMs?: number;
}

interface Deferred<T> {
	promise: Promise<T>;
	resolve: (value: T) => void;
	reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Server trouble and rate limits are worth another try; other client errors are not. */
const isRetryableStatus = (status: number): boolean => status >= 500 || status === 408 || status === 429;

async function errorFromResponse(res: Response, what: string): Promise<ImageRepoError> {
	let message = `${what} failed (HTTP ${res.status})`;
	let code: string | undefined;
	try {
		const body = (await res.json()) as { error?: unknown; code?: unknown };
		if (typeof body?.error === 'string' && body.error) message = body.error;
		if (typeof body?.code === 'string') code = body.code;
	} catch {
		// not JSON; keep the generic message
	}
	return new ImageRepoError(message, res.status, code);
}

export class ImageRepo implements ImageSource {
	private readonly fetchFn: typeof fetch;
	private readonly signedUrlRoute: string;
	private readonly uploadRoute: string;
	private readonly decode: (blob: Blob) => Promise<Bitmap>;
	private readonly batchDelayMs: number;
	private readonly attempts: number;
	private readonly retryDelayMs: number;
	private readonly timeoutMs: number;
	private readonly urlTtlMs: number;

	private readonly cache = new Map<string, Bitmap>();
	private readonly inflight = new Map<string, Promise<Bitmap>>();
	private readonly errors = new Map<string, unknown>();
	private readonly urls = new Map<string, { url: string; expires: number }>();
	private readonly listeners = new Set<(id: string) => void>();

	private urlQueue = new Map<string, Deferred<string>>();
	private urlTimer: ReturnType<typeof setTimeout> | null = null;

	constructor(opts: ImageRepoOptions = {}) {
		// Looked up at call time so the module can be imported where there is no fetch (and so a bare
		// reference to window.fetch is never called with the wrong receiver).
		this.fetchFn = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
		this.signedUrlRoute = opts.signedUrlRoute ?? ROUTES.image;
		this.uploadRoute = opts.uploadRoute ?? ROUTES.image;
		this.decode = opts.decode ?? blobToBitmap;
		this.batchDelayMs = opts.batchDelayMs ?? 15;
		this.attempts = Math.max(1, opts.attempts ?? 3);
		this.retryDelayMs = opts.retryDelayMs ?? 500;
		this.timeoutMs = opts.timeoutMs ?? 30_000;
		this.urlTtlMs = opts.urlTtlMs ?? 5 * 60_000;
	}

	/* ---------- ImageSource ---------- */

	peek(id: string): Bitmap | null {
		const hit = this.cache.get(id);
		if (hit) return hit;
		// Start a background load the first time only. A failed id is not retried on every repaint;
		// an explicit load() tries again.
		if (id && !isLocalImageId(id) && this.status(id) === 'idle') {
			this.load(id).catch(() => {});
		}
		return null;
	}

	load(id: string): Promise<Bitmap> {
		const hit = this.cache.get(id);
		if (hit) return Promise.resolve(hit);
		const pending = this.inflight.get(id);
		if (pending) return pending;
		if (!id) return Promise.reject(new ImageRepoError('No image id', undefined, 'invalid'));
		if (isLocalImageId(id)) {
			return Promise.reject(new ImageRepoError(`Local image ${id} is not in memory`, undefined, 'not_found'));
		}

		this.errors.delete(id);
		const promise = this.fetchImage(id).then(
			(bitmap) => {
				this.inflight.delete(id);
				const existing = this.cache.get(id);
				if (existing) {
					// put() supplied pixels while the download ran. Keep those; callers may already hold them.
					closeBitmap(bitmap);
					return existing;
				}
				this.cache.set(id, bitmap);
				this.emit(id);
				return bitmap;
			},
			(err) => {
				this.inflight.delete(id);
				this.errors.set(id, err);
				throw err;
			}
		);
		this.inflight.set(id, promise);
		return promise;
	}

	status(id: string): 'idle' | 'loading' | 'ready' | 'error' {
		if (this.cache.has(id)) return 'ready';
		if (this.inflight.has(id)) return 'loading';
		if (this.errors.has(id)) return 'error';
		return 'idle';
	}

	put(id: string, bitmap: Bitmap): void {
		this.cache.set(id, bitmap);
		this.errors.delete(id);
		this.emit(id);
	}

	async blob(id: string): Promise<Blob> {
		if (!isLocalImageId(id)) {
			try {
				const url = this.freshUrl(id) ?? (await this.signedUrl(id));
				return await this.download(url);
			} catch (err) {
				// Pixels registered with put() under a server-style id may not be stored yet.
				if (!this.cache.has(id)) throw err;
			}
		}
		const bitmap = this.cache.get(id);
		if (!bitmap) throw new ImageRepoError(`Image ${id} is not in memory`, undefined, 'not_found');
		return bitmapToBlob(bitmap, 'image/png');
	}

	async upload(source: Blob): Promise<{ id: string; width: number; height: number }> {
		const form = new FormData();
		const name = typeof (source as File).name === 'string' && (source as File).name ? (source as File).name : 'image';
		form.append('file', source, name);

		// Decode alongside the upload so the pixels are ready the moment the id is known.
		const decoded: Promise<Bitmap | null> = this.decode(source).catch(() => null);

		let res: Response;
		try {
			res = await this.fetchFn(this.uploadRoute, { method: 'POST', body: form });
		} catch (err) {
			void decoded.then(closeBitmap);
			throw err;
		}
		if (!res.ok) {
			void decoded.then(closeBitmap);
			throw await errorFromResponse(res, 'Upload');
		}
		const out = (await res.json()) as UploadImageResponse;
		if (!out || typeof out.id !== 'string' || !out.id) {
			void decoded.then(closeBitmap);
			throw new ImageRepoError('Upload reply had no image id', res.status, 'invalid');
		}
		const bitmap = await decoded;
		if (bitmap) this.put(out.id, bitmap);
		return { id: out.id, width: out.width, height: out.height };
	}

	release(ids: Iterable<string>): void {
		for (const id of ids) {
			const bitmap = this.cache.get(id);
			if (bitmap) closeBitmap(bitmap);
			this.cache.delete(id);
			this.urls.delete(id);
			this.errors.delete(id);
		}
	}

	onLoad(listener: (id: string) => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	/* ---------- extras ---------- */

	/** True when the pixels are in memory. Unlike peek(), never starts a load. */
	has(id: string): boolean {
		return this.cache.has(id);
	}

	/** Starts loading every id that is not in memory yet. Failures are ignored. */
	prefetch(ids: Iterable<string>): void {
		for (const id of ids) this.peek(id);
	}

	/** Ids currently held in memory. */
	cachedIds(): string[] {
		return [...this.cache.keys()];
	}

	/** Drops everything. */
	clear(): void {
		this.release([...this.cache.keys()]);
		this.urls.clear();
		this.errors.clear();
	}

	/* ---------- internals ---------- */

	private emit(id: string): void {
		for (const listener of [...this.listeners]) {
			try {
				listener(id);
			} catch (err) {
				console.error('ImageRepo listener failed', err);
			}
		}
	}

	private async fetchImage(id: string): Promise<Bitmap> {
		const cachedUrl = this.freshUrl(id);
		let blob: Blob;
		try {
			blob = await this.download(cachedUrl ?? (await this.signedUrl(id)));
		} catch (err) {
			this.urls.delete(id);
			// A remembered URL may simply have expired: sign once more and try again.
			if (!cachedUrl) throw err;
			blob = await this.download(await this.signedUrl(id));
		}
		return this.decode(blob);
	}

	private freshUrl(id: string): string | null {
		const hit = this.urls.get(id);
		if (!hit) return null;
		if (hit.expires <= Date.now()) {
			this.urls.delete(id);
			return null;
		}
		return hit.url;
	}

	/** Queues an id for the next signed-URL request. Ids queued within one tick share a request. */
	private signedUrl(id: string): Promise<string> {
		let entry = this.urlQueue.get(id);
		if (!entry) {
			entry = deferred<string>();
			this.urlQueue.set(id, entry);
			if (this.urlTimer === null) {
				this.urlTimer = setTimeout(() => this.flushUrlQueue(), this.batchDelayMs);
			}
		}
		return entry.promise;
	}

	private flushUrlQueue(): void {
		this.urlTimer = null;
		const queued = [...this.urlQueue];
		this.urlQueue = new Map();
		for (let i = 0; i < queued.length; i += SIGNED_URL_BATCH) {
			void this.signChunk(queued.slice(i, i + SIGNED_URL_BATCH));
		}
	}

	private async signChunk(chunk: [string, Deferred<string>][]): Promise<void> {
		try {
			const query = chunk.map(([id]) => encodeURIComponent(id)).join(',');
			const sep = this.signedUrlRoute.includes('?') ? '&' : '?';
			const body = await this.withRetry(async (signal) => {
				const res = await this.fetchFn(`${this.signedUrlRoute}${sep}ids=${query}`, { signal });
				if (!res.ok) throw await errorFromResponse(res, 'Image lookup');
				return (await res.json()) as SignedUrlsResponse;
			});
			const urls = body?.urls ?? {};
			const expires = Date.now() + this.urlTtlMs;
			for (const [id, entry] of chunk) {
				const url = urls[id];
				if (typeof url === 'string' && url) {
					this.urls.set(id, { url, expires });
					entry.resolve(url);
				} else {
					entry.reject(new ImageRepoError(`Image ${id} was not found`, 404, 'not_found'));
				}
			}
		} catch (err) {
			for (const [, entry] of chunk) entry.reject(err);
		}
	}

	private download(url: string): Promise<Blob> {
		return this.withRetry(async (signal) => {
			const res = await this.fetchFn(url, { signal });
			if (!res.ok) throw new ImageRepoError(`Image download failed (HTTP ${res.status})`, res.status);
			return res.blob();
		});
	}

	/** Runs a request up to `attempts` times with a doubling pause, each try under its own timeout. */
	private async withRetry<T>(run: (signal: AbortSignal | undefined) => Promise<T>): Promise<T> {
		let lastError: unknown;
		for (let attempt = 0; attempt < this.attempts; attempt++) {
			if (attempt > 0) await sleep(this.retryDelayMs * 2 ** (attempt - 1));
			const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
			const timer = controller ? setTimeout(() => controller.abort(), this.timeoutMs) : null;
			try {
				return await run(controller?.signal);
			} catch (err) {
				lastError = err;
				if (err instanceof ImageRepoError && err.status !== undefined && !isRetryableStatus(err.status)) break;
			} finally {
				if (timer !== null) clearTimeout(timer);
			}
		}
		throw lastError;
	}
}
