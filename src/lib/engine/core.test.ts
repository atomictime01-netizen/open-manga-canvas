import { describe, expect, it } from 'vitest';
import {
	AddLayerCommand,
	ClipIntoCommand,
	DuplicateCommand,
	RemoveLayerCommand,
	SetDataCommand,
	SplitPanelCommand,
	TransformCommand,
	UnclipCommand
} from './commands';
import { GUTTER, HISTORY_LIMIT, PAGE_HEIGHT, PAGE_MARGIN, PAGE_WIDTH } from './constants';
import { coverFit, hitOrder, hitsLayer, localToWorld, worldCenter, worldToLocal, zoomAt } from './geometry';
import { cloneLayer, createImageLayer, createPanel, createTextLayer, deserializeLayer, serializeLayer } from './layers';
import {
	LAYOUT_PRESETS,
	assignPositions,
	buildPresetPanels,
	computeSplit,
	dragPanelCorner,
	dragPanelEdge,
	pageVertices,
	pickGenerationSize,
	recomputeNeighbours,
	storyPanels
} from './panels';
import { EditorState, emptyWorkspace } from './state';
import type { WorkspaceDoc } from './types';

const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('document round trip', () => {
	it('a hand-written comic survives load and save unchanged', () => {
		const state = EditorState.fromDoc(emptyWorkspace('COMIC'));
		const panel = createPanel(110, 110, 700, 900);
		panel.data.position = 1;
		state.root.addChild(panel);
		const img = createImageLayer({ x: -20, y: 0, width: 760, height: 900, originalWidth: 1024, originalHeight: 1216, imageIds: ['img1'] });
		img.locked = true;
		panel.addClipped(img);
		const text = createTextLayer(48, 48, { text: 'Hello', backgroundType: 'SPEECH_BUBBLE' });
		panel.addClipped(text);
		const doc1 = state.toDoc();
		const doc2 = EditorState.fromDoc(JSON.parse(JSON.stringify(doc1))).toDoc();
		expect(doc2).toEqual(doc1);
		expect(doc1.schemaVersion).toBe(1);
		expect(doc1.pages).toHaveLength(1);
	});

	it('anything that is not COMIC loads as an infinite canvas', () => {
		const doc = { ...emptyWorkspace('COMIC'), type: 'SOMETHING' } as unknown as WorkspaceDoc;
		const state = EditorState.fromDoc(doc);
		expect(state.type).toBe('INFINITE');
		expect(state.toDoc().pages).toEqual([]);
	});

	it('fills defaults for missing fields', () => {
		const layer = deserializeLayer({ id: 'x', type: 'TEXT', data: { text: 'Hi' } } as any);
		expect(layer.data.fontSize).toBe(50);
		expect(layer.data.tailGap).toBe(0.2);
		expect(layer.visible).toBe(true);
		expect(layer.transform.rotation).toBe(0);
	});

	it('cloning with new ids re-points neighbour references', () => {
		const state = EditorState.fromDoc(emptyWorkspace('COMIC'));
		for (const p of buildPresetPanels(2, 'LEFT_TO_RIGHT')) state.root.addChild(p);
		const copy = cloneLayer(state.root, true);
		const ids = new Set(copy.children.map((c) => c.id));
		for (const p of copy.children) {
			expect(state.find(p.id)).toBeNull();
			for (const side of ['left', 'right', 'top', 'bottom'] as const) for (const id of p.data.neighborPanels[side]) expect(ids.has(id)).toBe(true);
		}
	});
});

