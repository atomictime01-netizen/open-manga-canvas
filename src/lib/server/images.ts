/**
 * Image storage: uploads, generated pictures and workspace thumbnails.
 * Pixels are served only through short-lived signed links (see ./signing).
 */
import type { GalleryImage, GalleryResponse, ImageInput } from '../api/contract';
import { fail } from './errors';
import { sniffImage, type ImageInfo } from './imagesize';
import { signedImagePath, SIGNED_URL_TTL_MS } from './signing';
import { getStore, isSafeId, newId, type ImageKind, type ImageRecord } from './store';

export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
/** Longest side accepted for a stored image. */
export const MAX_IMAGE_SIDE = 16384;

/** Check that bytes are an image this server stores, and read its type and size. */
export function inspectImage(bytes: Uint8Array): ImageInfo {
	if (bytes.length === 0) fail(400, 'invalid', 'The image is empty.');
	if (bytes.length > MAX_IMAGE_BYTES) fail(413, 'too_large', 'Images can be at most 25 MB.');
	const info = sniffImage(bytes);
	if (!info) fail(415, 'unsupported_type', 'Only PNG, JPEG and WebP images are supported.');
	if (info.width > MAX_IMAGE_SIDE || info.height > MAX_IMAGE_SIDE) {
		fail(400, 'invalid', 'The image is too large in pixels.');
	}
	return info;
}

/** Decode a base64 `data:` URL. Throws a 400 ApiFailure when it is not one. */
export function decodeDataUrl(dataUrl: string): Uint8Array {
	const comma = dataUrl.indexOf(',');
	const head = comma > 0 ? dataUrl.slice(0, comma) : '';
	if (!/^data:[a-z0-9.+/-]*(;[a-z0-9=._-]+)*;base64$/i.test(head)) {
		fail(400, 'invalid', 'Expected a base64 data URL.');
	}
	// 4 base64 characters carry 3 bytes.
	if ((dataUrl.length - comma - 1) * 0.75 > MAX_IMAGE_BYTES + 3) {
		fail(413, 'too_large', 'Images can be at most 25 MB.');
	}
	return Buffer.from(dataUrl.slice(comma + 1), 'base64');
}

export interface NewImage {
	ownerId: string;
	bytes: Uint8Array;
	kind: ImageKind;
	prompt?: string | null;
	model?: string | null;
	seed?: number | null;
	workspaceId?: string | null;
	jobId?: string | null;
}

/** Validate and store an image. The bytes are written before the record appears. */
export async function storeImage(input: NewImage): Promise<ImageRecord> {
	const info = inspectImage(input.bytes);
	const store = getStore();
	const record: ImageRecord = {
		id: newId(),
		ownerId: input.ownerId,
		kind: input.kind,
		mime: info.mime,
		ext: info.ext,
		width: info.width,
		height: info.height,
		bytes: input.bytes.length,
		createdAt: new Date().toISOString(),
		prompt: input.prompt ?? null,
		model: input.model ?? null,
		seed: input.seed ?? null,
		workspaceId: input.workspaceId ?? null,
		jobId: input.jobId ?? null
	};
	await store.writeImageBytes(record, input.bytes);
	await store.images.put(record);
	return record;
}

/** An image record, only when it exists and belongs to the user. */
export async function getOwnedImage(userId: string, id: string): Promise<ImageRecord | null> {
	if (!isSafeId(id)) return null;
	const record = await getStore().images.get(id);
	return record && record.ownerId === userId ? record : null;
}

/** An image record by id, for the signed file route (the signature is the permission). */
export async function getImageRecord(id: string): Promise<ImageRecord | null> {
	if (!isSafeId(id)) return null;
	return (await getStore().images.get(id)) ?? null;
}

export async function readImageBytes(record: ImageRecord): Promise<Buffer | null> {
	return getStore().readImageBytes(record);
}

export async function deleteImage(record: Pick<ImageRecord, 'id' | 'ext'>): Promise<void> {
	const store = getStore();
	await store.images.delete(record.id);
	await store.deleteImageBytes(record);
}

/** Signed links for the ids the user owns. Unknown and foreign ids are left out. */
export async function signedUrlsFor(userId: string, ids: string[]): Promise<Record<string, string>> {
	const urls: Record<string, string> = {};
	for (const id of new Set(ids)) {
		if (await getOwnedImage(userId, id)) urls[id] = signedImagePath(id);
	}
	return urls;
}

/** Keep only the ids of images the user owns, in the given order. */
export async function ownedImageIds(userId: string, ids: readonly string[]): Promise<string[]> {
	const out: string[] = [];
	for (const id of new Set(ids)) {
		if (await getOwnedImage(userId, id)) out.push(id);
	}
	return out;
}

/** Thumbnails live on dashboards that stay open, so their links last a day. */
export function thumbnailUrl(imageId: string | null): string | null {
	return imageId ? signedImagePath(imageId, 24 * 60 * 60 * 1000) : null;
}

export const GALLERY_PAGE_DEFAULT = 30;
export const GALLERY_PAGE_MAX = 100;

const byNewest = (a: ImageRecord, b: ImageRecord) =>
	a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1;

/**
 * One page of the user's generated images, newest first.
 * The cursor is the id of the last image of the previous page.
 */
export async function listGallery(
	userId: string,
	cursor: string | null,
	limit = GALLERY_PAGE_DEFAULT
): Promise<GalleryResponse> {
	const size = Math.min(GALLERY_PAGE_MAX, Math.max(1, Math.floor(limit) || GALLERY_PAGE_DEFAULT));
	const all = await getStore().images.filter((image) => image.ownerId === userId && image.kind === 'generated');
	all.sort(byNewest);
	let start = 0;
	if (cursor) {
		const index = all.findIndex((image) => image.id === cursor);
		start = index < 0 ? all.length : index + 1;
	}
	const page = all.slice(start, start + size);
	const images: GalleryImage[] = page.map((image) => ({
		id: image.id,
		width: image.width,
		height: image.height,
		createdAt: image.createdAt,
		prompt: image.prompt,
		model: image.model,
		url: signedImagePath(image.id, SIGNED_URL_TTL_MS)
	}));
	const more = start + size < all.length;
	return { images, nextCursor: more && page.length > 0 ? page[page.length - 1].id : null };
}

export interface ResolvedImage {
	bytes: Uint8Array;
	info: ImageInfo;
	/** Set when the input named a stored image. */
	id: string | null;
}

/** Load the pixels behind an `ImageInput`: a stored image of the user, or inline data. */
export async function resolveImageInput(userId: string, input: ImageInput, label = 'image'): Promise<ResolvedImage> {
	if ('id' in input) {
		const record = await getOwnedImage(userId, input.id);
		const bytes = record ? await readImageBytes(record) : null;
		if (!record || !bytes) fail(404, 'not_found', `The ${label} was not found.`);
		return {
			bytes,
			info: { mime: record.mime as ImageInfo['mime'], ext: record.ext as ImageInfo['ext'], width: record.width, height: record.height },
			id: record.id
		};
	}
	const bytes = decodeDataUrl(input.dataUrl);
	return { bytes, info: inspectImage(bytes), id: null };
}
