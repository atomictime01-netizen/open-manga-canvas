import { fail, notFound } from '#lib/server/errors.ts';
import { api, bytesResponse } from '#lib/server/http.ts';
import { getImageRecord, readImageBytes } from '#lib/server/images.ts';
import { verifyImageSignature } from '#lib/server/signing.ts';
import type { RequestHandler } from './$types';

/**
 * GET /api/image/file/{id}?exp=&sig= — the image bytes. The signature (made by
 * GET /api/image or a page load) is the permission, so no session is needed.
 */
export const GET: RequestHandler = api(async (event) => {
	const { id } = event.params;
	const exp = Number(event.url.searchParams.get('exp'));
	if (!verifyImageSignature(id, exp, event.url.searchParams.get('sig'))) {
		fail(403, 'forbidden', 'This image link is not valid any more.');
	}
	const record = await getImageRecord(id);
	const bytes = record ? await readImageBytes(record) : null;
	if (!record || !bytes) notFound('Image not found.');

	// The browser may reuse the download until the link expires.
	const seconds = Math.max(0, Math.floor((exp - Date.now()) / 1000));
	return bytesResponse(bytes, {
		'content-type': record.mime,
		'cache-control': `private, max-age=${seconds}, immutable`,
		'x-content-type-options': 'nosniff'
	});
});
