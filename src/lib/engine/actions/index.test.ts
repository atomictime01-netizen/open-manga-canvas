import { afterEach, describe, expect, it, vi } from 'vitest';
import { ROUTES } from '../../api/contract';
import { MAX_PARALLEL_GENERATIONS } from '../constants';
import { coverFit } from '../geometry';
import type { Layer } from '../layers';
import { pickGenerationSize, storyPanels } from '../panels';
import type { ImageLayerData } from '../types';
import { FLAT_COSTS, GenerationManager, imageInputFor, resolveSeed, snapSize } from './index';
import { MODELS, fakeServer, hangUntilAborted, jsonResponse, makeEditor, manualStream, promptParams, settle } from './testkit';

type Img = Layer<ImageLayerData>;

function setup(opts: Parameters<typeof makeEditor>[0] = {}, on?: Parameters<typeof fakeServer>[0]) {
	const kit = makeEditor(opts);
	kit.editor.applyPreset(2); // two by two
	const server = fakeServer(on);
	vi.stubGlobal('fetch', server.fetchFn);
	const credits = vi.fn();
	const manager = new GenerationManager(kit.editor, { workspaceId: 'ws1', models: MODELS, onCreditsChanged: credits });
	const panels = storyPanels(kit.editor.state.panels());
	const errors = () => kit.notices.filter((n) => n.kind === 'error');
	return { ...kit, ...server, manager, credits, panels, errors, state: kit.editor.state };
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('helpers', () => {
	it('keeps a given seed and makes a 31-bit one for a negative seed', () => {
		expect(resolveSeed(42)).toBe(42);
		for (let i = 0; i < 50; i++) {
			const s = resolveSeed(-1);
			expect(Number.isInteger(s)).toBe(true);
			expect(s).toBeGreaterThanOrEqual(0);
			expect(s).toBeLessThanOrEqual(0x7fffffff);
		}
		expect(resolveSeed(-1)).not.toBe(resolveSeed(-1));
	});

	it('sends a stored picture by id and a local one as pixels', () => {
		expect(imageInputFor('abc123', () => 'data:x')).toEqual({ id: 'abc123' });
		expect(imageInputFor('local:abc123', () => 'data:image/png;base64,AA')).toEqual({ dataUrl: 'data:image/png;base64,AA' });
	});

	it('snaps sizes to multiples of 8 within the limit', () => {
		expect(snapSize(1000, 1500)).toEqual({ width: 1000, height: 1504 });
		expect(snapSize(4000, 2000, 1024)).toEqual({ width: 1024, height: 512 });
	});
});

describe('GenerationManager.generate', () => {
	it('adds a placeholder in the panel at once and fills it when the pictures arrive', async () => {
		const t = setup();
		const panel = t.panels[0];
		const pending = t.manager.generate(promptParams({ count: 2, seed: 100 }), { panelId: panel.id });

		// Before anything came back.
		expect(panel.clippedLayers).toHaveLength(1);
		const layer = panel.clippedLayers[0] as Img;
		const size = pickGenerationSize(panel.width, panel.height);
		expect(layer.type).toBe('IMAGE');
		expect(layer.locked).toBe(true);
		expect(layer.clipped).toBe(true);
		expect(layer.runtime?.status).toBe('generating');
		const fit = coverFit(panel, size.width, size.height);
		expect(layer.transform).toMatchObject({ x: fit.x, y: fit.y, size: { width: fit.width, height: fit.height } });
		expect(t.state.selectedId).toBe(layer.id);
		expect(t.manager.jobs).toHaveLength(1);
		expect(t.manager.jobs[0]).toMatchObject({ layerId: layer.id, status: 'queued', progress: 0 });
		expect(t.events).toContain('GENERATION_CHANGED');

		expect(await pending).toBe(layer.id);
		expect(layer.data.variations).toEqual(['img-1-1', 'img-1-2']);
		expect(layer.data.variationsIdx).toBe(0);
		expect(layer.data.variationParams['img-1-1']).toMatchObject({ op: 'txt2img', seed: 100, prompt: 'a girl reading under a tree', model: 'sdxl-a' });
		expect(layer.data.variationParams['img-1-2'].seed).toBe(101);
		expect(layer.data.params).toBe(layer.data.variationParams['img-1-1']);
		expect(layer.originalSize).toEqual(size);
		expect(layer.runtime?.status).toBe('idle');
		expect(t.manager.jobs).toHaveLength(0);
		expect(t.state.dirty).toBe(true);
		// Once when the charge was made, once at the end.
		expect(t.credits).toHaveBeenCalledTimes(2);
		expect(t.errors()).toEqual([]);

		expect(t.calls).toHaveLength(1);
		expect(t.calls[0]).toMatchObject({ url: ROUTES.txt2img, method: 'POST' });
		expect(t.calls[0].body).toMatchObject({
			model: 'sdxl-a',
			prompt: 'a girl reading under a tree',
			negativePrompt: 'blurry',
			width: size.width,
			height: size.height,
			seed: 100,
			count: 2,
			workspaceId: 'ws1'
		});
	});

	it('undo and redo move the finished picture without asking the server again', async () => {
		const t = setup();
		const panel = t.panels[0];
		const id = await t.manager.generate(promptParams(), { panelId: panel.id });
		expect(t.state.history.undoStack).toHaveLength(1);

		t.editor.undo();
		expect(panel.clippedLayers).toHaveLength(0);
		t.editor.redo();
		expect(panel.clippedLayers).toHaveLength(1);
		expect(panel.clippedLayers[0].id).toBe(id);
		expect((panel.clippedLayers[0] as Img).data.variations).toEqual(['img-1-1']);
		expect(t.calls).toHaveLength(1);
	});

	it('removes the placeholder and its undo step when the request fails', async () => {
		const t = setup({}, () => jsonResponse({ error: 'Not enough credits.', code: 'insufficient_credits' }, 402));
		const panel = t.panels[1];
		const before = t.state.history.undoStack.length;
		const pending = t.manager.generate(promptParams(), { panelId: panel.id });
		expect(panel.clippedLayers).toHaveLength(1);
		expect(t.state.history.undoStack).toHaveLength(before + 1);

		expect(await pending).toBeNull();
		expect(panel.clippedLayers).toHaveLength(0);
		expect(t.state.history.undoStack).toHaveLength(before);
		expect(t.state.history.redoStack).toHaveLength(0);
		expect(t.state.canUndo).toBe(false);
		expect(t.state.selectedId).toBeNull();
		expect(t.manager.jobs).toHaveLength(0);
		expect(t.errors()).toHaveLength(1);
		expect(t.errors()[0].message).toMatch(/enough credits/);
	});

	it('mentions the refund when a failed job was refunded', async () => {
		const stream = manualStream();
		const t = setup({}, () => stream.response);
		const pending = t.manager.generate(promptParams(), { panelId: t.panels[0].id });
		stream.send({ debitId: 'd1', cost: 4 });
		stream.send({ status: 'FAILED', error: 'The model crashed.', refunded: true });
		expect(await pending).toBeNull();
		expect(t.errors()[0].message).toMatch(/The model crashed\. Your credits were refunded\./);
		expect(t.panels[0].clippedLayers).toHaveLength(0);
	});

	it('mirrors queue position and progress onto the layer and the job list', async () => {
		const stream = manualStream();
		const t = setup({}, () => stream.response);
		const panel = t.panels[0];
		const pending = t.manager.generate(promptParams(), { panelId: panel.id });
		const layer = panel.clippedLayers[0] as Img;
		const first = t.manager.jobs[0];

		stream.send({ debitId: 'd1', cost: 4 });
		stream.send({ status: 'IN_QUEUE', queue_position: 3 });
		await settle();
		expect(layer.runtime).toMatchObject({ status: 'generating', queuePosition: 3 });
		expect(t.manager.jobs[0]).toMatchObject({ status: 'queued', queuePosition: 3 });
		// Entries are replaced, not mutated, so a UI can compare them by identity.
		expect(t.manager.jobs[0]).not.toBe(first);
		expect(t.credits).toHaveBeenCalledTimes(1);

		stream.send({ status: 'IN_PROGRESS', logs: ' 40%|####      | 12/30' });
		await settle();
		expect(layer.runtime).toMatchObject({ queuePosition: null, progress: 0.4 });
		expect(t.manager.jobs[0]).toMatchObject({ status: 'running', queuePosition: null, progress: 0.4 });

		stream.send({ status: 'COMPLETED', output: { images: [{ id: 'img-a', width: 832, height: 1216, seed: 100 }] } });
		expect(await pending).toBe(layer.id);
		expect(layer.runtime).toMatchObject({ status: 'idle', progress: 0, queuePosition: null });
		expect(t.credits).toHaveBeenCalledTimes(2);
	});

	it('makes a free layer when there is no panel, and refuses a panel that is gone', async () => {
		const t = setup();
		const id = await t.manager.generate(promptParams({ width: 1024, height: 1024 }), { panelId: null });
		const layer = t.state.find(id!) as Img;
		expect(layer.container).toBe(t.state.root);
		expect(layer.clipped).toBe(false);
		expect(layer.locked).toBe(false);
		expect(layer.width / layer.height).toBeCloseTo(1);
		expect(layer.originalSize).toEqual({ width: 1024, height: 1024 });

		expect(await t.manager.generate(promptParams(), { panelId: 'no-such-panel' })).toBeNull();
		expect(t.calls).toHaveLength(1);
		expect(t.errors()).toHaveLength(1);
	});

	it('uses the selected panel when no target is given', async () => {
		const t = setup();
		t.state.select(t.panels[2].id);
		const id = await t.manager.generate(promptParams());
		expect(t.panels[2].clippedLayers.map((l) => l.id)).toEqual([id]);
	});

	it('asks for a prompt and a known model before doing anything', async () => {
		const t = setup();
		expect(await t.manager.generate(promptParams({ prompt: '   ' }), { panelId: t.panels[0].id })).toBeNull();
		expect(await t.manager.generate(promptParams({ model: 'nope' }), { panelId: t.panels[0].id })).toBeNull();
		expect(t.calls).toHaveLength(0);
		expect(t.panels[0].clippedLayers).toHaveLength(0);
		expect(t.notices).toHaveLength(2);
	});

	it('picks a random seed for -1 and leaves out what the model does not support', async () => {
		const t = setup();
		await t.manager.generate(promptParams({ model: 'flux-a', seed: -1, loras: [{ id: 'l1', weight: 1 }], referenceImageIds: ['ref1'] }), { panelId: null });
		const body = t.calls[0].body;
		expect(Number.isInteger(body.seed)).toBe(true);
		expect(body.seed).toBeGreaterThanOrEqual(0);
		expect(body.negativePrompt).toBeUndefined();
		expect(body.loras).toBeUndefined();
		expect(body.referenceImageIds).toBeUndefined();

		await t.manager.generate(promptParams({ model: 'gpt-a', referenceImageIds: ['r1', 'local:x', 'r2'] }), { panelId: null });
		expect(t.calls[1].body.referenceImageIds).toEqual(['r1', 'r2']);
	});

	it('runs at most ten at once, and a cancel ends a job quietly', async () => {
		const t = setup({}, (call) => hangUntilAborted(call));
		const running = Array.from({ length: MAX_PARALLEL_GENERATIONS }, () => t.manager.generate(promptParams(), { panelId: null, select: false }));
		expect(t.manager.jobs).toHaveLength(MAX_PARALLEL_GENERATIONS);
		expect(t.manager.freeSlots).toBe(0);
		const rootBefore = t.state.root.children.length;

		expect(await t.manager.generate(promptParams(), { panelId: null })).toBeNull();
		expect(t.state.root.children).toHaveLength(rootBefore);
		expect(t.notices).toHaveLength(1);
		expect(t.notices[0]).toMatchObject({ kind: 'info' });
		expect(t.calls).toHaveLength(MAX_PARALLEL_GENERATIONS);

		let freed = false;
		void t.manager.whenSlotFree().then(() => (freed = true));
		await settle();
		expect(freed).toBe(false);

		t.manager.cancel(t.manager.jobs[0].layerId);
		await settle();
		expect(freed).toBe(true);
		expect(t.manager.jobs).toHaveLength(MAX_PARALLEL_GENERATIONS - 1);

		t.manager.cancelAll();
		expect(await Promise.all(running)).toEqual(Array(MAX_PARALLEL_GENERATIONS).fill(null));
		expect(t.manager.jobs).toHaveLength(0);
		expect(t.state.root.children.filter((l) => l.type === 'IMAGE')).toHaveLength(0);
		expect(t.state.history.undoStack).toHaveLength(0);
		// Cancelling is not an error.
		expect(t.notices).toHaveLength(1);
	});

	it('stores the faces of a new picture and centres panel art on them', async () => {
		const faces = [{ bbox: [600, 100, 120, 120] as [number, number, number, number] }];
		const t = setup({ faces: () => faces });
		const panel = t.panels[0];
		const id = await t.manager.generate(promptParams({ width: 1216, height: 832 }), { panelId: panel.id });
		const layer = t.state.find(id!) as Img;
		// The detector saw an 832 x 1216 bitmap; the layer's picture is 1216 x 832.
		const stored = layer.data.faceStore['img-1-1'];
		expect(stored).toHaveLength(1);
		expect(stored[0].bbox[0]).toBeCloseTo((600 * 1216) / 832);
		// A wide picture in a tall panel has room to slide sideways towards the face.
		const plain = coverFit(panel, 1216, 832);
		expect(layer.transform.x).not.toBeCloseTo(plain.x);
		expect(layer.transform.x).toBeLessThanOrEqual(0);
		expect(layer.transform.x + layer.width).toBeGreaterThanOrEqual(panel.width - 0.001);
		expect(await t.manager.detectFaces(id!)).toBe(stored);
	});
});

describe('GenerationManager: results on the same layer', () => {
	async function withPicture(on?: Parameters<typeof fakeServer>[0]) {
		const t = setup({}, on);
		const id = (await t.manager.generate(promptParams({ seed: 100 }), { panelId: t.panels[0].id }))!;
		return { ...t, id, layer: t.state.find(id) as Img };
	}

	it('adds variations with the seed walked forward, as one undo step', async () => {
		const t = await withPicture();
		expect(await t.manager.moreVariations(t.id)).toBe(t.id);
		expect(t.calls[1].url).toBe(ROUTES.txt2img);
		expect(t.calls[1].body).toMatchObject({ seed: 101, prompt: 'a girl reading under a tree', count: 1 });
		expect(t.layer.data.variations).toEqual(['img-1-1', 'img-2-1']);
		expect(t.layer.data.variationsIdx).toBe(1);
		expect(t.layer.data.variationParams['img-2-1'].seed).toBe(101);
		expect(t.panels[0].clippedLayers).toHaveLength(1);
		expect(t.state.history.undoStack).toHaveLength(2);

		t.editor.undo();
		expect(t.layer.data.variations).toEqual(['img-1-1']);
		expect(t.layer.data.variationsIdx).toBe(0);
		t.editor.redo();
		expect(t.layer.data.variations).toEqual(['img-1-1', 'img-2-1']);
		expect(t.calls).toHaveLength(2);
	});

	it('leaves the layer as it was when a same-layer job fails', async () => {
		let fail = false;
		const t = await withPicture(() => (fail ? jsonResponse({ error: 'Busy.', code: 'server' }, 503) : undefined));
		fail = true;
		expect(await t.manager.moreVariations(t.id)).toBeNull();
		expect(t.layer.data.variations).toEqual(['img-1-1']);
		expect(t.layer.runtime?.status).toBe('idle');
		expect(t.state.history.undoStack).toHaveLength(1);
		expect(t.panels[0].clippedLayers).toHaveLength(1);
		expect(t.errors()).toHaveLength(1);
	});

	it('sends a stored picture by id for image to image', async () => {
		const t = await withPicture();
		expect(await t.manager.imageToImage(t.id, promptParams({ prompt: 'at night' }), 0.6)).toBe(t.id);
		expect(t.calls[1].url).toBe(ROUTES.img2img);
		expect(t.calls[1].body).toMatchObject({ image: { id: 'img-1-1' }, strength: 0.6, prompt: 'at night' });
		expect(t.layer.data.variations).toHaveLength(2);
		expect(t.layer.data.params?.op).toBe('img2img');

		// As a new layer: a sibling above the source, same place in the panel.
		const copyId = await t.manager.imageToImage(t.id, promptParams(), 0.5, true);
		expect(copyId).not.toBe(t.id);
		expect(t.panels[0].clippedLayers.map((l) => l.id)).toEqual([t.id, copyId]);
	});

	it('edits by instruction with a model that can edit', async () => {
		const t = await withPicture();
		expect(await t.manager.edit(t.id, 'make it rain', 'sdxl-a')).toBeNull();
		expect(t.calls).toHaveLength(1);

		expect(await t.manager.edit(t.id, '  make it rain ', '')).toBe(t.id);
		expect(t.calls[1].url).toBe(ROUTES.edit);
		expect(t.calls[1].body).toEqual({ image: { id: 'img-1-1' }, instruction: 'make it rain', model: 'gpt-a', count: 1, workspaceId: 'ws1' });
		expect(t.layer.data.lastEditPrompt).toBe('make it rain');
		expect(t.layer.data.lastEditModel).toBe('gpt-a');
		expect(t.layer.data.variations).toHaveLength(2);
		expect(t.layer.data.params).toMatchObject({ op: 'edit', prompt: 'make it rain', model: 'gpt-a' });
	});

	it('replaces the picture when the background is removed, and undo brings it back', async () => {
		const t = await withPicture();
		expect(await t.manager.background(t.id, 'replace')).toBeNull();
		expect(await t.manager.background(t.id, 'remove')).toBe(t.id);
		expect(t.calls[1].url).toBe(ROUTES.background);
		expect(t.calls[1].body).toEqual({ image: { id: 'img-1-1' }, mode: 'remove', workspaceId: 'ws1' });
		expect(t.layer.data.variations).toEqual(['img-2-1']);
		expect(t.layer.data.params?.op).toBe('background');
		t.editor.undo();
		expect(t.layer.data.variations).toEqual(['img-1-1']);
		expect(t.layer.data.params?.op).toBe('txt2img');
	});

	it('upscales into a new layer above, the same size on the page', async () => {
		const t = await withPicture((call) =>
			call.url === ROUTES.upscale
				? new Response(JSON.stringify({ status: 'COMPLETED', output: { images: [{ id: 'big', width: 1664, height: 2432, seed: 0 }] } }) + '\n')
				: undefined
		);
		const before = { ...t.layer.transform, size: { ...t.layer.transform.size } };
		const id = await t.manager.upscale(t.id);
		const big = t.state.find(id!) as Img;
		expect(t.calls[1].body).toEqual({ image: { id: 'img-1-1' }, scale: 2, workspaceId: 'ws1' });
		expect(t.panels[0].clippedLayers.map((l) => l.id)).toEqual([t.id, id]);
		expect(big.transform).toEqual(before);
		expect(big.originalSize).toEqual({ width: 1664, height: 2432 });
		expect(big.data.variations).toEqual(['big']);
	});

	it('asks for a mask before inpainting or erasing', async () => {
		const t = await withPicture();
		expect(await t.manager.erase(t.id)).toBeNull();
		expect(await t.manager.inpaint(t.id, promptParams())).toBeNull();
		expect(t.calls).toHaveLength(1);
		expect(t.notices.map((n) => n.kind)).toEqual(['info', 'info']);
	});

	it('will not start a second job on a layer that is still busy', async () => {
		let hang = false;
		const t = await withPicture((call) => (hang ? hangUntilAborted(call) : undefined));
		hang = true;
		const first = t.manager.moreVariations(t.id);
		expect(await t.manager.moreVariations(t.id)).toBeNull();
		expect(t.calls).toHaveLength(2);
		t.manager.cancel(t.id);
		expect(await first).toBeNull();
		expect(t.layer.runtime?.status).toBe('idle');
		expect(t.errors()).toEqual([]);
	});
});

describe('GenerationManager.estimateCost', () => {
	it('prices model operations per picture and the rest flat', () => {
		const { manager } = setup();
		expect(manager.estimateCost('txt2img', { model: 'flux-a', count: 3 })).toBe(18);
		expect(manager.estimateCost('txt2img', {})).toBe(4);
		expect(manager.estimateCost('img2img', { model: 'unknown' })).toBe(4);
		expect(manager.estimateCost('edit', {})).toBe(10);
		expect(manager.estimateCost('erase', {})).toBe(FLAT_COSTS.erase);
		expect(manager.estimateCost('upscale', {})).toBe(FLAT_COSTS.upscale);
		expect(manager.estimateCost('background', {})).toBe(FLAT_COSTS.backgroundRemove);
		expect(manager.estimateCost('import', {})).toBe(0);
		expect(manager.modelInfo('gpt-a')?.family).toBe('gpt');
		expect(manager.modelInfo('nope')).toBeUndefined();
	});
});
