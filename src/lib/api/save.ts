/**
 * Saving a workspace (spec 9.2): one save at a time, autosave every 10 seconds while there are
 * unsaved changes, a save when the tab is hidden or closed, conflict handling, and a local draft
 * in IndexedDB so work survives a crash or a dropped connection.
 */
import type { Editor } from '../engine/Editor';
import type { ImageSource } from '../engine/host';
import type { EditorState } from '../engine/state';
import type { LayerDoc, WorkspaceDoc } from '../engine/types';
import { ApiFailure, api } from './client';
import type { SaveWorkspaceRequest } from './contract';
import { clearDraft, draftIsCurrent, loadDraft, saveDraft } from './draft';

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'conflict' | 'error' | 'offline';

export const AUTOSAVE_MS = 10_000;
export const DRAFT_DEBOUNCE_MS = 1_500;
/** Browsers refuse keepalive requests with bodies over 64 KiB. */
const KEEPALIVE_LIMIT = 60_000;
const THUMBNAIL_TIMEOUT_MS = 15_000;

export type ThumbnailRenderer = (state: EditorState, images: ImageSource) => Promise<string>;

const TAB_ID_KEY = 'openmangacanvas:tab-id';
let memoryTabId = '';

/**
 * An id for this browser tab. It lives in sessionStorage, so it survives a reload of the tab but
 * is not shared with other tabs or devices.
 */
export function tabClientId(): string {
	const fresh = () =>
		typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
			? crypto.randomUUID()
			: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
	try {
		if (typeof sessionStorage !== 'undefined') {
			let id = sessionStorage.getItem(TAB_ID_KEY);
			if (!id) {
				id = fresh();
				sessionStorage.setItem(TAB_ID_KEY, id);
			}
			return id;
		}
	} catch {
		// Storage is blocked: fall back to an id that lasts as long as the page.
	}
	return (memoryTabId ||= fresh());
}

export interface WorkspaceSaverOptions {
	workspaceId: string;
	/** The server `updatedAt` of the copy that was loaded. */
	updatedAt: string;
	name: string;
	onStatus?: (status: SaveStatus, detail?: string) => void;
	fetch?: typeof fetch;
	/** Where the editor for a workspace lives. Used for "save as copy". */
	editorUrl?: (workspaceId: string) => string;
	/** Renders the first page as a small JPEG data URL. Defaults to the engine's page thumbnail. */
	renderThumbnail?: ThumbnailRenderer;
	/** Sent with every save. Defaults to the id of this browser tab. */
	clientId?: string;
}

const defaultThumbnail: ThumbnailRenderer = async (state, images) => {
	const { renderPageThumbnail } = await import('../engine/export');
	return renderPageThumbnail(state, 0, images);
};

function stripLayer(layer: LayerDoc): LayerDoc {
	const keep = (l: LayerDoc) => !(l.type === 'IMAGE' && !(l.data as { variations?: unknown[] } | null)?.variations?.length);
	return {
		...layer,
		children: (layer.children ?? []).filter(keep).map(stripLayer),
		clippedLayers: (layer.clippedLayers ?? []).filter(keep).map(stripLayer)
	};
}

/**
 * Removes image layers that hold no picture yet (placeholders of generations still running).
 * They mean nothing to another session, and when the picture arrives the document changes again
 * and is saved with it.
 */
export function stripPendingImages(doc: WorkspaceDoc): WorkspaceDoc {
	return {
		...doc,
		rootLayer: stripLayer(doc.rootLayer),
		pages: (doc.pages ?? []).map((p) => ({ ...p, rootLayer: stripLayer(p.rootLayer) }))
	};
}

interface SaveRequest {
	force: boolean;
	keepalive: boolean;
	/** Send even when nothing changed (rename). */
	always: boolean;
}

export class WorkspaceSaver {
	status: SaveStatus = 'saved';
	name: string;
	/** The server `updatedAt` this client last saw. */
	updatedAt: string;
	readonly workspaceId: string;

	private readonly editor: Editor;
	private readonly onStatus?: (status: SaveStatus, detail?: string) => void;
	private readonly fetchFn?: typeof fetch;
	private readonly editorUrl: (workspaceId: string) => string;
	private readonly renderThumbnail: ThumbnailRenderer;
	private readonly clientId: string;
	/** True once a save from this page has reached the server. */
	private savedOnce = false;

