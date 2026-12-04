import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '../engine/Editor';
import type { WorkspaceDoc } from '../engine/types';
import { ApiFailure, api } from './client';
import { ROUTES } from './contract';
import { clearDraft, loadDraft, saveDraft } from './draft';
import { AUTOSAVE_MS, type SaveStatus, WorkspaceSaver, stripPendingImages } from './save';

const json = (body: unknown, status = 200): Response =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

/** Lets pending promise callbacks run. */
const settle = async (): Promise<void> => {
	for (let i = 0; i < 20; i++) await Promise.resolve();
};

const emptyDoc = (marker = 0): WorkspaceDoc =>
	({
		type: 'COMIC',
		viewTransform: { x: 0, y: 0, zoom: 1 },
		rootLayer: { id: 'root', type: 'GROUP', name: `root ${marker}`, children: [], clippedLayers: [] },
		pages: []
	}) as unknown as WorkspaceDoc;

/** The slice of the editor the saver uses. */
function fakeEditor() {
	const listeners = new Map<string, Set<() => void>>();
	const state = { dirty: true, revision: 1, type: 'COMIC', pages: [{ thumbDirty: false }] };
	const editor = {
		state,
		images: {},
		on(event: string, fn: () => void) {
			if (!listeners.has(event)) listeners.set(event, new Set());
			listeners.get(event)!.add(fn);
			return () => listeners.get(event)!.delete(fn);
		},
		toDoc: vi.fn(() => emptyDoc(state.revision)),
		load: vi.fn()
	};
	/** What the engine does on every edit. */
	const edit = () => {
		state.dirty = true;
		state.revision++;
		for (const fn of listeners.get('DOCUMENT_CHANGED') ?? []) fn();
	};
	return { editor: editor as unknown as Editor, state, edit, toDoc: editor.toDoc, load: editor.load };
}

function setup(fetchFn: (url: string, init: RequestInit) => Promise<Response>) {
	const fake = fakeEditor();
	const statuses: SaveStatus[] = [];
	const fetchMock = vi.fn(fetchFn);
	const saver = new WorkspaceSaver(fake.editor, {
		workspaceId: 'ws1',
		updatedAt: 't1',
		name: 'My comic',
		onStatus: (s) => statuses.push(s),
		fetch: fetchMock as unknown as typeof fetch,
		renderThumbnail: async () => 'data:image/jpeg;base64,AAAA'
	});
	const bodyOf = (call: number) => JSON.parse((fetchMock.mock.calls[call][1] as RequestInit).body as string);
	return { ...fake, saver, statuses, fetchMock, bodyOf };
}

afterEach(() => {
	vi.useRealTimers();
});

