import { z } from 'zod';
import type { ProviderCheckResponse } from '#lib/api/providers.ts';
import { fail } from '#lib/server/errors.ts';
import { api, readJson, reply, requireUser } from '#lib/server/http.ts';
import { checkKey } from '#lib/server/providers/cloud/index.ts';
import { readUserKeys, userKeysAllowed } from '#lib/server/providers/keys.ts';
import type { RequestHandler } from './$types';

const body = z.object({ service: z.enum(['replicate', 'fal', 'stability', 'openai', 'anthropic']) });

/**
 * POST /api/providers/check — try the user's own key for one service with a free, read-only
 * call (account or model list). The key comes from the BYOK header, not the body.
 */
export const POST: RequestHandler = api(async (event) => {
	requireUser(event);
	const { service } = await readJson(event, body);
	if (!userKeysAllowed()) fail(403, 'forbidden', 'This server does not accept personal API keys.');
	const key = readUserKeys(event)?.keys[service];
	if (!key) fail(400, 'invalid', 'Save a key for this service first.');
	const result: ProviderCheckResponse = await checkKey(service, key, event.request.signal);
	return reply(result);
});
