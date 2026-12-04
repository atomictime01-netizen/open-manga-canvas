import { redirect } from '@sveltejs/kit';
import type { OkResponse } from '#lib/api/pages.ts';
import { destroySession, SESSION_COOKIE } from '#lib/server/auth.ts';
import { api, reply } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/**
 * POST /auth/logout — end the session. A fetch gets `{ ok: true }`; a plain HTML form post
 * is sent back to the home page.
 */
export const POST: RequestHandler = api(async (event) => {
	await destroySession(event.cookies.get(SESSION_COOKIE));
	event.cookies.delete(SESSION_COOKIE, { path: '/' });
	const accept = event.request.headers.get('accept') ?? '';
	if (accept.includes('text/html') && !accept.includes('application/json')) redirect(303, '/');
	const body: OkResponse = { ok: true };
	return reply(body);
});