describe('WorkspaceSaver queue', () => {
	it('runs a save requested during a save exactly once, after the first one', async () => {
		const gates = [deferred<Response>(), deferred<Response>()];
		const t = setup(() => gates[t.fetchMock.mock.calls.length - 1].promise);
		expect(t.saver.status).toBe('dirty');

		const first = t.saver.saveNow();
		await settle();
		expect(t.fetchMock).toHaveBeenCalledTimes(1);
		expect(t.saver.status).toBe('saving');
		expect(t.saver.saving).toBe(true);

		// The user keeps working and asks to save three more times while the request is in flight.
		t.edit();
		const second = t.saver.saveNow();
		const third = t.saver.saveNow();
		t.edit();
		const fourth = t.saver.saveNow();
		expect(third).toBe(second);
		expect(fourth).toBe(second);
		await settle();
		expect(t.fetchMock).toHaveBeenCalledTimes(1);

		gates[0].resolve(json({ updatedAt: 't2' }));
		expect(await first).toBe(true);
		// The edits made during the save are not on the server yet.
		expect(t.state.dirty).toBe(true);
		await settle();
		expect(t.fetchMock).toHaveBeenCalledTimes(2);

		gates[1].resolve(json({ updatedAt: 't3' }));
		expect(await second).toBe(true);
		await settle();

		expect(t.fetchMock).toHaveBeenCalledTimes(2);
		expect(t.state.dirty).toBe(false);
		expect(t.saver.status).toBe('saved');
		expect(t.saver.updatedAt).toBe('t3');
		expect(t.saver.saving).toBe(false);

		const [url, init] = t.fetchMock.mock.calls[0];
		expect(url).toBe(ROUTES.workspace('ws1'));
		expect(init.method).toBe('PUT');
		expect(t.bodyOf(0)).toMatchObject({ updatedAt: 't1', name: 'My comic', document: { rootLayer: { name: 'root 1' } } });
		// The follow-up carries the time the first save returned and the newest document.
		expect(t.bodyOf(1)).toMatchObject({ updatedAt: 't2', document: { rootLayer: { name: 'root 3' } } });
		expect(t.bodyOf(1).force).toBeUndefined();
		expect(t.statuses).toEqual(['saving', 'dirty', 'saving', 'saved']);
	});

	it('does not send anything when nothing changed', async () => {
		const t = setup(async () => json({ updatedAt: 't2' }));
		t.state.dirty = false;
		const quiet = new WorkspaceSaver(t.editor, { workspaceId: 'ws1', updatedAt: 't1', name: 'x', fetch: t.fetchMock as unknown as typeof fetch });
		expect(quiet.status).toBe('saved');
		expect(await quiet.saveNow()).toBe(true);
		expect(t.fetchMock).not.toHaveBeenCalled();
	});

	it('sends a thumbnail only when the first page changed', async () => {
		const t = setup(async () => json({ updatedAt: 't2' }));
		t.state.pages[0].thumbDirty = true;
		expect(await t.saver.saveNow()).toBe(true);
		expect(t.bodyOf(0).thumbnail).toBe('data:image/jpeg;base64,AAAA');
		expect(t.state.pages[0].thumbDirty).toBe(false);

		t.edit();
		expect(await t.saver.saveNow()).toBe(true);
		expect(t.bodyOf(1).thumbnail).toBeUndefined();
	});

	it('autosaves on the 10 second tick while there are changes', async () => {
		vi.useFakeTimers();
		const t = setup(async () => json({ updatedAt: 't2' }));
		t.saver.start();
		await vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 1);
		expect(t.fetchMock).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(t.fetchMock).toHaveBeenCalledTimes(1);
		expect(t.saver.status).toBe('saved');

		// Nothing changed: the next ticks stay quiet.
		await vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 3);
		expect(t.fetchMock).toHaveBeenCalledTimes(1);

		t.edit();
		expect(t.saver.status).toBe('dirty');
		await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
		expect(t.fetchMock).toHaveBeenCalledTimes(2);

		t.saver.stop();
		t.edit();
		await vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 2);
		expect(t.fetchMock).toHaveBeenCalledTimes(2);
	});

	it('renames through a save, even when the document is unchanged', async () => {
		const t = setup(async () => json({ updatedAt: 't2' }));
		t.state.dirty = false;
		await t.saver.rename('  Chapter one  ');
		expect(t.saver.name).toBe('Chapter one');
		expect(t.fetchMock).toHaveBeenCalledTimes(1);
		expect(t.bodyOf(0).name).toBe('Chapter one');
		await t.saver.rename('Chapter one');
		expect(t.fetchMock).toHaveBeenCalledTimes(1);
	});
});