describe('geometry', () => {
	it('local and world conversions invert each other for a rotated clipped layer', () => {
		const panel = createPanel(200, 300, 600, 400);
		const img = createImageLayer({ x: 10, y: 20, width: 500, height: 250, originalWidth: 1000, originalHeight: 500 });
		img.transform.rotation = 0.4;
		panel.addClipped(img);
		const text = createTextLayer(100, 50);
		text.transform.rotation = -0.2;
		img.addClipped(text);
		const p = { x: 33, y: 44 };
		const back = worldToLocal(text, localToWorld(text, p));
		close(back.x, p.x);
		close(back.y, p.y);
	});

	it('a layer clipped into an image lives in the original pixel space', () => {
		const img = createImageLayer({ x: 100, y: 100, width: 500, height: 250, originalWidth: 1000, originalHeight: 500 });
		const child = createTextLayer(200, 100);
		img.addClipped(child);
		const w = localToWorld(child, { x: 0, y: 0 });
		close(w.x, 100 + 200 * 0.5);
		close(w.y, 100 + 100 * 0.5);
	});

	it('zoom keeps the point under the cursor fixed', () => {
		const view = { x: 40, y: -10, zoom: 0.5 };
		const p = { x: 300, y: 200 };
		const before = { x: (p.x - view.x) / view.zoom, y: (p.y - view.y) / view.zoom };
		const next = zoomAt(view, p, 2);
		close((p.x - next.x) / next.zoom, before.x);
		close((p.y - next.y) / next.zoom, before.y);
	});

	it('cover fit covers the panel and is centred', () => {
		const panel = createPanel(0, 0, 600, 300);
		const fit = coverFit(panel, 1024, 1024);
		expect(fit.width).toBeGreaterThanOrEqual(600);
		expect(fit.height).toBeGreaterThanOrEqual(300);
		close(fit.x + fit.width / 2, 300);
		close(fit.y + fit.height / 2, 150);
	});

	it('hit order is topmost first with clipped layers before their host', () => {
		const state = EditorState.fromDoc(emptyWorkspace('COMIC'));
		const a = createPanel(0, 0, 500, 500, 'A');
		const b = createPanel(100, 100, 500, 500, 'B');
		state.root.addChild(a);
		state.root.addChild(b);
		const inner = createTextLayer(10, 10);
		b.addClipped(inner);
		expect(hitOrder(state.root).map((l) => l.name)).toEqual(['Text', 'B', 'A']);
		expect(hitsLayer(a, { x: 5, y: 5 }, null)).toBe(true);
		// A clipped layer only counts where its host shows it.
		inner.transform.x = -400;
		expect(hitsLayer(inner, localToWorld(inner, { x: 5, y: 5 }), null)).toBe(false);
		expect(hitsLayer(inner, localToWorld(inner, { x: 5, y: 5 }), inner.id)).toBe(true);
	});
});