	private running: Promise<boolean> | null = null;
	private queued: { request: SaveRequest; promise: Promise<boolean> } | null = null;
	private timer: ReturnType<typeof setInterval> | null = null;
	private draftTimer: ReturnType<typeof setTimeout> | null = null;
	private unsubs: (() => void)[] = [];

	constructor(editor: Editor, opts: WorkspaceSaverOptions) {
		this.editor = editor;
		this.workspaceId = opts.workspaceId;
		this.updatedAt = opts.updatedAt;
		this.name = opts.name;
		this.onStatus = opts.onStatus;
		this.fetchFn = opts.fetch;
		this.editorUrl = opts.editorUrl ?? ((id) => `/editor/${id}`);
		this.renderThumbnail = opts.renderThumbnail ?? defaultThumbnail;
		this.clientId = opts.clientId ?? tabClientId();
		if (editor.state.dirty) this.status = 'dirty';
	}

	/** True while a save request is in flight. */
	get saving(): boolean {
		return this.running !== null;
	}

	private setStatus(status: SaveStatus, detail?: string): void {
		if (status === this.status && detail === undefined) return;
		this.status = status;
		try {
			this.onStatus?.(status, detail);
		} catch (err) {
			console.error('[save] status listener failed', err);
		}
	}

	/* ----- lifecycle ----- */

	start(): void {
		this.stop();
		this.timer = setInterval(() => this.tick(), AUTOSAVE_MS);
		this.unsubs.push(this.editor.on('DOCUMENT_CHANGED', () => this.onDocumentChanged()));

		if (typeof document !== 'undefined') {
			const onVisibility = () => {
				if (document.visibilityState === 'hidden') this.onLeaving();
			};
			document.addEventListener('visibilitychange', onVisibility);
			this.unsubs.push(() => document.removeEventListener('visibilitychange', onVisibility));
		}
		if (typeof window !== 'undefined') {
			const onPageHide = () => this.onLeaving();
			const onOnline = () => {
				if (this.status === 'offline') this.tick();
			};
			window.addEventListener('pagehide', onPageHide);
			window.addEventListener('online', onOnline);
			this.unsubs.push(() => window.removeEventListener('pagehide', onPageHide));
			this.unsubs.push(() => window.removeEventListener('online', onOnline));
		}
	}

	stop(): void {
		if (this.timer !== null) clearInterval(this.timer);
		this.timer = null;
		for (const u of this.unsubs.splice(0)) u();
		if (this.draftTimer !== null) {
			clearTimeout(this.draftTimer);
			this.draftTimer = null;
			this.writeDraft();
		}
	}

	private tick(): void {
		if (this.status === 'conflict' || this.running || this.queued) return;
		if (!this.editor.state.dirty) return;
		void this.saveNow();
	}

	private onDocumentChanged(): void {
		if (this.status === 'saved') this.setStatus('dirty');
		if (this.draftTimer !== null) clearTimeout(this.draftTimer);
		this.draftTimer = setTimeout(() => {
			this.draftTimer = null;
			this.writeDraft();
		}, DRAFT_DEBOUNCE_MS);
	}

	/** The tab is being hidden or closed: secure the work locally first, then try the server. */
	private onLeaving(): void {
		if (!this.editor.state.dirty) return;
		if (this.draftTimer !== null) {
			clearTimeout(this.draftTimer);
			this.draftTimer = null;
		}
		this.writeDraft();
		if (this.status !== 'conflict') void this.enqueue({ force: false, keepalive: true, always: false });
	}

	private writeDraft(): void {
		if (!this.editor.state.dirty) return;
		let doc: WorkspaceDoc;
		try {
			doc = stripPendingImages(this.editor.toDoc());
		} catch {
			return;
		}
		void saveDraft(this.workspaceId, doc, this.updatedAt).catch(() => {});
	}