describe('WorkspaceSaver failures', () => {
	const conflict = () =>
		json({ error: 'This workspace was saved somewhere else after you opened it.', code: 'conflict', updatedAt: 't9' }, 409);

	it('goes to "conflict" on 409 and stops saving until it is resolved', async () => {
		vi.useFakeTimers();
		let reply: () => Response = conflict;
		const t = setup(async () => reply());
		const details: (string | undefined)[] = [];
		const saver = new WorkspaceSaver(t.editor, {
			workspaceId: 'ws1',
			updatedAt: 't1',
			name: 'My comic',
			onStatus: (s, detail) => {
				t.statuses.push(s);
				details.push(detail);
			},
			fetch: t.fetchMock as unknown as typeof fetch
		});
		saver.start();

		expect(await saver.saveNow()).toBe(false);
		expect(saver.status).toBe('conflict');
		expect(t.statuses).toEqual(['saving', 'conflict']);
		expect(details[1]).toMatch(/saved somewhere else/);
		expect(t.state.dirty).toBe(true);
		expect(saver.updatedAt).toBe('t1');
		expect(t.fetchMock).toHaveBeenCalledTimes(1);

		// Neither the timer nor another plain save touches the server now.
		t.edit();
		await vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 3);
		expect(await saver.saveNow()).toBe(false);
		expect(t.fetchMock).toHaveBeenCalledTimes(1);
		expect(saver.status).toBe('conflict');

		// Overwrite sends the same document with force.
		reply = () => json({ updatedAt: 't10' });
		await saver.resolveConflict('overwrite');
		expect(t.fetchMock).toHaveBeenCalledTimes(2);
		expect(t.bodyOf(1)).toMatchObject({ force: true, updatedAt: 't1' });
		expect(saver.status).toBe('saved');
		expect(saver.updatedAt).toBe('t10');
		expect(t.state.dirty).toBe(false);
		saver.stop();
	});

	it('reloads the server copy when the conflict is resolved with "reload"', async () => {
		const serverDoc = emptyDoc(99);
		const t = setup(async (_url, init) =>
			init.method === 'PUT' ? conflict() : json({ id: 'ws1', name: 'Renamed elsewhere', type: 'COMIC', updatedAt: 't9', document: serverDoc })
		);
		expect(await t.saver.saveNow()).toBe(false);
		expect(await t.saver.resolveConflict('reload')).toEqual({});
		expect(t.load).toHaveBeenCalledWith(serverDoc);
		expect(t.saver.updatedAt).toBe('t9');
		expect(t.saver.name).toBe('Renamed elsewhere');
		expect(t.saver.status).toBe('saved');
	});

	it('saves a copy as a new workspace when the conflict is resolved with "copy"', async () => {
		const t = setup(async (_url, init) => (init.method === 'PUT' ? conflict() : json({ id: 'ws2', updatedAt: 't1' }, 201)));
		expect(await t.saver.saveNow()).toBe(false);
		expect(await t.saver.resolveConflict('copy')).toEqual({ redirectTo: '/editor/ws2' });
		const [url, init] = t.fetchMock.mock.calls[1];
		expect(url).toBe(ROUTES.workspaces);
		expect(init.method).toBe('POST');
		expect(t.bodyOf(1)).toMatchObject({ name: 'My comic (copy)', type: 'COMIC' });
		expect(t.state.dirty).toBe(false);
	});

	it('goes "offline" when the server cannot be reached and retries on the next tick', async () => {
		vi.useFakeTimers();
		let online = false;
		const t = setup(async () => {
			if (!online) throw new TypeError('Failed to fetch');
			return json({ updatedAt: 't2' });
		});
		t.saver.start();
		expect(await t.saver.saveNow()).toBe(false);
		expect(t.saver.status).toBe('offline');
		expect(t.state.dirty).toBe(true);

		online = true;
		await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
		expect(t.fetchMock).toHaveBeenCalledTimes(2);
		expect(t.saver.status).toBe('saved');
		expect(t.state.dirty).toBe(false);
		t.saver.stop();
	});

	it('reports a server error and keeps the changes', async () => {
		const t = setup(async () => json({ error: 'Something broke.', code: 'server' }, 500));
		expect(await t.saver.saveNow()).toBe(false);
		expect(t.saver.status).toBe('error');
		expect(t.state.dirty).toBe(true);
	});
});

describe('stripPendingImages', () => {
	it('drops image layers that have no picture yet, at any depth', () => {
		const image = (id: string, variations: string[]) => ({ id, type: 'IMAGE', data: { variations }, children: [], clippedLayers: [] });
		const doc = {
			type: 'COMIC',
			rootLayer: {
				id: 'root',
				type: 'GROUP',
				children: [
					image('free-empty', []),
					image('free-full', ['a']),
					{
						id: 'panel',
						type: 'PANEL',
						children: [],
						clippedLayers: [image('art-empty', []), { ...image('art-full', ['b']), clippedLayers: [image('inpaint-empty', [])] }]
					}
				],
				clippedLayers: []
			},
			pages: [{ uuid: 'p1', rootLayer: { id: 'r2', type: 'GROUP', children: [image('p-empty', [])], clippedLayers: [] } }]
		} as unknown as WorkspaceDoc;
		const out = stripPendingImages(doc) as unknown as {
			rootLayer: { children: { id: string; clippedLayers: { id: string; clippedLayers: unknown[] }[] }[] };
			pages: { rootLayer: { children: unknown[] } }[];
		};
		expect(out.rootLayer.children.map((c) => c.id)).toEqual(['free-full', 'panel']);
		expect(out.rootLayer.children[1].clippedLayers.map((c) => c.id)).toEqual(['art-full']);
		expect(out.rootLayer.children[1].clippedLayers[0].clippedLayers).toEqual([]);
		expect(out.pages[0].rootLayer.children).toEqual([]);
		// The input is left as it was.
		expect((doc.rootLayer.children as unknown[]).length).toBe(3);
	});
});

