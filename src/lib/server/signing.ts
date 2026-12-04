/**
 * The server secret and HMAC-signed, expiring image links.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataDir, env } from './env';

const secrets = new Map<string, string>();

/** OMC_SECRET, or a random secret created once and kept in the data folder. */
export function serverSecret(): string {
	const configured = env('OMC_SECRET');
	if (configured) return configured;
	const dir = dataDir();
	const cached = secrets.get(dir);
	if (cached) return cached;
	const file = path.join(dir, 'secret.key');
	fs.mkdirSync(dir, { recursive: true });
	let secret: string;
	try {
		// 'wx' fails when the file exists, so two starting processes agree on one secret.
		secret = randomBytes(32).toString('hex');
		fs.writeFileSync(file, secret, { flag: 'wx', mode: 0o600 });
	} catch {
		secret = fs.readFileSync(file, 'utf8').trim();
	}
	secrets.set(dir, secret);
	return secret;
}

export function hmac(value: string): string {
	return createHmac('sha256', serverSecret()).update(value).digest('base64url');
}

export function safeEqual(a: string, b: string): boolean {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return x.length === y.length && timingSafeEqual(x, y);
}

/** Default lifetime of a signed image link. */
export const SIGNED_URL_TTL_MS = 10 * 60 * 1000;

export interface SignedParams {
	exp: number;
	sig: string;
}

/**
 * Sign an image id until at least `ttlMs` from now. The expiry is rounded up to a multiple of
 * half the lifetime, so repeated requests inside one window return the same link and the
 * browser cache can reuse the download.
 */
export function signImage(id: string, ttlMs = SIGNED_URL_TTL_MS, now = Date.now()): SignedParams {
	const step = Math.max(1000, Math.floor(ttlMs / 2));
	const exp = Math.ceil((now + ttlMs) / step) * step;
	return { exp, sig: hmac(`image:${id}:${exp}`) };
}

export function verifyImageSignature(id: string, exp: unknown, sig: unknown, now = Date.now()): boolean {
	const expiry = typeof exp === 'number' ? exp : Number(exp);
	if (typeof sig !== 'string' || !Number.isSafeInteger(expiry) || expiry <= now) return false;
	return safeEqual(sig, hmac(`image:${id}:${expiry}`));
}

export function signedImagePath(id: string, ttlMs = SIGNED_URL_TTL_MS): string {
	const { exp, sig } = signImage(id, ttlMs);
	return `/api/image/file/${encodeURIComponent(id)}?exp=${exp}&sig=${sig}`;
}
