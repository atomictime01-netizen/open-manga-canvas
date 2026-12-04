import { describe, expect, it } from 'vitest';
import { CHROME } from './constants';
import { type Handle, hitHandle, layerHandles } from './handles';
import { createImageLayer, createPanel, createPoseLayer, createRoot, createTextLayer } from './layers';
import { tailGeometry } from './text/bubble';
import type { Vec } from './types';

const find = (handles: Handle[], kind: Handle['kind'], index: number): Handle => {
	const h = handles.find((x) => x.kind === kind && x.index === index);
	if (!h) throw new Error(`no ${kind} ${index}`);
	return h;
};

const near = (p: Vec, x: number, y: number): void => {
	expect(p.x).toBeCloseTo(x, 6);
	expect(p.y).toBeCloseTo(y, 6);
};

/** An image layer on a page, so it has a container and its rotation counts. */
function image(x: number, y: number, w: number, h: number, rotation = 0) {
	const root = createRoot();
	const layer = createImageLayer({ x, y, width: w, height: h });
	layer.transform.rotation = rotation;
	root.addChild(layer);
	return layer;
}

describe('layerHandles', () => {
	it('gives a plain box 4 corners, 4 edges and a rotation handle', () => {
		const layer = image(100, 50, 200, 100);
		const hs = layerHandles(layer, 1);
		expect(hs.filter((h) => h.kind === 'corner').length).toBe(4);
		expect(hs.filter((h) => h.kind === 'edge').length).toBe(4);
		expect(hs.filter((h) => h.kind === 'rotate').length).toBe(1);
		expect(hs.length).toBe(9);
		near(find(hs, 'corner', 0).world, 100, 50);
		near(find(hs, 'corner', 1).world, 300, 50);
		near(find(hs, 'corner', 2).world, 300, 150);
		near(find(hs, 'corner', 3).world, 100, 150);
		near(find(hs, 'edge', 0).world, 200, 50);
		near(find(hs, 'edge', 1).world, 300, 100);
		near(find(hs, 'edge', 2).world, 200, 150);
		near(find(hs, 'edge', 3).world, 100, 100);
		near(find(hs, 'rotate', 0).world, 200, 50 - CHROME.rotationHandleOffset);
	});

	it('turns every handle with a rotated box', () => {
		// A quarter turn clockwise about the centre (200, 100).
		const layer = image(100, 50, 200, 100, Math.PI / 2);
		const hs = layerHandles(layer, 1);
		near(find(hs, 'corner', 0).world, 250, 0);
		near(find(hs, 'corner', 1).world, 250, 200);
		near(find(hs, 'corner', 2).world, 150, 200);
		near(find(hs, 'corner', 3).world, 150, 0);
		near(find(hs, 'edge', 0).world, 250, 100);
		near(find(hs, 'edge', 1).world, 200, 200);
		near(find(hs, 'edge', 2).world, 150, 100);
		near(find(hs, 'edge', 3).world, 200, 0);
		// "Above the top centre" now points along +x.
		near(find(hs, 'rotate', 0).world, 250 + CHROME.rotationHandleOffset, 100);
	});

	it('keeps the rotation handle a fixed screen distance away', () => {
		const layer = image(100, 50, 200, 100, Math.PI / 2);
		near(find(layerHandles(layer, 2), 'rotate', 0).world, 250 + CHROME.rotationHandleOffset / 2, 100);
		near(find(layerHandles(layer, 0.5), 'rotate', 0).world, 250 + CHROME.rotationHandleOffset * 2, 100);
	});

	it('follows an arbitrary rotation', () => {
		const a = 0.6;
		const layer = image(0, 0, 300, 120, a);
		const hs = layerHandles(layer, 1);
		const c = { x: 150, y: 60 };
		const turn = (x: number, y: number): Vec => ({
			x: c.x + (x - c.x) * Math.cos(a) - (y - c.y) * Math.sin(a),
			y: c.y + (x - c.x) * Math.sin(a) + (y - c.y) * Math.cos(a)
		});
		const tl = turn(0, 0);
		near(find(hs, 'corner', 0).world, tl.x, tl.y);
		const br = turn(300, 120);
		near(find(hs, 'corner', 2).world, br.x, br.y);
		const rot = turn(150, -CHROME.rotationHandleOffset);
		near(find(hs, 'rotate', 0).world, rot.x, rot.y);
	});

	it('has none for locked or hidden layers', () => {
		const layer = image(0, 0, 100, 100);
		layer.locked = true;
		expect(layerHandles(layer, 1)).toEqual([]);
		expect(hitHandle(layer, { x: 0, y: 0 }, 1)).toBeNull();
		layer.locked = false;
		layer.visible = false;
		expect(layerHandles(layer, 1)).toEqual([]);
	});

	it('drops edge bars on sides too short to hold one', () => {
		const layer = image(0, 0, 200, 10);
		const kinds = layerHandles(layer, 1).filter((h) => h.kind === 'edge').map((h) => h.index);
		expect(kinds).toEqual([0, 2]);
	});

	it('gives panels vertices and edge bars, and no rotation handle', () => {
		const root = createRoot();
		const panel = createPanel(110, 110, 400, 300);
		panel.data.vertices[1] = { x: 400, y: 40 };
		root.addChild(panel);
		const hs = layerHandles(panel, 1);
		expect(hs.map((h) => h.kind).sort()).toEqual(['panel-edge', 'panel-edge', 'panel-edge', 'panel-edge', 'vertex', 'vertex', 'vertex', 'vertex']);
		near(find(hs, 'vertex', 0).world, 110, 110);
		near(find(hs, 'vertex', 1).world, 510, 150);
		near(find(hs, 'vertex', 2).world, 510, 410);
		near(find(hs, 'vertex', 3).world, 110, 410);
		near(find(hs, 'panel-edge', 0).world, 310, 130);
		near(find(hs, 'panel-edge', 1).world, 510, 280);
		near(find(hs, 'panel-edge', 2).world, 310, 410);
		near(find(hs, 'panel-edge', 3).world, 110, 260);
	});

	it('gives poses joints and corners only', () => {
		const root = createRoot();
		const pose = createPoseLayer(10, 20, 100, 200);
		pose.data.body.candidate[4] = [-1, -1];
		root.addChild(pose);
		const hs = layerHandles(pose, 1);
		expect(hs.filter((h) => h.kind === 'joint').length).toBe(17);
		expect(hs.some((h) => h.kind === 'joint' && h.index === 4)).toBe(false);
		expect(hs.filter((h) => h.kind === 'corner').length).toBe(4);
		expect(hs.some((h) => h.kind === 'edge' || h.kind === 'rotate')).toBe(false);
		// The nose is stored at (0.5, 0.1) of the box.
		near(find(hs, 'joint', 0).world, 10 + 50, 20 + 20);
	});

	it('adds a tail handle at the tip of a procedural bubble', () => {
		const root = createRoot();
		const text = createTextLayer(200, 300, { backgroundType: 'SPEECH_BUBBLE', bubbleStyle: 'b0', hasTail: true, tailLength: 80 });
		root.addChild(text);
		const tip = tailGeometry(text.transform.size, text.data).tip;
		near(find(layerHandles(text, 1), 'tail', 0).world, 200 + tip.x, 300 + tip.y);

		// Rotated: the tip turns about the layer centre with everything else.
		text.transform.rotation = Math.PI;
		near(find(layerHandles(text, 1), 'tail', 0).world, 200 + (text.width - tip.x), 300 + (text.height - tip.y));

		for (const patch of [{ hasTail: false }, { bubbleStyle: 'b3' }, { backgroundType: 'RECTANGLE' as const }]) {
			const other = createTextLayer(0, 0, { backgroundType: 'SPEECH_BUBBLE', ...patch });
			root.addChild(other);
			expect(layerHandles(other, 1).some((h) => h.kind === 'tail')).toBe(false);
		}
	});
});

