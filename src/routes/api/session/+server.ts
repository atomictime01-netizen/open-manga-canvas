import type { SessionResponse } from '#lib/api/pages.ts';
import { api, reply } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** GET /api/session — the signed-in user, or `user: null`. */
export const GET: RequestHandler = api((event) => {
	const body: SessionResponse = { user: event.locals.user };
	return reply(body);
});
