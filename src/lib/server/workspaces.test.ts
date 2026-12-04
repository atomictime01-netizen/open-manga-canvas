import { describe, expect, it } from 'vitest';
import { emptyWorkspace } from '../engine/state';
import { encodePngSync } from './png';
import { getStore } from './store';
import { useTempDataDir } from './testing';
import {
	createWorkspace,
	deleteWorkspace,
	duplicateWorkspace,
	getWorkspace,
	listWorkspaces,
	renameWorkspace,
	saveWorkspace
} from './workspaces';

useTempDataDir();

const USER = 'user-a';
const OTHER = 'user-b';

describe('workspace storage', () => {
	it('creates a workspace with a default name and an empty document', async () => {
		const created = await createWorkspace(USER, { type: 'COMIC' });
		const stored = await getWorkspace(USER, created.id);
		expect(stored?.name).toBe('Untitled comic');
		expect(stored?.type).toBe('COMIC');
		expect(stored?.updatedAt).toBe(created.updatedAt);
		expect(stored?.document.type).toBe('COMIC');
		expect((await listWorkspaces(USER)).map((w) => w.id)).toEqual([created.id]);
	});

	it('saves when the client has the latest copy', async () => {
		const created = await createWorkspace(USER, { type: 'COMIC' });
		const document = { ...emptyWorkspace('COMIC'), marker: 'first save' };
		const result = await saveWorkspace(USER, created.id, { document, updatedAt: created.updatedAt, name: 'Chapter one' });
		expect(result.status).toBe('saved');
		const stored = await getWorkspace(USER, created.id);
		expect(stored?.name).toBe('Chapter one');
		expect((stored?.document as unknown as { marker: string }).marker).toBe('first save');
		if (result.status === 'saved') {
			expect(stored?.updatedAt).toBe(result.updatedAt);
			expect(Date.parse(result.updatedAt)).toBeGreaterThan(Date.parse(created.updatedAt));
		}
	});

	it('answers a conflict for a stale copy, and saves it when forced', async () => {
		const created = await createWorkspace(USER, { type: 'COMIC' });
		const fromTabOne = { ...emptyWorkspace('COMIC'), marker: 'tab one' };
		const fromTabTwo = { ...emptyWorkspace('COMIC'), marker: 'tab two' };

		const first = await saveWorkspace(USER, created.id, { document: fromTabOne, updatedAt: created.updatedAt });
		expect(first.status).toBe('saved');

		// Tab two still holds the time from before tab one saved.
		const stale = await saveWorkspace(USER, created.id, { document: fromTabTwo, updatedAt: created.updatedAt });
		expect(stale.status).toBe('conflict');
		if (first.status === 'saved' && stale.status === 'conflict') expect(stale.updatedAt).toBe(first.updatedAt);
		expect(((await getWorkspace(USER, created.id))?.document as unknown as { marker: string }).marker).toBe('tab one');

		const forced = await saveWorkspace(USER, created.id, { document: fromTabTwo, updatedAt: created.updatedAt, force: true });
		expect(forced.status).toBe('saved');
		expect(((await getWorkspace(USER, created.id))?.document as unknown as { marker: string }).marker).toBe('tab two');
	});

	it('gives every save a later time, even inside one millisecond', async () => {
		const created = await createWorkspace(USER, { type: 'INFINITE' });
		let seen = created.updatedAt;
		for (let i = 0; i < 5; i++) {
			const result = await saveWorkspace(USER, created.id, { document: emptyWorkspace('INFINITE'), updatedAt: seen });
			expect(result.status).toBe('saved');
			if (result.status !== 'saved') return;
			expect(Date.parse(result.updatedAt)).toBeGreaterThan(Date.parse(seen));
			seen = result.updatedAt;
		}
	});

	it('lets only one of two simultaneous saves of the same copy through', async () => {
		const created = await createWorkspace(USER, { type: 'COMIC' });
		const save = () => saveWorkspace(USER, created.id, { document: emptyWorkspace('COMIC'), updatedAt: created.updatedAt });
		const results = await Promise.all([save(), save()]);
		expect(results.map((r) => r.status).sort()).toEqual(['conflict', 'saved']);
	});

	it('hides a workspace from other users', async () => {
		const created = await createWorkspace(USER, { type: 'COMIC' });
		expect(await getWorkspace(OTHER, created.id)).toBeNull();
		expect(await renameWorkspace(OTHER, created.id, 'Mine now')).toBeNull();
		expect(await deleteWorkspace(OTHER, created.id)).toBe(false);
		expect(await duplicateWorkspace(OTHER, created.id)).toBeNull();
		const save = await saveWorkspace(OTHER, created.id, { document: emptyWorkspace('COMIC'), updatedAt: created.updatedAt, force: true });
		expect(save.status).toBe('not_found');
		expect(await getWorkspace(USER, created.id)).not.toBeNull();
	});

	it('refuses a document of the wrong type', async () => {
		const created = await createWorkspace(USER, { type: 'COMIC' });
		await expect(
			saveWorkspace(USER, created.id, { document: emptyWorkspace('INFINITE'), updatedAt: created.updatedAt })
		).rejects.toMatchObject({ status: 400 });
	});

	it('keeps one thumbnail per workspace and a rename does not look like an edit', async () => {
		const created = await createWorkspace(USER, { type: 'COMIC' });
		const thumbnail = `data:image/png;base64,${Buffer.from(encodePngSync(new Uint8Array(8 * 8 * 4).fill(200), 8, 8)).toString('base64')}`;

		const first = await saveWorkspace(USER, created.id, { document: emptyWorkspace('COMIC'), updatedAt: created.updatedAt, thumbnail });
		expect(first.status).toBe('saved');
		if (first.status !== 'saved') return;
		const second = await saveWorkspace(USER, created.id, { document: emptyWorkspace('COMIC'), updatedAt: first.updatedAt, thumbnail });
		expect(second.status).toBe('saved');
		if (second.status !== 'saved') return;

		const thumbnails = await getStore().images.filter((image) => image.kind === 'thumbnail');
		expect(thumbnails).toHaveLength(1);
		const [listed] = await listWorkspaces(USER);
		expect(listed.thumbnailUrl).toContain(thumbnails[0].id);

		const renamed = await renameWorkspace(USER, created.id, '  New title  ');
		expect(renamed?.name).toBe('New title');
		expect(renamed?.updatedAt).toBe(second.updatedAt);
	});

	it('duplicates and deletes', async () => {
		const created = await createWorkspace(USER, { type: 'COMIC', name: 'Original' });
		const copy = await duplicateWorkspace(USER, created.id);
		expect(copy).not.toBeNull();
		expect(copy?.id).not.toBe(created.id);
		expect(await listWorkspaces(USER)).toHaveLength(2);

		expect(await deleteWorkspace(USER, created.id)).toBe(true);
		expect(await getWorkspace(USER, created.id)).toBeNull();
		expect(await getStore().readDocument(created.id)).toBeNull();
		expect(await listWorkspaces(USER)).toHaveLength(1);
	});
});
