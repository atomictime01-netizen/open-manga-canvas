import type { ModelsResponse } from '#lib/api/contract.ts';
import { api, reply, requireUser } from '#lib/server/http.ts';
import { modelsResponse } from '#lib/server/models.ts';
import type { RequestHandler } from './$types';

/** GET /api/models — the model catalogue and the LoRA list. */
export const GET: RequestHandler = api((event) => {
	requireUser(event);
	const body: ModelsResponse = modelsResponse();
	return reply(body);
});
