/**
 * Workspaces: a small record per workspace plus the document as its own JSON file.
 * Saving refuses to overwrite a copy that is newer than the one the client last saw.
 */
import { z } from 'zod';
import type {
	CreateWorkspaceRequest,
	CreateWorkspaceResponse,
	SaveWorkspaceRequest,
	WorkspaceRecord,
	WorkspaceSummary
} from '../api/contract';
import { emptyWorkspace } from '../engine/state';
import type { WorkspaceDoc, WorkspaceType } from '../engine/types';
import { fail, invalid } from './errors';
import { decodeDataUrl, deleteImage, getOwnedImage, readImageBytes, storeImage, thumbnailUrl } from './images';
import { getStore, isSafeId, newId, nextTimestamp, type WorkspaceMeta } from './store';

const MAX_NAME = 120;
const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;

/** The parts of a document the server relies on. Everything else passes through untouched. */
export const workspaceDocSchema = z.looseObject({
	type: z.enum(['COMIC', 'INFINITE']),
	viewTransform: z.looseObject({}),
	rootLayer: z.looseObject({}),
	pages: z.array(z.looseObject({ uuid: z.string(), rootLayer: z.looseObject({}) }))
});

export const workspaceNameSchema = z.string().trim().min(1).max(MAX_NAME);

export function defaultWorkspaceName(type: WorkspaceType): string {
	return type === 'INFINITE' ? 'Untitled canvas' : 'Untitled comic';
}

function pageCountOf(doc: WorkspaceDoc): number {
	return doc.type === 'COMIC' ? Math.max(1, doc.pages.length) : 1;
}

function toSummary(meta: WorkspaceMeta): WorkspaceSummary {
	return {
		id: meta.id,
		name: meta.name,
		type: meta.type,
		updatedAt: meta.updatedAt,
		createdAt: meta.createdAt,
		thumbnailUrl: thumbnailUrl(meta.thumbnailImageId),
		pageCount: meta.pageCount
	};
}

async function ownedMeta(userId: string, id: string): Promise<WorkspaceMeta | null> {
	if (!isSafeId(id)) return null;
	const meta = await getStore().workspaces.get(id);
	return meta && meta.ownerId === userId ? meta : null;
}

/** The user's workspaces, most recently edited first. */
export async function listWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
	const metas = await getStore().workspaces.filter((meta) => meta.ownerId === userId);
	metas.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
	return metas.map(toSummary);
}

/** A workspace with its document, or null when it does not exist or belongs to someone else. */
export async function getWorkspace(userId: string, id: string): Promise<WorkspaceRecord | null> {
	const meta = await ownedMeta(userId, id);
	if (!meta) return null;
	const document = (await getStore().readDocument(id)) ?? emptyWorkspace(meta.type);
	return { ...toSummary(meta), document };
}

export async function createWorkspace(userId: string, request: CreateWorkspaceRequest): Promise<CreateWorkspaceResponse> {
	const type: WorkspaceType = request.type === 'INFINITE' ? 'INFINITE' : 'COMIC';
	const document = request.document ?? emptyWorkspace(type);
	if (document.type !== type) invalid('The document type does not match the workspace type.');
	const store = getStore();
	const now = nextTimestamp();
	const meta: WorkspaceMeta = {
		id: newId(),
		ownerId: userId,
		name: request.name?.trim().slice(0, MAX_NAME) || defaultWorkspaceName(type),
		type,
		createdAt: now,
		updatedAt: now,
		thumbnailImageId: null,
		pageCount: pageCountOf(document)
	};
	await store.writeDocument(meta.id, document);
	await store.workspaces.put(meta);
	return { id: meta.id, updatedAt: meta.updatedAt };
}

async function storeThumbnail(userId: string, workspaceId: string, dataUrl: string): Promise<string | null> {
	try {
		const bytes = decodeDataUrl(dataUrl);
		if (bytes.length > MAX_THUMBNAIL_BYTES) return null;
		const image = await storeImage({ ownerId: userId, bytes, kind: 'thumbnail', workspaceId });
		return image.id;
	} catch {
		// A bad thumbnail must never block saving the document.
		return null;
	}
}

export type SaveResult =
	| { status: 'saved'; updatedAt: string }
	| { status: 'conflict'; updatedAt: string; savedBy?: string }
	| { status: 'not_found' };

