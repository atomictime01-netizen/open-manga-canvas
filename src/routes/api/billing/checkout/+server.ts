import { z } from 'zod';
import { startCheckout } from '#lib/server/billing.ts';
import { api, readJson, requireUser } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

const schema = z.object({ kind: z.enum(['plan', 'pack']), id: z.string().min(1).max(80) });

/**
 * POST /api/billing/checkout `CheckoutRequest` — would answer `CheckoutResponse` with the
 * payment page to open. Payments are not built yet, so this always answers 501
 * `not_configured` (400 `invalid` for an unknown plan or pack).
 */
export const POST: RequestHandler = api(async (event) => {
	requireUser(event);
	return startCheckout(await readJson(event, schema));
});
