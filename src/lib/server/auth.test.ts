import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { destroySession, getSessionUser, requestLoginCode, verifyLoginCode } from './auth';
import { getBalance, STARTER_CREDITS } from './credits';
import { useTempDataDir } from './testing';

useTempDataDir();

const EMAIL = 'reader@example.test';
const ENV_KEYS = ['NODE_ENV', 'OMC_ALLOW_DEV_CODE', 'OMC_EMAIL_WEBHOOK'] as const;
const saved = new Map<string, string | undefined>();

beforeEach(() => {
	for (const key of ENV_KEYS) saved.set(key, process.env[key]);
	process.env.NODE_ENV = 'test';
	delete process.env.OMC_ALLOW_DEV_CODE;
	delete process.env.OMC_EMAIL_WEBHOOK;
	vi.spyOn(console, 'info').mockImplementation(() => undefined);
});

afterEach(() => {
	for (const key of ENV_KEYS) {
		const value = saved.get(key);
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('sign-in with a code', () => {
	it('signs a new user in, grants the starter credits once, and keeps the session', async () => {
		const { devCode } = await requestLoginCode(`  ${EMAIL.toUpperCase()} `);
		expect(devCode).toMatch(/^\d{6}$/);

		const { user, sessionToken } = await verifyLoginCode(EMAIL, devCode!);
		expect(user.email).toBe(EMAIL);
		expect(await getBalance(user.id)).toBe(STARTER_CREDITS);
		expect(await getSessionUser(sessionToken)).toEqual(user);

		// Signing in again finds the same account and grants nothing more.
		const again = await requestLoginCode(EMAIL);
		const second = await verifyLoginCode(EMAIL, again.devCode!);
		expect(second.user.id).toBe(user.id);
		expect(await getBalance(user.id)).toBe(STARTER_CREDITS);

		await destroySession(sessionToken);
		expect(await getSessionUser(sessionToken)).toBeNull();
		expect(await getSessionUser(second.sessionToken)).toEqual(user);
		expect(await getSessionUser('not-a-token')).toBeNull();
		expect(await getSessionUser(undefined)).toBeNull();
	});

	it('uses a code up', async () => {
		const { devCode } = await requestLoginCode(EMAIL);
		await verifyLoginCode(EMAIL, devCode!);
		await expect(verifyLoginCode(EMAIL, devCode!)).rejects.toMatchObject({ status: 400, code: 'invalid_code' });
	});

	it('rejects a wrong code and locks after five wrong tries', async () => {
		const { devCode } = await requestLoginCode(EMAIL);
		const wrong = devCode === '000000' ? '000001' : '000000';
		for (let i = 0; i < 4; i++) {
			await expect(verifyLoginCode(EMAIL, wrong)).rejects.toMatchObject({ status: 400, code: 'invalid_code' });
		}
		await expect(verifyLoginCode(EMAIL, wrong)).rejects.toMatchObject({ status: 429, code: 'too_many_attempts' });
		// Even the right code is no use now.
		await expect(verifyLoginCode(EMAIL, devCode!)).rejects.toMatchObject({ code: 'invalid_code' });
	});

	it('rejects an expired code', async () => {
		const { devCode } = await requestLoginCode(EMAIL);
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			vi.setSystemTime(Date.now() + 11 * 60 * 1000);
			await expect(verifyLoginCode(EMAIL, devCode!)).rejects.toMatchObject({ status: 400, code: 'expired_code' });
		} finally {
			vi.useRealTimers();
		}
	});

	it('limits how many codes one address can ask for', async () => {
		for (let i = 0; i < 5; i++) await requestLoginCode(EMAIL);
		await expect(requestLoginCode(EMAIL)).rejects.toMatchObject({ status: 429, code: 'rate_limited' });
		// Another address is not affected.
		await expect(requestLoginCode('someone-else@example.test')).resolves.toBeDefined();
	});

	it('never returns the code in production', async () => {
		process.env.NODE_ENV = 'production';
		expect(await requestLoginCode(EMAIL)).toEqual({});
	});

	it('returns the code in production only when explicitly allowed', async () => {
		process.env.NODE_ENV = 'production';
		process.env.OMC_ALLOW_DEV_CODE = '1';
		expect((await requestLoginCode(EMAIL)).devCode).toMatch(/^\d{6}$/);
	});

	it('sends the code to the email webhook and keeps it out of the answer', async () => {
		process.env.OMC_EMAIL_WEBHOOK = 'http://mail.test/send';
		const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('{}', { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);

		expect(await requestLoginCode(EMAIL)).toEqual({});
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('http://mail.test/send');
		const body = JSON.parse(String(init?.body)) as { to: string; code: string; text: string };
		expect(body.to).toBe(EMAIL);
		expect(body.code).toMatch(/^\d{6}$/);
		expect(body.text).toContain(body.code);

		const { user } = await verifyLoginCode(EMAIL, body.code);
		expect(user.email).toBe(EMAIL);
	});
});
