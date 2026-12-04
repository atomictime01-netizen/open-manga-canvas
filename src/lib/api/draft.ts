/**
 * The latest unsaved document, kept in IndexedDB so a crash or a dropped connection does not lose
 * work (spec 9.2). One record per workspace. Everything here is best effort: when IndexedDB is
 * missing or refuses (private windows, full disk), the functions quietly do nothing.
 */
import type { WorkspaceDoc } from '../engine/types';

export const DRAFT_DB = 'openmangacanvas-drafts';
export const DRAFT_STORE = 'openmangacanvas-drafts';

export interface Draft {
	document: WorkspaceDoc;
	/** ISO time the draft was written. */
	savedAt: string;
	/** The server `updatedAt` the document was based on. A newer server copy means the draft is stale. */
	baseUpdatedAt: string;
}

let opening: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
	if (typeof indexedDB === 'undefined') return Promise.resolve(null);
	if (opening) return opening;
	opening = new Promise<IDBDatabase | null>((resolve) => {
		let request: IDBOpenDBRequest;
		try {
			request = indexedDB.open(DRAFT_DB, 1);
		} catch {
			resolve(null);
			return;
		}
		request.onupgradeneeded = () => {
			const db = request.result;
			if (!db.objectStoreNames.contains(DRAFT_STORE)) db.createObjectStore(DRAFT_STORE);
		};
		request.onsuccess = () => {
			const db = request.result;
			// Another tab upgrading or the browser closing the database: reopen on next use.
			db.onversionchange = () => {
				db.close();
				opening = null;
			};
			db.onclose = () => {
				opening = null;
			};
			resolve(db);
		};
		request.onerror = () => resolve(null);
		request.onblocked = () => resolve(null);
	}).then((db) => {
		if (!db) opening = null;
		return db;
	});
	return opening;
}

/** Runs one request in its own transaction. Resolves with `fallback` on any failure. */
async function run<T>(mode: IDBTransactionMode, fallback: T, make: (store: IDBObjectStore) => IDBRequest): Promise<T> {
	const db = await open();
	if (!db) return fallback;
	return new Promise<T>((resolve) => {
		try {
			const tx = db.transaction(DRAFT_STORE, mode);
			const request = make(tx.objectStore(DRAFT_STORE));
			let value: T = fallback;
			request.onsuccess = () => {
				value = request.result as T;
				if (mode === 'readonly') resolve(value);
			};
			request.onerror = () => resolve(fallback);
			tx.oncomplete = () => resolve(value);
			tx.onerror = () => resolve(fallback);
			tx.onabort = () => resolve(fallback);
		} catch {
			resolve(fallback);
		}
	});
}

const isDraft = (v: unknown): v is Draft =>
	!!v && typeof v === 'object' && typeof (v as Draft).savedAt === 'string' && typeof (v as Draft).baseUpdatedAt === 'string' && !!(v as Draft).document;

export async function saveDraft(id: string, document: WorkspaceDoc, baseUpdatedAt: string): Promise<void> {
	if (!id) return;
	const draft: Draft = { document, savedAt: new Date().toISOString(), baseUpdatedAt };
	await run<unknown>('readwrite', undefined, (store) => store.put(draft, id));
}

export async function loadDraft(id: string): Promise<Draft | null> {
	if (!id) return null;
	const value = await run<unknown>('readonly', null, (store) => store.get(id));
	return isDraft(value) ? value : null;
}

export async function clearDraft(id: string): Promise<void> {
	if (!id) return;
	await run<unknown>('readwrite', undefined, (store) => store.delete(id));
}

/**
 * Is this draft worth offering to the user? Only when it was based on the server copy now
 * loaded (or a newer one): a draft based on an older copy would silently undo someone's save.
 */
export function draftIsCurrent(draft: Draft | null, serverUpdatedAt: string): draft is Draft {
	if (!draft) return false;
	const base = Date.parse(draft.baseUpdatedAt);
	const server = Date.parse(serverUpdatedAt);
	if (!Number.isFinite(base) || !Number.isFinite(server)) return draft.baseUpdatedAt === serverUpdatedAt;
	return base >= server;
}
