import type { RecoverResponse } from '#lib/api/contract.ts';
import { api, reply, requireUser } from '#lib/server/http.ts';
import { recoverJob } from '#lib/server/jobs.ts';
import type { RequestHandler } from './$types';

/**
 * GET /api/diffusion/recover?debit= — the stored outcome of a generation, by the ledger id
 * from its first stream line. `UNKNOWN` when the id is not one of the caller's jobs.
 */
export const GET: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const body: RecoverResponse = await recoverJob(user.id, event.url.searchParams.get('debit') ?? '');
	return reply(body);
});
