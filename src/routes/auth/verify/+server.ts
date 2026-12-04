import { z } from 'zod';
import type { VerifyResponse } from '#lib/api/contract.ts';
import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, verifyLoginCode } from '#lib/server/auth.ts';
import { api, readJson, reply } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

const schema = z.object({
	email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
	code: z.string().trim().min(1).max(20)
});

/** POST /auth/verify { email, code } — check the code and start a session. */
export const POST: RequestHandler = api(async (event) => {
	const { email, code } = await readJson(event, schema);
	const { user, sessionToken } = await verifyLoginCode(email, code);
	event.cookies.set(SESSION_COOKIE, sessionToken, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		// Plain http is only used on a development machine.
		secure: event.url.protocol === 'https:',
		maxAge: SESSION_MAX_AGE_SECONDS
	});
	const body: VerifyResponse = { ok: true, user };
	return reply(body);
});
