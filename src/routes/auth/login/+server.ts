import { z } from 'zod';
import type { LoginResponse } from '#lib/api/contract.ts';
import { requestLoginCode } from '#lib/server/auth.ts';
import { api, readJson, reply } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

const schema = z.object({ email: z.string().trim().toLowerCase().max(254).pipe(z.email()) });

/** POST /auth/login { email } — create and deliver a 6-digit sign-in code. */
export const POST: RequestHandler = api(async (event) => {
	const { email } = await readJson(event, schema);
	const { devCode } = await requestLoginCode(email);
	const body: LoginResponse = devCode ? { ok: true, devCode } : { ok: true };
	return reply(body);
});
