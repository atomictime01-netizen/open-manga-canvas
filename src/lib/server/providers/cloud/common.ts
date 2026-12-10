/**
 * Plumbing shared by the cloud adapters: calling a service, turning its errors into sentences a
 * user can act on, waiting between polls, downloading results, and preparing images.
 *
 * Keys never appear in an error message: every message passes through `redact` first.
 */
import { decodePng, encodePng } from '../../png';
import { sniffImage } from '../../imagesize';

/** Largest result accepted from a service. */
export const MAX_RESULT_BYTES = 40 * 1024 * 1024;

/** A failure a user can read. `status` is the service's HTTP status, 0 when none arrived. */
export class ProviderError extends Error {
	constructor(
		message: string,
		readonly status = 0
	) {
		super(message);
		this.name = 'ProviderError';
	}
}

/** Remove the key, and anything shaped like a bearer token, from text that will be shown or logged. */
export function redact(text: string, key?: string): string {
	let out = text;
	if (key && key.length >= 6) out = out.split(key).join('[key]');
	return out.replace(/\b(r8_|sk-ant-|sk-|key-)[A-Za-z0-9_\-:.]{6,}/g, '[key]').slice(0, 500);
}

/** A sentence for an HTTP failure from a service, with its own detail when it sent one. */
export function describeFailure(service: string, status: number, detail: string | undefined, key?: string): string {
	const said = detail ? ` (${redact(detail, key)})` : '';
	switch (status) {
		case 401:
			return `${service} did not accept the API key. Check it in API keys${said}.`;
		case 402:
			return `${service} says the account has no credit left. Top it up on ${service}'s site${said}.`;
		case 403:
			return `${service} refused the request. The key may lack access to this model, or the content was blocked${said}.`;
		case 404:
			return `${service} could not find the model. It may have been renamed or retired${said}.`;
		case 413:
			return `${service} says the image is too large. Try a smaller picture${said}.`;
		case 422:
		case 400:
			return `${service} rejected the request${said}.`;
		case 429:
			return `${service} is rate limiting this key. Wait a moment and try again${said}.`;
		default:
			if (status >= 500) return `${service} had a server error (${status}). Try again shortly${said}.`;
			return `${service} answered ${status}${said}.`;
	}
}

/** Pull a human message out of the usual error body shapes. */
export function errorDetail(body: unknown): string | undefined {
	if (!body || typeof body !== 'object') return typeof body === 'string' && body ? body : undefined;
	const b = body as Record<string, unknown>;
	const pick = (v: unknown): string | undefined => {
		if (typeof v === 'string' && v.trim()) return v.trim();
		if (Array.isArray(v)) {
			const parts = v.map((item) => (typeof item === 'string' ? item : item && typeof item === 'object' ? pick((item as Record<string, unknown>).msg ?? (item as Record<string, unknown>).message) : undefined));
			const joined = parts.filter(Boolean).join('; ');
			return joined || undefined;
		}
		if (v && typeof v === 'object') return pick((v as Record<string, unknown>).message ?? (v as Record<string, unknown>).detail);
		return undefined;
	};
	return pick(b.detail) ?? pick(b.error) ?? pick(b.errors) ?? pick(b.message) ?? pick(b.name) ?? pick(b.title);
}

export interface CallOptions {
	service: string;
	key: string;
	signal: AbortSignal;
	/** Per-call limit. Default 120 s. */
	timeoutMs?: number;
	fetch?: typeof fetch;
}

/** fetch with a timeout joined to the job's signal, and network failures as ProviderErrors. */
export async function call(url: string, init: RequestInit, opts: CallOptions): Promise<Response> {
	const doFetch = opts.fetch ?? fetch;
	const signal = AbortSignal.any([opts.signal, AbortSignal.timeout(opts.timeoutMs ?? 120_000)]);
	try {
		return await doFetch(url, { ...init, signal });
	} catch (error) {
		if (opts.signal.aborted) throw opts.signal.reason instanceof Error ? opts.signal.reason : new ProviderError('The job was stopped.');
		const reason = error instanceof Error ? error.message : String(error);
		if (signal.aborted) throw new ProviderError(`${opts.service} took too long to answer.`);
		throw new ProviderError(`Could not reach ${opts.service} (${redact(reason, opts.key)}).`);
	}
}

