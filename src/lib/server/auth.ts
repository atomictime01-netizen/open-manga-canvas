/**
 * Sign-in with an emailed 6-digit code, and cookie sessions.
 *
 * OAUTH HOOK POINT: to add an OAuth provider, write a redirect route and a callback route,
 * and have the callback call `findOrCreateUser(email)` and `createSession(user.id)` below,
 * then set the cookie exactly as /auth/verify does. Nothing else needs to change.
 */
import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { SessionUser } from '../api/contract';
import { grantCredits, STARTER_CREDITS } from './credits';
import { env, envFlag, isProduction } from './env';
import { fail } from './errors';
import { hmac, safeEqual } from './signing';
import { getStore, newId, type UserRecord } from './store';

export const SESSION_COOKIE = 'omc_session';
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
/** At most this many codes per address inside the window below. */
const MAX_REQUESTS = 5;
const REQUEST_WINDOW_MS = 15 * 60 * 1000;

export function normaliseEmail(email: string): string {
	return email.trim().toLowerCase();
}

const hashCode = (email: string, code: string) => hmac(`login:${email}:${code}`);
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

function toSessionUser(user: UserRecord): SessionUser {
	return { id: user.id, email: user.email, name: user.name, plan: user.plan };
}

async function deliverCode(email: string, code: string): Promise<void> {
	const webhook = env('OMC_EMAIL_WEBHOOK');
	if (!webhook) {
		console.info(`[openmangacanvas] sign-in code for ${email}: ${code}`);
		return;
	}
	const response = await fetch(webhook, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			to: email,
			subject: 'Your OpenMangaCanvas sign-in code',
			text: `Your OpenMangaCanvas sign-in code is ${code}. It expires in 10 minutes.`,
			code
		}),
		signal: AbortSignal.timeout(15_000)
	});
	if (!response.ok) throw new Error(`Email webhook answered ${response.status}`);
}

/**
 * Create a sign-in code for an address and deliver it.
 * Resolves to the code only where the caller may show it (local development).
 */
export async function requestLoginCode(rawEmail: string): Promise<{ devCode?: string }> {
	const email = normaliseEmail(rawEmail);
	const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
	const now = Date.now();

	await getStore().loginCodes.mutate((codes) => {
		const previous = codes.get(email);
		const requests = (previous?.requests ?? []).filter((at) => now - at < REQUEST_WINDOW_MS);
		if (requests.length >= MAX_REQUESTS) {
			fail(429, 'rate_limited', 'Too many codes requested. Please wait a few minutes and try again.');
		}
		codes.set(email, {
			id: email,
			codeHash: hashCode(email, code),
			expiresAt: new Date(now + CODE_TTL_MS).toISOString(),
			attempts: 0,
			requests: [...requests, now]
		});
	});

	try {
		await deliverCode(email, code);
	} catch (error) {
		console.error('[openmangacanvas] could not deliver the sign-in code:', error);
		fail(502, 'email_failed', 'The sign-in email could not be sent. Please try again.');
	}

	const mayReveal = !env('OMC_EMAIL_WEBHOOK') && (!isProduction() || envFlag('OMC_ALLOW_DEV_CODE'));
	return mayReveal ? { devCode: code } : {};
}

/** Find the account for an address, creating it (with starter credits) on first sign-in. */
export async function findOrCreateUser(rawEmail: string): Promise<SessionUser> {
	const email = normaliseEmail(rawEmail);
	const { user, created } = await getStore().users.mutate((users) => {
		for (const existing of users.values()) {
			if (existing.email === email) return { user: existing, created: false };
		}
		const fresh: UserRecord = {
			id: newId(),
			email,
			name: email.split('@')[0] || 'Artist',
			plan: 'free',
			createdAt: new Date().toISOString()
		};
		users.set(fresh.id, fresh);
		return { user: fresh, created: true };
	});
	if (created) await grantCredits(user.id, STARTER_CREDITS, 'Welcome credits');
	return toSessionUser(user);
}

/** Create a session and return the cookie value. Only its hash is stored. */
export async function createSession(userId: string): Promise<string> {
	const token = randomBytes(32).toString('base64url');
	const now = Date.now();
	await getStore().sessions.mutate((sessions) => {
		for (const [id, session] of sessions) {
			if (Date.parse(session.expiresAt) <= now) sessions.delete(id);
		}
		sessions.set(hashToken(token), {
			id: hashToken(token),
			userId,
			createdAt: new Date(now).toISOString(),
			expiresAt: new Date(now + SESSION_MAX_AGE_SECONDS * 1000).toISOString()
		});
	});
	return token;
}

/** Check a sign-in code. On success the code is used up and a session is created. */
export async function verifyLoginCode(
	rawEmail: string,
	rawCode: string
): Promise<{ user: SessionUser; sessionToken: string }> {
	const email = normaliseEmail(rawEmail);
	const code = rawCode.replace(/\s+/g, '');
	const now = Date.now();

	const outcome = await getStore().loginCodes.mutate((codes) => {
		const record = codes.get(email);
		if (!record || !record.codeHash) return 'missing' as const;
		if (Date.parse(record.expiresAt) <= now) {
			codes.set(email, { ...record, codeHash: null });
			return 'expired' as const;
		}
		if (record.attempts >= MAX_ATTEMPTS) {
			codes.set(email, { ...record, codeHash: null });
			return 'locked' as const;
		}
		if (!safeEqual(record.codeHash, hashCode(email, code))) {
			const attempts = record.attempts + 1;
			codes.set(email, { ...record, attempts, codeHash: attempts >= MAX_ATTEMPTS ? null : record.codeHash });
			return attempts >= MAX_ATTEMPTS ? ('locked' as const) : ('wrong' as const);
		}
		// Keep the request times so the rate limit still applies after a successful sign-in.
		codes.set(email, { ...record, codeHash: null });
		return 'ok' as const;
	});

	if (outcome === 'missing') fail(400, 'invalid_code', 'Request a new sign-in code first.');
	if (outcome === 'expired') fail(400, 'expired_code', 'That code has expired. Request a new one.');
	if (outcome === 'locked') fail(429, 'too_many_attempts', 'Too many wrong codes. Request a new one.');
	if (outcome === 'wrong') fail(400, 'invalid_code', 'That code is not correct.');

	const user = await findOrCreateUser(email);
	return { user, sessionToken: await createSession(user.id) };
}

/** The signed-in user for a cookie value, or null. */
export async function getSessionUser(token: string | undefined): Promise<SessionUser | null> {
	if (!token || token.length > 200) return null;
	const store = getStore();
	const session = await store.sessions.get(hashToken(token));
	if (!session) return null;
	if (Date.parse(session.expiresAt) <= Date.now()) {
		await store.sessions.delete(session.id);
		return null;
	}
	const user = await store.users.get(session.userId);
	return user ? toSessionUser(user) : null;
}

export async function destroySession(token: string | undefined): Promise<void> {
	if (token) await getStore().sessions.delete(hashToken(token));
}
