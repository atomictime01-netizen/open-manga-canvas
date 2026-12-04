import type { CreditHistoryResponse } from '#lib/api/contract.ts';
import { creditHistory } from '#lib/server/credits.ts';
import { api, reply, requireUser } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** GET /api/credit_history — the newest 200 ledger rows, newest first. */
export const GET: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const body: CreditHistoryResponse = { entries: await creditHistory(user.id) };
	return reply(body);
});