describe('panels', () => {
	it('every preset stays on the margins and has the documented panel count', () => {
		expect(LAYOUT_PRESETS.map((p) => p.panels.length)).toEqual([1, 3, 4, 4, 4, 6, 2, 2, 3, 4, 6, 5]);
		for (const preset of LAYOUT_PRESETS) {
			for (const quad of preset.panels) {
				for (const v of quad) {
					expect(v.x).toBeGreaterThanOrEqual(PAGE_MARGIN - 1e-6);
					expect(v.x).toBeLessThanOrEqual(PAGE_WIDTH - PAGE_MARGIN + 1e-6);
					expect(v.y).toBeGreaterThanOrEqual(PAGE_MARGIN - 1e-6);
					expect(v.y).toBeLessThanOrEqual(PAGE_HEIGHT - PAGE_MARGIN + 1e-6);
				}
			}
		}
	});

	it('a 2 x 2 grid has neighbours and reading order in both directions', () => {
		const ltr = buildPresetPanels(2, 'LEFT_TO_RIGHT');
		const byPos = (n: number) => ltr.find((p) => p.data.position === n)!;
		expect(byPos(1).transform.x).toBeLessThan(byPos(2).transform.x);
		expect(byPos(1).transform.y).toBeLessThan(byPos(3).transform.y);
		expect(byPos(1).data.neighborPanels.right).toEqual([byPos(2).id]);
		expect(byPos(1).data.neighborPanels.bottom).toEqual([byPos(3).id]);
		expect(byPos(4).data.neighborPanels.left).toEqual([byPos(3).id]);
		expect(byPos(4).data.neighborPanels.top).toEqual([byPos(2).id]);
		const rtl = buildPresetPanels(2, 'RIGHT_TO_LEFT');
		const r1 = rtl.find((p) => p.data.position === 1)!;
		const r2 = rtl.find((p) => p.data.position === 2)!;
		expect(r1.transform.x).toBeGreaterThan(r2.transform.x);
	});

	it('an edge drag keeps the 30 px gutter by moving the neighbour', () => {
		const panels = buildPresetPanels(2, 'LEFT_TO_RIGHT');
		const lookup = (id: string) => panels.find((p) => p.id === id) ?? null;
		const a = panels.find((p) => p.data.position === 1)!;
		const b = panels.find((p) => p.data.position === 2)!;
		const touched = dragPanelEdge(a, 'right', 120, lookup);
		expect(touched).toHaveLength(2);
		const ar = pageVertices(a)[1].x;
		const bl = pageVertices(b)[0].x;
		close(bl - ar, GUTTER);
		// The far edge of the neighbour did not move.
		close(pageVertices(b)[1].x, PAGE_WIDTH - PAGE_MARGIN);
	});

	it('a corner drag moves the matching corners of both neighbours and keeps the bounding box normalised', () => {
		const panels = buildPresetPanels(2, 'LEFT_TO_RIGHT');
		const lookup = (id: string) => panels.find((p) => p.id === id) ?? null;
		const a = panels.find((p) => p.data.position === 1)!;
		const right = panels.find((p) => p.data.position === 2)!;
		const below = panels.find((p) => p.data.position === 3)!;
		const rightBefore = pageVertices(right)[3];
		const belowBefore = pageVertices(below)[1];
		dragPanelCorner(a, 2, { x: 40, y: 60 }, lookup);
		close(pageVertices(right)[3].x, rightBefore.x + 40);
		close(pageVertices(right)[3].y, rightBefore.y + 60);
		close(pageVertices(below)[1].x, belowBefore.x + 40);
		close(pageVertices(below)[1].y, belowBefore.y + 60);
		for (const p of [a, right, below]) {
			const xs = p.data.vertices.map((v) => v.x);
			const ys = p.data.vertices.map((v) => v.y);
			close(Math.min(...xs), 0);
			close(Math.min(...ys), 0);
			close(Math.max(...xs), p.width);
			close(Math.max(...ys), p.height);
		}
	});

	it('locked neighbours and ignoreNeighbors are respected', () => {
		const panels = buildPresetPanels(2, 'LEFT_TO_RIGHT');
		const lookup = (id: string) => panels.find((p) => p.id === id) ?? null;
		const a = panels.find((p) => p.data.position === 1)!;
		const b = panels.find((p) => p.data.position === 2)!;
		b.locked = true;
		expect(dragPanelEdge(a, 'right', 50, lookup)).toEqual([a]);
		b.locked = false;
		a.data.ignoreNeighbors = true;
		expect(dragPanelEdge(a, 'right', 50, lookup)).toEqual([a]);
	});

	it('a left/right split leaves a gutter-wide gap and keeps the outer edges', () => {
		const p = createPanel(0, 0, 1000, 400);
		const { first, second } = computeSplit(p.data.vertices, 'LEFT_RIGHT');
		close(second[0].x - first[1].x, GUTTER);
		close(first[0].x, 0);
		close(second[1].x, 1000);
		const tb = computeSplit(p.data.vertices, 'TOP_BOTTOM');
		close(tb.second[0].y - tb.first[3].y, GUTTER);
	});

	it('picks the generation size with the closest aspect ratio', () => {
		expect(pickGenerationSize(1000, 1000)).toEqual({ width: 1024, height: 1024 });
		expect(pickGenerationSize(1480, 600)).toEqual({ width: 1536, height: 640 });
		expect(pickGenerationSize(1480, 700)).toEqual({ width: 1408, height: 704 });
		expect(pickGenerationSize(700, 1400)).toEqual({ width: 704, height: 1408 });
		expect(pickGenerationSize(0, 10)).toEqual({ width: 1024, height: 1024 });
	});

	it('panels marked -1 stay out of the story', () => {
		const panels = buildPresetPanels(9, 'LEFT_TO_RIGHT');
		panels[1].data.position = -1;
		assignPositions(panels, 'LEFT_TO_RIGHT');
		expect(storyPanels(panels).map((p) => p.data.position)).toEqual([1, 2, 3]);
		expect(panels[1].data.position).toBe(-1);
	});
});