describe('hitHandle', () => {
	it('finds corners, edges and the rotation handle of a rotated box', () => {
		const layer = image(100, 50, 200, 100, Math.PI / 2);
		expect(hitHandle(layer, { x: 252, y: 3 }, 1)).toMatchObject({ kind: 'corner', index: 0 });
		expect(hitHandle(layer, { x: 150, y: 198 }, 1)).toMatchObject({ kind: 'corner', index: 2 });
		expect(hitHandle(layer, { x: 251, y: 110 }, 1)).toMatchObject({ kind: 'edge', index: 0 });
		expect(hitHandle(layer, { x: 200, y: 1 }, 1)).toMatchObject({ kind: 'edge', index: 3 });
		expect(hitHandle(layer, { x: 270, y: 100 }, 1)).toMatchObject({ kind: 'rotate', index: 0 });
		expect(hitHandle(layer, { x: 200, y: 100 }, 1)).toBeNull();
		expect(hitHandle(layer, { x: 400, y: 400 }, 1)).toBeNull();
	});

	it('measures grab radii in screen pixels', () => {
		const layer = image(0, 0, 400, 400);
		// 20 world units from the corner: outside the 14 px radius at zoom 1, inside it at zoom 0.5.
		expect(hitHandle(layer, { x: -20, y: 0 }, 1)).toBeNull();
		expect(hitHandle(layer, { x: -20, y: 0 }, 0.5)).toMatchObject({ kind: 'corner', index: 0 });
		// 10 world units away is 40 px at zoom 4.
		expect(hitHandle(layer, { x: -10, y: 0 }, 4)).toBeNull();
	});

	it('prefers the tail over everything, then joints, rotation, corners, edges', () => {
		const root = createRoot();
		// A tail that ends right on the bottom-right corner.
		const text = createTextLayer(0, 0, { backgroundType: 'SPEECH_BUBBLE' });
		root.addChild(text);
		const tip = tailGeometry(text.transform.size, text.data).tip;
		expect(hitHandle(text, tip, 1)).toMatchObject({ kind: 'tail' });

		// A pose joint dragged onto a corner still wins over the corner.
		const pose = createPoseLayer(0, 0, 100, 200);
		pose.data.body.candidate[0] = [0, 0];
		root.addChild(pose);
		expect(hitHandle(pose, { x: 1, y: 1 }, 1)).toMatchObject({ kind: 'joint', index: 0 });

		// On a tiny box the corner wins over the edge bar next to it.
		const small = image(0, 0, 30, 30);
		expect(hitHandle(small, { x: 6, y: 0 }, 1)).toMatchObject({ kind: 'corner', index: 0 });
	});

	it('picks the nearest handle of the same kind', () => {
		const small = image(0, 0, 20, 20);
		expect(hitHandle(small, { x: 12, y: 0 }, 1)).toMatchObject({ kind: 'corner', index: 1 });
		expect(hitHandle(small, { x: 8, y: 0 }, 1)).toMatchObject({ kind: 'corner', index: 0 });
	});

	it('gives panel vertices a generous world-unit radius, and edges the rest', () => {
		const root = createRoot();
		const panel = createPanel(0, 0, 600, 400);
		root.addChild(panel);
		// 25 world units from a vertex: more than 14 px at zoom 1, but inside the 30-unit radius.
		expect(hitHandle(panel, { x: 25, y: 0 }, 1)).toMatchObject({ kind: 'vertex', index: 0 });
		// At a small zoom the screen radius is the larger one: 40 units is 10 px at zoom 0.25.
		expect(hitHandle(panel, { x: 40, y: 0 }, 0.25)).toMatchObject({ kind: 'vertex', index: 0 });
		expect(hitHandle(panel, { x: 300, y: 2 }, 1)).toMatchObject({ kind: 'panel-edge', index: 0 });
		expect(hitHandle(panel, { x: 598, y: 200 }, 1)).toMatchObject({ kind: 'panel-edge', index: 1 });
		expect(hitHandle(panel, { x: 300, y: 398 }, 1)).toMatchObject({ kind: 'panel-edge', index: 2 });
		expect(hitHandle(panel, { x: 1, y: 210 }, 1)).toMatchObject({ kind: 'panel-edge', index: 3 });
		expect(hitHandle(panel, { x: 300, y: 200 }, 1)).toBeNull();
	});
});
