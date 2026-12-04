import { notFound } from '#lib/server/errors.ts';
import { api, bytesResponse, requireUser } from '#lib/server/http.ts';
import { getOwnedImage, readImageBytes } from '#lib/server/images.ts';
import type { RequestHandler } from './$types';

/** GET /api/image/download?id= — one of the user's images as a file download. */
export const GET: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const record = await getOwnedImage(user.id, event.url.searchParams.get('id') ?? '');
	const bytes = record ? await readImageBytes(record) : null;
	if (!record || !bytes) notFound('Image not found.');
	return bytesResponse(bytes, {
		'content-type': record.mime,
		'content-disposition': `attachment; filename="openmangacanvas-${record.id.slice(0, 8)}.${record.ext}"`,
		'cache-control': 'private, no-store',
		'x-content-type-options': 'nosniff'
	});
});
