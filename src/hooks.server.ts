import { json, redirect } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import type { ApiError } from '#lib/api/contract.ts';
import { getSessionUser, SESSION_COOKIE } from '#lib/server/auth.ts';

/** API routes that answer without a session. */
function isOpenApiRoute(pathname: string): boolean {
	// Image files are protected by their signature, so <img> works wherever the link is used.
	if (pathname.startsWith('/api/image/file/')) return true;
	// Reports `user: null` instead of failing, so a page can ask "who am I?" quietly.
	return pathname === '/api/session';
}

/** Pages that need a signed-in user. */
function isPrivatePage(pathname: string): boolean {
	return ['/dashboard', '/editor'].some((root) => pathname === root || pathname.startsWith(`${root}/`));
}

export const handle: Handle = async ({ event, resolve }) => {
	// OAUTH HOOK POINT: an OAuth sign-in ends by creating the same session cookie (see
	// src/lib/server/auth.ts), so nothing here changes when a provider is added.
	event.locals.user = await getSessionUser(event.cookies.get(SESSION_COOKIE));

	const { pathname, search } = event.url;
	if (!event.locals.user) {
		if (pathname.startsWith('/api/') && !isOpenApiRoute(pathname)) {
			const body: ApiError = { error: 'Sign in to continue.', code: 'unauthorized' };
			return json(body, { status: 401, headers: { 'cache-control': 'no-store' } });
		}
		if (isPrivatePage(pathname)) {
			redirect(303, `/auth?next=${encodeURIComponent(pathname + search)}`);
		}
	}

	return resolve(event);
};