describe('client and draft basics', () => {
	it('throws ApiFailure with the status and code of the error body', async () => {
		const fetchFn = vi.fn(async () => json({ error: 'Workspace not found.', code: 'not_found' }, 404));
		const err = await api.get('/api/workspace/nope', { fetch: fetchFn as unknown as typeof fetch }).catch((e) => e);
		expect(err).toBeInstanceOf(ApiFailure);
		expect(err).toMatchObject({ status: 404, code: 'not_found', message: 'Workspace not found.' });
	});

	it('reports a failed connection as a network ApiFailure', async () => {
		const fetchFn = vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		});
		const err = (await api.post('/api/x', { a: 1 }, { fetch: fetchFn as unknown as typeof fetch }).catch((e) => e)) as ApiFailure;
		expect(err).toBeInstanceOf(ApiFailure);
		expect(err.status).toBe(0);
		expect(err.isNetwork).toBe(true);
	});

	it('treats the draft store as empty where there is no IndexedDB', async () => {
		expect(typeof indexedDB).toBe('undefined');
		await expect(saveDraft('ws1', emptyDoc(), 't1')).resolves.toBeUndefined();
		await expect(loadDraft('ws1')).resolves.toBeNull();
		await expect(clearDraft('ws1')).resolves.toBeUndefined();
	});
});

describe('WorkspaceSaver and its own earlier save', () => {
	const conflictBy = (savedBy?: string) => json({ error: 'Saved somewhere else.', code: 'conflict', updatedAt: 't9', ...(savedBy ? { savedBy } : {}) }, 409);
	const saverFor = (t: ReturnType<typeof setup>) =>
		new WorkspaceSaver(t.editor, { workspaceId: 'ws1', updatedAt: 't1', name: 'My comic', clientId: 'tab-a', fetch: t.fetchMock as unknown as typeof fetch });

	it('sends its client id and overwrites a newer copy that the same tab saved before a reload', async () => {
		const t = setup(async (_url, init) => (JSON.parse(init.body as string).force ? json({ updatedAt: 't10' }) : conflictBy('tab-a')));
		const saver = saverFor(t);
		expect(await saver.saveNow()).toBe(true);
		expect(t.fetchMock).toHaveBeenCalledTimes(2);
		expect(t.bodyOf(0)).toMatchObject({ clientId: 'tab-a', updatedAt: 't1' });
		expect(t.bodyOf(0).force).toBeUndefined();
		expect(t.bodyOf(1)).toMatchObject({ clientId: 'tab-a', force: true });
		expect(saver.status).toBe('saved');
		expect(saver.updatedAt).toBe('t10');
	});

	it('still reports a conflict when another tab or device saved the newer copy', async () => {
		for (const by of ['tab-b', undefined]) {
			const t = setup(async () => conflictBy(by));
			const saver = saverFor(t);
			expect(await saver.saveNow()).toBe(false);
			expect(t.fetchMock).toHaveBeenCalledTimes(1);
			expect(saver.status).toBe('conflict');
		}
	});

	it('does not overwrite on its own once this page has saved successfully', async () => {
		let reply: () => Response = () => json({ updatedAt: 't2' });
		const t = setup(async () => reply());
		const saver = saverFor(t);
		expect(await saver.saveNow()).toBe(true);
		t.edit();
		reply = () => conflictBy('tab-a');
		expect(await saver.saveNow()).toBe(false);
		expect(t.fetchMock).toHaveBeenCalledTimes(2);
		expect(saver.status).toBe('conflict');
	});

	it('leaves the document alone when there is no draft to restore', async () => {
		const t = setup(async () => json({ updatedAt: 't2' }));
		t.state.dirty = false;
		const saver = saverFor(t);
		expect(await saver.restoreDraft()).toBe(false);
		expect(t.load).not.toHaveBeenCalled();
	});
});