	/**
	 * Brings back work that never reached the server (a crash, a closed tab, a dropped connection).
	 * Call once after the workspace has loaded. Resolves true when the draft replaced the document.
	 * A draft based on an older server copy is dropped: the server already has something newer.
	 */
	async restoreDraft(): Promise<boolean> {
		const draft = await loadDraft(this.workspaceId).catch(() => null);
		if (!draft) return false;
		// The user is already working, or a save is under way: leave the document alone.
		if (this.editor.state.dirty || this.running || this.status !== 'saved') return false;
		if (!draftIsCurrent(draft, this.updatedAt)) {
			await clearDraft(this.workspaceId).catch(() => {});
			return false;
		}
		try {
			this.editor.load(draft.document);
		} catch {
			await clearDraft(this.workspaceId).catch(() => {});
			return false;
		}
		this.editor.state.dirty = true;
		this.setStatus('dirty');
		return true;
	}

	/**
	 * A conflict with a copy this same tab saved before the page was reloaded. The save sent while
	 * the old page was closing can land after the new page has read the workspace, so the new page
	 * holds the same work (restored from the draft) under an older time. Nobody else was involved.
	 */
	private isOwnEarlierSave(err: unknown): boolean {
		if (this.savedOnce || !(err instanceof ApiFailure)) return false;
		if (err.status !== 409 && err.code !== 'conflict') return false;
		const by = (err.body as { savedBy?: unknown } | null)?.savedBy;
		return typeof by === 'string' && by === this.clientId;
	}

	/* ----- saving ----- */

	/**
	 * Saves the document. Resolves true when the server has it (or there was nothing to save).
	 * Only one save runs at a time: calls made during a save share one follow-up save that runs
	 * once the current one has finished.
	 */
	saveNow(opts: { force?: boolean } = {}): Promise<boolean> {
		return this.enqueue({ force: !!opts.force, keepalive: false, always: false });
	}

	private enqueue(request: SaveRequest): Promise<boolean> {
		if (this.running || this.queued) {
			if (this.queued) {
				const q = this.queued.request;
				q.force ||= request.force;
				q.always ||= request.always;
				q.keepalive &&= request.keepalive;
				return this.queued.promise;
			}
			const queued = { request: { ...request }, promise: null as unknown as Promise<boolean> };
			const after = this.running ?? Promise.resolve(true);
			queued.promise = after
				.catch(() => false)
				.then(() => {
					if (this.queued === queued) this.queued = null;
					return this.run(queued.request);
				});
			this.queued = queued;
			return queued.promise;
		}
		return this.run(request);
	}

	private run(request: SaveRequest): Promise<boolean> {
		const p: Promise<boolean> = this.save(request)
			.catch((err) => {
				console.error('[save] unexpected failure', err);
				this.setStatus('error', 'The workspace could not be saved.');
				return false;
			})
			.finally(() => {
				if (this.running === p) this.running = null;
			});
		this.running = p;
		return p;
	}

