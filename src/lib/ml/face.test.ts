import { describe, expect, it } from 'vitest';
import type { Bitmap, FaceDetector, ImageSource } from '../engine/host';
import { createImageLayer } from '../engine/layers';
import type { FaceBox } from '../engine/types';
import { MediaPipeFaceDetector, detectFacesCached, detectionsToFaceBoxes, getFaceDetector, sortFacesReadingOrder, suppressOverlaps } from './face';

const box = (x: number, y: number, w = 10, h = 10, score?: number): FaceBox => (score === undefined ? { bbox: [x, y, w, h] } : { bbox: [x, y, w, h], score });

describe('sortFacesReadingOrder', () => {
	const faces = [box(300, 50), box(20, 80), box(150, 10)];

	it('goes left to right by centre x', () => {
		expect(sortFacesReadingOrder(faces, 'LEFT_TO_RIGHT').map((f) => f.bbox[0])).toEqual([20, 150, 300]);
	});

	it('goes right to left for manga order', () => {
		expect(sortFacesReadingOrder(faces, 'RIGHT_TO_LEFT').map((f) => f.bbox[0])).toEqual([300, 150, 20]);
	});

	it('uses the centre, not the left edge', () => {
		const wide = box(0, 0, 400, 10); // centre 200
		const narrow = box(100, 0, 10, 10); // centre 105
		expect(sortFacesReadingOrder([wide, narrow], 'LEFT_TO_RIGHT')).toEqual([narrow, wide]);
	});

	it('breaks ties from top to bottom in both directions', () => {
		const top = box(50, 10);
		const bottom = box(50, 200);
		expect(sortFacesReadingOrder([bottom, top], 'LEFT_TO_RIGHT')).toEqual([top, bottom]);
		expect(sortFacesReadingOrder([bottom, top], 'RIGHT_TO_LEFT')).toEqual([top, bottom]);
	});

	it('does not change the list it was given', () => {
		const copy = [...faces];
		sortFacesReadingOrder(faces, 'RIGHT_TO_LEFT');
		expect(faces).toEqual(copy);
	});
});

describe('detectionsToFaceBoxes', () => {
	it('converts, clamps to the image and drops empty or weak boxes', () => {
		const out = detectionsToFaceBoxes(
			[
				{ boundingBox: { originX: 10, originY: 20, width: 30, height: 40 }, categories: [{ score: 0.9 }] },
				{ boundingBox: { originX: -20, originY: 90, width: 50, height: 50 }, categories: [{ score: 0.6 }] },
				{ boundingBox: { originX: 500, originY: 500, width: 10, height: 10 }, categories: [{ score: 0.8 }] },
				{ boundingBox: { originX: 60, originY: 0, width: 20, height: 20 }, categories: [{ score: 0.1 }] },
				{ categories: [{ score: 0.99 }] }
			],
			100,
			100
		);
		expect(out).toEqual([
			{ bbox: [10, 20, 30, 40], score: 0.9 },
			{ bbox: [0, 90, 30, 10], score: 0.6 }
		]);
	});

	it('keeps the better of two boxes on the same face', () => {
		const out = detectionsToFaceBoxes(
			[
				{ boundingBox: { originX: 10, originY: 10, width: 50, height: 50 }, categories: [{ score: 0.5 }] },
				{ boundingBox: { originX: 12, originY: 11, width: 50, height: 50 }, categories: [{ score: 0.8 }] }
			],
			200,
			200
		);
		expect(out).toHaveLength(1);
		expect(out[0].score).toBe(0.8);
	});
});

describe('suppressOverlaps', () => {
	it('keeps boxes that overlap less than the threshold', () => {
		const a = box(0, 0, 100, 100, 0.9);
		const b = box(50, 0, 100, 100, 0.8); // IoU 1/3
		expect(suppressOverlaps([a, b], 0.7)).toHaveLength(2);
		expect(suppressOverlaps([a, b], 0.3)).toEqual([a]);
	});
});