describe('commands and undo', () => {
	const setup = () => {
		const state = EditorState.fromDoc(emptyWorkspace('COMIC'));
		const panel = createPanel(110, 110, 800, 600);
		panel.data.position = 1;
		state.execute(new AddLayerCommand(panel));
		return { state, panel };
	};

	it('add, transform and remove undo and redo cleanly', () => {
		const { state, panel } = setup();
		const before = JSON.stringify(state.toDoc());
		const t0 = { ...panel.transform, size: { ...panel.transform.size } };
		state.execute(new TransformCommand(panel.id, t0, { ...t0, x: 300 }));
		expect(state.find(panel.id)!.transform.x).toBe(300);
		state.execute(new RemoveLayerCommand(panel.id));
		expect(state.find(panel.id)).toBeNull();
		state.undo();
		state.undo();
		expect(JSON.stringify(state.toDoc())).toBe(before);
		state.redo();
		state.redo();
		expect(state.find(panel.id)).toBeNull();
		expect(state.canRedo).toBe(false);
	});

	it('keeps at most 100 steps and clears redo on a new command', () => {
		const { state, panel } = setup();
		for (let i = 0; i < HISTORY_LIMIT + 20; i++) {
			const t = { ...panel.transform, size: { ...panel.transform.size } };
			state.execute(new TransformCommand(panel.id, t, { ...t, x: t.x + 1 }));
		}
		expect(state.history.undoStack.length).toBe(HISTORY_LIMIT);
		state.undo();
		expect(state.canRedo).toBe(true);
		state.execute(new DuplicateCommand(panel.id));
		expect(state.canRedo).toBe(false);
	});

	it('each page has its own history', () => {
		const { state } = setup();
		expect(state.canUndo).toBe(true);
		state.addPage();
		expect(state.pageIndex).toBe(1);
		expect(state.canUndo).toBe(false);
		state.setPage(0);
		expect(state.canUndo).toBe(true);
	});

	it('clip and unclip keep the layer where it is on the page', () => {
		const { state, panel } = setup();
		const text = createTextLayer(400, 300);
		text.transform.rotation = 0.3;
		state.execute(new AddLayerCommand(text));
		const c0 = worldCenter(text);
		state.execute(new ClipIntoCommand(text.id, panel.id));
		expect(state.find(text.id)!.clipped).toBe(true);
		let c = worldCenter(state.find(text.id)!);
		close(c.x, c0.x);
		close(c.y, c0.y);
		state.execute(new UnclipCommand(text.id));
		expect(state.find(text.id)!.clipped).toBe(false);
		c = worldCenter(state.find(text.id)!);
		close(c.x, c0.x);
		close(c.y, c0.y);
		state.undo();
		state.undo();
		expect(state.find(text.id)!.container).toBe(state.root);
	});

	it('a split gives both halves the same picture, and undo restores numbering', () => {
		const { state, panel } = setup();
		const img = createImageLayer({ x: 0, y: 0, width: 800, height: 600, imageIds: ['a'] });
		panel.addClipped(img);
		const worldBefore = localToWorld(img, { x: 0, y: 0 });
		const cmd = new SplitPanelCommand(panel.id, 'LEFT_RIGHT');
		state.execute(cmd);
		const second = state.find(cmd.newPanelId!)!;
		expect(state.panels()).toHaveLength(2);
		const a = localToWorld(panel.clippedLayers[0], { x: 0, y: 0 });
		const b = localToWorld(second.clippedLayers[0], { x: 0, y: 0 });
		close(a.x, worldBefore.x);
		close(b.x, worldBefore.x);
		close(b.y, worldBefore.y);
		expect(second.clippedLayers[0].id).not.toBe(panel.clippedLayers[0].id);
		expect([panel.data.position, second.data.position].sort()).toEqual([1, 2]);
		expect(panel.data.neighborPanels.right).toEqual([second.id]);
		state.undo();
		expect(state.panels()).toHaveLength(1);
		expect(panel.data.position).toBe(1);
		close(panel.width, 800);
		state.redo();
		expect(state.panels()).toHaveLength(2);
	});

	it('a data patch can remove a field and put it back', () => {
		const { state } = setup();
		const img = createImageLayer({ x: 0, y: 0, width: 100, height: 100, imageIds: ['a'] });
		state.execute(new AddLayerCommand(img));
		const mask = { mask: [{ x: 1, y: 2, radius: 3 }], blurRadius: 8, feathering: 0, fullImage: true };
		state.execute(new SetDataCommand(img.id, { maskParams: undefined }, { maskParams: mask }));
		expect(img.data.maskParams).toEqual(mask);
		state.undo();
		expect('maskParams' in img.data).toBe(false);
		state.redo();
		expect(img.data.maskParams).toEqual(mask);
	});

	it('serialising never leaks runtime fields', () => {
		const { state, panel } = setup();
		const json = JSON.stringify(serializeLayer(panel));
		expect(json).not.toContain('container');
		expect(json).not.toContain('runtime');
		expect(json).not.toContain('revision');
		expect(state.dirty).toBe(true);
	});
});
