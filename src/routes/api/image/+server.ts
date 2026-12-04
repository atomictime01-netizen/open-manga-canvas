import { z } from 'zod';
import { SIGNED_URL_BATCH, type SignedUrlsResponse, type UploadImageResponse } from '#lib/api/contract.ts';
import { fail } from '#lib/server/errors.ts';
import { api, parse, reply, requireUser } from '#lib/server/http.ts';
import { decodeDataUrl, MAX_IMAGE_BYTES, signedUrlsFor, storeImage } from '#lib/server/images.ts';
import type { RequestHandler } from './$types';

const jsonSchema = z.object({ dataUrl: z.string().min(16) });

/**
 * POST /api/image — upload a PNG, JPEG or WebP of at most 25 MB, either as the multipart
 * field `file` or as JSON `{ dataUrl }`.
 */
export const POST: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const { request } = event;

	// A base64 data URL is a third larger than the image it carries.
	const declared = Number(request.headers.get('content-length'));
	if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES * 1.4 + 4096) {
		fail(413, 'too_large', 'Images can be at most 25 MB.');
	}

	let bytes: Uint8Array;
	if ((request.headers.get('content-type') ?? '').includes('multipart/form-data')) {
		const form = await request.formData().catch(() => null);
		const file = form?.get('file');
		if (!(file instanceof File)) fail(400, 'invalid', 'Send the image in the form field "file".');
		if (file.size > MAX_IMAGE_BYTES) fail(413, 'too_large', 'Images can be at most 25 MB.');
		bytes = new Uint8Array(await file.arrayBuffer());
	} else {
		const body = await request.json().catch(() => null);
		bytes = decodeDataUrl(parse(jsonSchema, body).dataUrl);
	}

	const image = await storeImage({ ownerId: user.id, bytes, kind: 'upload' });
	const body: UploadImageResponse = { id: image.id, width: image.width, height: image.height };
	return reply(body, 201);
});

/**
 * GET /api/image?ids=a,b,c — short-lived signed links for up to 40 of the user's images.
 * Ids that are unknown or belong to someone else are left out of the reply.
 */
export const GET: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const ids = (event.url.searchParams.get('ids') ?? '')
		.split(',')
		.map((id) => id.trim())
		.filter(Boolean);
	if (ids.length > SIGNED_URL_BATCH) fail(400, 'invalid', `Ask for at most ${SIGNED_URL_BATCH} images at a time.`);
	const body: SignedUrlsResponse = { urls: await signedUrlsFor(user.id, ids) };
	return reply(body);
});
