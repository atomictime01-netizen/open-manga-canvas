import { describe, expect, it } from 'vitest';
import { SIGNED_URL_TTL_MS, signedImagePath, signImage, verifyImageSignature } from './signing';
import { useTempDataDir } from './testing';

useTempDataDir();

const NOW = Date.UTC(2026, 0, 15, 12, 0, 0);

describe('signed image links', () => {
	it('accepts a fresh signature', () => {
		const { exp, sig } = signImage('image-1', SIGNED_URL_TTL_MS, NOW);
		expect(exp).toBeGreaterThanOrEqual(NOW + SIGNED_URL_TTL_MS);
		expect(verifyImageSignature('image-1', exp, sig, NOW)).toBe(true);
		// The query string arrives as text.
		expect(verifyImageSignature('image-1', String(exp), sig, NOW + 60_000)).toBe(true);
	});

	it('rejects a signature for another image, another expiry or a changed signature', () => {
		const { exp, sig } = signImage('image-1', SIGNED_URL_TTL_MS, NOW);
		expect(verifyImageSignature('image-2', exp, sig, NOW)).toBe(false);
		expect(verifyImageSignature('image-1', exp + 600_000, sig, NOW)).toBe(false);
		const flipped = (sig[0] === 'a' ? 'b' : 'a') + sig.slice(1);
		expect(verifyImageSignature('image-1', exp, flipped, NOW)).toBe(false);
		expect(verifyImageSignature('image-1', exp, sig.slice(0, -2), NOW)).toBe(false);
		expect(verifyImageSignature('image-1', exp, undefined, NOW)).toBe(false);
		expect(verifyImageSignature('image-1', 'soon', sig, NOW)).toBe(false);
	});

	it('rejects an expired signature', () => {
		const { exp, sig } = signImage('image-1', SIGNED_URL_TTL_MS, NOW);
		expect(verifyImageSignature('image-1', exp, sig, exp - 1)).toBe(true);
		expect(verifyImageSignature('image-1', exp, sig, exp)).toBe(false);
		expect(verifyImageSignature('image-1', exp, sig, exp + 1)).toBe(false);
	});

	it('gives the same link for requests close together', () => {
		const first = signImage('image-1', SIGNED_URL_TTL_MS, NOW + 1_000);
		const second = signImage('image-1', SIGNED_URL_TTL_MS, NOW + 9_000);
		expect(second).toEqual(first);
	});

	it('builds a path the verifier accepts', () => {
		const url = new URL(signedImagePath('image-1'), 'http://localhost');
		expect(url.pathname).toBe('/api/image/file/image-1');
		expect(verifyImageSignature('image-1', url.searchParams.get('exp'), url.searchParams.get('sig'))).toBe(true);
	});

	it('does not accept a signature made with another server secret', () => {
		const { exp, sig } = signImage('image-1', SIGNED_URL_TTL_MS, NOW);
		process.env.OMC_SECRET = 'a-different-secret-for-this-test';
		try {
			expect(verifyImageSignature('image-1', exp, sig, NOW)).toBe(false);
		} finally {
			delete process.env.OMC_SECRET;
		}
	});
});