/** Read a JSON reply, failing with a readable message on any non-2xx status. */
export async function jsonOrFail<T>(response: Response, opts: Pick<CallOptions, 'service' | 'key'>): Promise<T> {
	const text = await response.text().catch(() => '');
	let body: unknown = text;
	try {
		body = text ? JSON.parse(text) : {};
	} catch {
		// Not JSON: keep the text as the detail.
	}
	if (!response.ok) throw new ProviderError(describeFailure(opts.service, response.status, errorDetail(body), opts.key), response.status);
	return body as T;
}

/** Wait, but stop at once when the job is cancelled. */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) return reject(signal.reason ?? new ProviderError('The job was stopped.'));
		const timer = setTimeout(() => {
			signal.removeEventListener('abort', stop);
			resolve();
		}, ms);
		const stop = () => {
			clearTimeout(timer);
			reject(signal.reason ?? new ProviderError('The job was stopped.'));
		};
		signal.addEventListener('abort', stop, { once: true });
	});
}

/** Tests poll without waiting. */
const POLL_SCALE = process.env.VITEST ? 0 : 1;

/** Poll delay that starts quick and settles at `max`. */
export function backoff(attempt: number, min = 800, max = 3000): number {
	return Math.min(max, Math.round(min * 1.35 ** attempt)) * POLL_SCALE;
}

/**
 * Download a result. Only https links, only images, at most MAX_RESULT_BYTES. The link comes from
 * the service's own reply; no key is sent with it unless `headers` says so (fal's private files).
 */
export async function download(url: string, opts: CallOptions & { headers?: Record<string, string> }): Promise<Uint8Array> {
	if (url.startsWith('data:')) return fromDataUrl(url, opts.service);
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new ProviderError(`${opts.service} returned a link that is not valid.`);
	}
	if (parsed.protocol !== 'https:') throw new ProviderError(`${opts.service} returned a link that is not https.`);
	const response = await call(parsed.href, { headers: opts.headers }, { ...opts, timeoutMs: opts.timeoutMs ?? 120_000 });
	if (!response.ok) throw new ProviderError(`Could not download the picture from ${opts.service} (${response.status}).`, response.status);
	const length = Number(response.headers.get('content-length'));
	if (Number.isFinite(length) && length > MAX_RESULT_BYTES) throw new ProviderError(`${opts.service} returned a picture larger than 40 MB.`);
	const bytes = new Uint8Array(await response.arrayBuffer());
	return checkImage(bytes, opts.service);
}

export function checkImage(bytes: Uint8Array, service: string): Uint8Array {
	if (bytes.length > MAX_RESULT_BYTES) throw new ProviderError(`${service} returned a picture larger than 40 MB.`);
	if (!sniffImage(bytes)) throw new ProviderError(`${service} returned something that is not a PNG, JPEG or WebP picture.`);
	return bytes;
}

export function fromBase64(base64: string, service: string): Uint8Array {
	return checkImage(new Uint8Array(Buffer.from(base64, 'base64')), service);
}

function fromDataUrl(url: string, service: string): Uint8Array {
	const comma = url.indexOf(',');
	if (comma < 0 || !url.slice(0, comma).endsWith(';base64')) throw new ProviderError(`${service} returned a data link that is not base64.`);
	return fromBase64(url.slice(comma + 1), service);
}

export function mimeOf(bytes: Uint8Array): string {
	return sniffImage(bytes)?.mime ?? 'image/png';
}

