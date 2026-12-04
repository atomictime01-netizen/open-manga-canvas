import type { CreditsResponse } from '#lib/api/contract.ts';
import { getBalance } from '#lib/server/credits.ts';
import { api, reply, requireUser } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** GET /api/credits — the current balance and plan. */
export const GET: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const body: CreditsResponse = { balance: await getBalance(user.id), plan: user.plan };
	return reply(body);
});