	private async thumbnail(): Promise<string | undefined> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			const timeout = new Promise<undefined>((resolve) => {
				timer = setTimeout(() => resolve(undefined), THUMBNAIL_TIMEOUT_MS);
			});
			const url = await Promise.race([this.renderThumbnail(this.editor.state, this.editor.images), timeout]);
			return typeof url === 'string' && url.startsWith('data:image/') ? url : undefined;
		} catch {
			// A thumbnail must never block saving the document.
			return undefined;
		} finally {
			if (timer !== undefined) clearTimeout(timer);
		}
	}

	private async save(request: SaveRequest): Promise<boolean> {
		const state = this.editor.state;
		if (this.status === 'conflict' && !request.force) return false;
		if (!state.dirty && !request.force && !request.always && this.status !== 'error' && this.status !== 'offline') {
			if (this.status !== 'saved') this.setStatus('saved');
			return true;
		}
		this.setStatus('saving');

		// The thumbnail takes a moment, so it is rendered before the document is read: whatever the
		// user does meanwhile is still in the document that gets sent.
		const firstPage = state.pages[0];
		const thumbRevision = state.revision;
		const thumbnail = !request.keepalive && firstPage?.thumbDirty ? await this.thumbnail() : undefined;

		const revision = state.revision;
		const body: SaveWorkspaceRequest = {
			document: stripPendingImages(this.editor.toDoc()),
			updatedAt: this.updatedAt,
			name: this.name,
			clientId: this.clientId
		};
		if (request.force) body.force = true;
		if (thumbnail) body.thumbnail = thumbnail;

		const keepalive = request.keepalive && JSON.stringify(body).length <= KEEPALIVE_LIMIT;
		try {
			let reply;
			try {
				reply = await api.workspaces.save(this.workspaceId, body, { keepalive, fetch: this.fetchFn });
			} catch (err) {
				if (request.force || !this.isOwnEarlierSave(err)) throw err;
				reply = await api.workspaces.save(this.workspaceId, { ...body, force: true }, { keepalive, fetch: this.fetchFn });
			}
			if (reply && typeof reply.updatedAt === 'string') this.updatedAt = reply.updatedAt;
			this.savedOnce = true;
		} catch (err) {
			return this.failed(err);
		}

		if (thumbnail && firstPage && state.revision === thumbRevision) firstPage.thumbDirty = false;
		if (state.revision === revision) {
			// Nothing moved while the request was in flight.
			state.dirty = false;
			if (this.draftTimer !== null) {
				clearTimeout(this.draftTimer);
				this.draftTimer = null;
			}
			await clearDraft(this.workspaceId).catch(() => {});
			this.setStatus('saved');
		} else {
			// Edits made during the save are still unsaved. Re-base the draft on the new server copy.
			this.writeDraft();
			this.setStatus('dirty');
		}
		return true;
	}

	private failed(err: unknown): boolean {
		if (err instanceof ApiFailure) {
			if (err.status === 409 || err.code === 'conflict') {
				this.setStatus('conflict', err.message);
				return false;
			}
			if (err.isNetwork) {
				// Keep the draft; the next autosave tick tries again.
				this.writeDraft();
				this.setStatus('offline', 'No connection. Your changes are kept on this device and will be saved when you are back online.');
				return false;
			}
			this.writeDraft();
			this.setStatus('error', err.message);
			return false;
		}
		this.writeDraft();
		this.setStatus('error', err instanceof Error ? err.message : 'The workspace could not be saved.');
		return false;
	}

	/** Renames the workspace. The name travels with a save, so the stored time stays in step. */
	async rename(name: string): Promise<void> {
		const next = name.trim().slice(0, 120);
		if (!next || next === this.name) return;
		this.name = next;
		if (this.status === 'conflict') return; // Sent with the save that resolves the conflict.
		await this.enqueue({ force: false, keepalive: false, always: true });
	}

	/* ----- conflicts ----- */

	/**
	 * Resolves a save conflict.
	 *  - reload: throw away local changes and load the server copy.
	 *  - overwrite: replace the server copy with this one.
	 *  - copy: keep both; this document becomes a new workspace, whose editor URL is returned.
	 * Rejects (leaving the conflict in place) when the server cannot be reached.
	 */
	async resolveConflict(choice: 'reload' | 'overwrite' | 'copy'): Promise<{ redirectTo?: string }> {
		if (choice === 'reload') {
			const record = await api.workspaces.get(this.workspaceId, { fetch: this.fetchFn });
			this.editor.load(record.document);
			this.updatedAt = record.updatedAt;
			this.name = record.name;
			if (this.draftTimer !== null) {
				clearTimeout(this.draftTimer);
				this.draftTimer = null;
			}
			await clearDraft(this.workspaceId).catch(() => {});
			this.setStatus('saved');
			return {};
		}
		if (choice === 'overwrite') {
			const ok = await this.enqueue({ force: true, keepalive: false, always: true });
			if (!ok) throw new Error('The workspace could not be saved. Check your connection and try again.');
			return {};
		}
		const created = await api.workspaces.create(
			{
				name: `${this.name} (copy)`.slice(0, 120),
				type: this.editor.state.type,
				document: stripPendingImages(this.editor.toDoc())
			},
			{ fetch: this.fetchFn }
		);
		// This document now lives in the copy; the draft of the original would only bring the conflict back.
		this.editor.state.dirty = false;
		await clearDraft(this.workspaceId).catch(() => {});
		return { redirectTo: this.editorUrl(created.id) };
	}
}