/**
 * Store a whole document. When the stored copy is newer than `request.updatedAt` and `force`
 * is not set, nothing is written and the stored time is returned as a conflict.
 * The check and the write run as one queued step, so two saves cannot both pass the check.
 */
export async function saveWorkspace(userId: string, id: string, request: SaveWorkspaceRequest): Promise<SaveResult> {
	if (!isSafeId(id)) return { status: 'not_found' };
	const seen = Date.parse(request.updatedAt);
	if (!Number.isFinite(seen)) invalid('updatedAt must be an ISO date.');
	const store = getStore();

	// Prepared before the queued step so the queue is not held during image work.
	const owned = await ownedMeta(userId, id);
	if (!owned) return { status: 'not_found' };
	if (request.document.type !== owned.type) invalid('The document type does not match the workspace type.');
	const newThumbnail = request.thumbnail ? await storeThumbnail(userId, id, request.thumbnail) : null;

	const { result, unusedThumbnail } = await store.workspaces.mutate(
		async (metas): Promise<{ result: SaveResult; unusedThumbnail: string | null }> => {
			const meta = metas.get(id);
			if (!meta || meta.ownerId !== userId) {
				return { result: { status: 'not_found' }, unusedThumbnail: newThumbnail };
			}
			if (!request.force && Date.parse(meta.updatedAt) > seen) {
				return { result: { status: 'conflict', updatedAt: meta.updatedAt, savedBy: meta.savedBy }, unusedThumbnail: newThumbnail };
			}
			await store.writeDocument(id, request.document);
			const updatedAt = nextTimestamp(meta.updatedAt);
			metas.set(id, {
				...meta,
				name: request.name?.trim().slice(0, MAX_NAME) || meta.name,
				updatedAt,
				pageCount: pageCountOf(request.document),
				thumbnailImageId: newThumbnail ?? meta.thumbnailImageId,
				savedBy: request.clientId
			});
			return {
				result: { status: 'saved', updatedAt },
				unusedThumbnail: newThumbnail ? meta.thumbnailImageId : null
			};
		}
	);

	// Drop whichever thumbnail ended up unused: the old one after a save, the new one otherwise.
	if (unusedThumbnail) {
		const stale = await store.images.get(unusedThumbnail);
		if (stale) await deleteImage(stale);
	}
	return result;
}

export async function renameWorkspace(userId: string, id: string, name: string): Promise<WorkspaceSummary | null> {
	if (!isSafeId(id)) return null;
	return getStore().workspaces.mutate((metas) => {
		const meta = metas.get(id);
		if (!meta || meta.ownerId !== userId) return null;
		// The document did not change, so updatedAt stays: an open editor can still save.
		const next = { ...meta, name: name.trim().slice(0, MAX_NAME) || meta.name };
		metas.set(id, next);
		return toSummary(next);
	});
}

export async function deleteWorkspace(userId: string, id: string): Promise<boolean> {
	const meta = await ownedMeta(userId, id);
	if (!meta) return false;
	const store = getStore();
	await store.workspaces.delete(id);
	await store.deleteDocument(id);
	if (meta.thumbnailImageId) {
		const thumb = await store.images.get(meta.thumbnailImageId);
		if (thumb) await deleteImage(thumb);
	}
	return true;
}

export async function duplicateWorkspace(userId: string, id: string): Promise<CreateWorkspaceResponse | null> {
	const source = await ownedMeta(userId, id);
	if (!source) return null;
	const store = getStore();
	const document = (await store.readDocument(id)) ?? emptyWorkspace(source.type);
	const created = await createWorkspace(userId, {
		name: `${source.name} (copy)`.slice(0, MAX_NAME),
		type: source.type,
		document
	});
	if (source.thumbnailImageId) {
		const thumb = await getOwnedImage(userId, source.thumbnailImageId);
		const bytes = thumb ? await readImageBytes(thumb) : null;
		if (bytes) {
			const copy = await storeImage({ ownerId: userId, bytes, kind: 'thumbnail', workspaceId: created.id });
			await store.workspaces.update(created.id, { thumbnailImageId: copy.id });
		}
	}
	return created;
}

/** Guard used by routes: throws the 404 reply when the id is not the user's workspace. */
export async function requireWorkspace(userId: string, id: string): Promise<WorkspaceRecord> {
	const workspace = await getWorkspace(userId, id);
	if (!workspace) fail(404, 'not_found', 'Workspace not found.');
	return workspace;
}
