import { redirect } from '@sveltejs/kit';
import type { AuthPageData } from '#lib/api/pages.ts';
import { safeNext } from '#lib/server/http.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }): AuthPageData => {
	const next = safeNext(url.searchParams.get('next'));
	if (locals.user) redirect(303, next);
	return { next };
};