function fakeImages(bitmaps: Record<string, Bitmap>): ImageSource & { loads: string[] } {
	const loads: string[] = [];
	return {
		loads,
		peek: (id) => bitmaps[id] ?? null,
		load: async (id) => {
			loads.push(id);
			const b = bitmaps[id];
			if (!b) throw new Error('missing');
			return b;
		},
		status: (id) => (bitmaps[id] ? 'ready' : 'idle'),
		put: () => {},
		blob: async () => new Blob(),
		upload: async () => ({ id: 'x', width: 1, height: 1 }),
		release: () => {},
		onLoad: () => () => {}
	};
}

const bitmap = (width: number, height: number): Bitmap => ({ width, height }) as unknown as Bitmap;

describe('detectFacesCached', () => {
	it('uses the stored faces without loading or detecting', async () => {
		const layer = createImageLayer({ x: 0, y: 0, width: 100, height: 100, imageIds: ['a'] });
		const stored = [box(1, 2, 3, 4)];
		layer.data.faceStore.a = stored;
		const images = fakeImages({ a: bitmap(100, 100) });
		let runs = 0;
		const detector: FaceDetector = { detect: async () => (runs++, []) };
		expect(await detectFacesCached(layer, images, detector)).toBe(stored);
		expect(runs).toBe(0);
		expect(images.loads).toEqual([]);
	});

	it('detects once, stores under the image id, and scales to original pixels', async () => {
		const layer = createImageLayer({ x: 0, y: 0, width: 300, height: 300, originalWidth: 1000, originalHeight: 2000, imageIds: ['a'] });
		const images = fakeImages({ a: bitmap(500, 500) }); // half / quarter resolution copy
		let runs = 0;
		const detector: FaceDetector = { detect: async () => (runs++, [box(100, 100, 50, 50, 0.9)]) };

		const [first, second] = await Promise.all([detectFacesCached(layer, images, detector), detectFacesCached(layer, images, detector)]);
		expect(runs).toBe(1);
		expect(first).toEqual([{ bbox: [200, 400, 100, 200], score: 0.9 }]);
		expect(second).toEqual(first);
		expect(layer.data.faceStore.a).toEqual(first);

		await detectFacesCached(layer, images, detector);
		expect(runs).toBe(1);
	});

	it('stores an empty result from a working detector', async () => {
		const layer = createImageLayer({ x: 0, y: 0, width: 10, height: 10, imageIds: ['a'] });
		const detector: FaceDetector = { detect: async () => [] };
		expect(await detectFacesCached(layer, fakeImages({ a: bitmap(10, 10) }), detector)).toEqual([]);
		expect(layer.data.faceStore.a).toEqual([]);
	});

	it('stores nothing when the detector is unavailable, the image is missing, or detect throws', async () => {
		const layer = createImageLayer({ x: 0, y: 0, width: 10, height: 10, imageIds: ['a'] });
		const unavailable = { available: false, detect: async () => [] } as FaceDetector;
		expect(await detectFacesCached(layer, fakeImages({ a: bitmap(10, 10) }), unavailable)).toEqual([]);
		expect(layer.data.faceStore.a).toBeUndefined();

		const fine: FaceDetector = { detect: async () => [box(0, 0)] };
		expect(await detectFacesCached(layer, fakeImages({}), fine)).toEqual([]);
		expect(layer.data.faceStore.a).toBeUndefined();

		const broken: FaceDetector = {
			detect: async () => {
				throw new Error('boom');
			}
		};
		expect(await detectFacesCached(layer, fakeImages({ a: bitmap(10, 10) }), broken)).toEqual([]);
		expect(layer.data.faceStore.a).toBeUndefined();
	});

	it('returns nothing for a layer without an image', async () => {
		const layer = createImageLayer({ x: 0, y: 0, width: 10, height: 10 });
		expect(await detectFacesCached(layer, fakeImages({}), { detect: async () => [box(0, 0)] })).toEqual([]);
	});
});

describe('MediaPipeFaceDetector outside a browser', () => {
	it('returns no faces instead of throwing', async () => {
		const detector = new MediaPipeFaceDetector();
		await expect(detector.detect(bitmap(10, 10))).resolves.toEqual([]);
		await expect(detector.warmUp()).resolves.toBe(false);
	});

	it('getFaceDetector returns one shared instance', () => {
		expect(getFaceDetector()).toBe(getFaceDetector());
	});
});
