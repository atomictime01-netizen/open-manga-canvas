import type { GalleryResponse } from '#lib/api/contract.ts';
import { api, reply, requireUser } from '#lib/server/http.ts';
import { GALLERY_PAGE_DEFAULT, listGallery } from '#lib/server/images.ts';
import type { RequestHandler } from './$types';

/** GET /api/images?cursor=&limit= — the user's generated images, newest first (limit 1 to 100, default 30). */
export const GET: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const limit = Number(event.url.searchParams.get('limit')) || GALLERY_PAGE_DEFAULT;
	const body: GalleryResponse = await listGallery(user.id, event.url.searchParams.get('cursor') || null, limit);
	return reply(body);
});