export function extensionOf(bytes: Uint8Array): string {
	const mime = mimeOf(bytes);
	return mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png';
}

export function toDataUrl(bytes: Uint8Array): string {
	return `data:${mimeOf(bytes)};base64,${Buffer.from(bytes).toString('base64')}`;
}

export function toBlob(bytes: Uint8Array): Blob {
	return new Blob([new Uint8Array(bytes)], { type: mimeOf(bytes) });
}

/* ---------- sizes ---------- */

/** Pick the allowed "w:h" ratio closest to a size (compared on a log scale). */
export function nearestAspect(width: number, height: number, allowed: readonly string[]): string {
	const target = Math.log(width / height);
	let best = allowed[0];
	let bestDistance = Infinity;
	for (const ratio of allowed) {
		const [w, h] = ratio.split(':').map(Number);
		const distance = Math.abs(Math.log(w / h) - target);
		if (distance < bestDistance) {
			best = ratio;
			bestDistance = distance;
		}
	}
	return best;
}

/** Round a size to a multiple of `step` inside [min, max], keeping the shape. */
export function snapSide(value: number, step = 64, min = 256, max = 2048): number {
	return Math.min(max, Math.max(min, Math.round(value / step) * step));
}

/** Pick the allowed "WxH" size closest in shape to a size. */
export function nearestSize(width: number, height: number, allowed: readonly string[]): string {
	const target = Math.log(width / height);
	let best = allowed[0];
	let bestDistance = Infinity;
	for (const size of allowed) {
		const [w, h] = size.split('x').map(Number);
		const distance = Math.abs(Math.log(w / h) - target);
		if (distance < bestDistance) {
			best = size;
			bestDistance = distance;
		}
	}
	return best;
}

/* ---------- masks ---------- */

/**
 * The editor's mask is white where the picture should change. Some services want the opposite
 * convention; OpenAI wants transparency where it may paint. Both are made here from a PNG mask.
 */
export async function maskToAlpha(mask: Uint8Array, service: string): Promise<Uint8Array> {
	const decoded = decodeMask(mask, service);
	const out = new Uint8ClampedArray(decoded.width * decoded.height * 4);
	for (let i = 0; i < decoded.width * decoded.height; i++) {
		const lum = luminance(decoded.data, i);
		out[i * 4 + 3] = lum >= 128 ? 0 : 255;
	}
	return encodePng(out, decoded.width, decoded.height);
}

/** Black where it was white and the other way round, for "keep" masks. */
export async function invertMask(mask: Uint8Array, service: string): Promise<Uint8Array> {
	const decoded = decodeMask(mask, service);
	const out = new Uint8ClampedArray(decoded.width * decoded.height * 4);
	for (let i = 0; i < decoded.width * decoded.height; i++) {
		const v = 255 - luminance(decoded.data, i);
		out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v;
		out[i * 4 + 3] = 255;
	}
	return encodePng(out, decoded.width, decoded.height);
}

/** A plain black-and-white PNG of the mask (drops any alpha the editor left in it). */
export async function flattenMask(mask: Uint8Array, service: string): Promise<Uint8Array> {
	const decoded = decodeMask(mask, service);
	const out = new Uint8ClampedArray(decoded.width * decoded.height * 4);
	for (let i = 0; i < decoded.width * decoded.height; i++) {
		const v = luminance(decoded.data, i) >= 128 ? 255 : 0;
		out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v;
		out[i * 4 + 3] = 255;
	}
	return encodePng(out, decoded.width, decoded.height);
}

function decodeMask(mask: Uint8Array, service: string) {
	try {
		return decodePng(mask);
	} catch {
		throw new ProviderError(`The mask must be a PNG to send it to ${service}.`);
	}
}

/** Brightness of pixel i, treating transparent pixels as black. */
function luminance(rgba: Uint8ClampedArray, i: number): number {
	const a = rgba[i * 4 + 3] / 255;
	return Math.round((0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]) * a);
}
