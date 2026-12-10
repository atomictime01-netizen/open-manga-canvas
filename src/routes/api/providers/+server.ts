import type { ProviderStatusResponse } from '#lib/api/providers.ts';
import { api, reply, requireUser } from '#lib/server/http.ts';
import { providerStatus } from '#lib/server/providers/keys.ts';
import type { RequestHandler } from './$types';

/**
 * GET /api/providers — which image services the server holds keys for, what draws by default,
 * and whether users may bring their own keys. Never returns a key.
 */
export const GET: RequestHandler = api((event) => {
	requireUser(event);
	const body: ProviderStatusResponse = providerStatus();
	return reply(body);
});
