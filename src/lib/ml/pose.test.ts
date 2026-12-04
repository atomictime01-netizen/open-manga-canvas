import { describe, expect, it } from 'vitest';
import { POSE_BONES, POSE_JOINTS } from '../engine/constants';
import type { Bitmap } from '../engine/host';
import { OPENPOSE_FROM_MEDIAPIPE, type PoseLandmark, estimatePose, landmarksToOpenPose } from './pose';

/** 33 landmarks, each at a recognisable spot: x = index / 100, y = index / 50. */
function landmarks(visibility: number | ((index: number) => number) = 1): PoseLandmark[] {
	return Array.from({ length: 33 }, (_, i) => ({
		x: i / 100,
		y: i / 50,
		visibility: typeof visibility === 'function' ? visibility(i) : visibility
	}));
}

const joint = (name: (typeof POSE_JOINTS)[number]): number => POSE_JOINTS.indexOf(name);
const px = (mpIndex: number, width: number, height: number): [number, number] => [(mpIndex / 100) * width, (mpIndex / 50) * height];
const close = (a: [number, number], b: [number, number]) => {
	expect(a[0]).toBeCloseTo(b[0], 6);
	expect(a[1]).toBeCloseTo(b[1], 6);
};

describe('landmarksToOpenPose', () => {
	const W = 1000;
	const H = 500;

	it('maps every joint to the right MediaPipe landmark, in pixels', () => {
		const body = landmarksToOpenPose(landmarks(), W, H)!;
		expect(body.candidate).toHaveLength(18);
		expect(body.subset).toEqual([[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]]);

		const expected: Record<string, number> = {
			nose: 0,
			rShoulder: 12,
			rElbow: 14,
			rWrist: 16,
			lShoulder: 11,
			lElbow: 13,
			lWrist: 15,
			rHip: 24,
			rKnee: 26,
			rAnkle: 28,
			lHip: 23,
			lKnee: 25,
			lAnkle: 27,
			rEye: 5,
			lEye: 2,
			rEar: 8,
			lEar: 7
		};
		for (const [name, mp] of Object.entries(expected)) {
			close(body.candidate[joint(name as (typeof POSE_JOINTS)[number])], px(mp, W, H));
		}
	});

	it('puts the neck halfway between the shoulders', () => {
		const body = landmarksToOpenPose(landmarks(), W, H)!;
		const l = px(11, W, H);
		const r = px(12, W, H);
		close(body.candidate[joint('neck')], [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2]);
	});

	it('uses the one visible shoulder as the neck', () => {
		const body = landmarksToOpenPose(
			landmarks((i) => (i === 12 ? 0.1 : 1)),
			W,
			H
		)!;
		close(body.candidate[joint('neck')], px(11, W, H));
		expect(body.candidate[joint('rShoulder')]).toEqual([-1, -1]);
		expect(body.subset[0][joint('rShoulder')]).toBe(-1);
		expect(body.subset[0][joint('neck')]).toBe(joint('neck'));
	});

	it('drops the neck when neither shoulder is visible', () => {
		const body = landmarksToOpenPose(
			landmarks((i) => (i === 11 || i === 12 ? 0 : 1)),
			W,
			H
		)!;
		expect(body.candidate[joint('neck')]).toEqual([-1, -1]);
		expect(body.subset[0][joint('neck')]).toBe(-1);
	});

	it('counts a joint only when visibility is above 0.35', () => {
		const body = landmarksToOpenPose(
			landmarks((i) => (i === 16 ? 0.35 : i === 15 ? 0.36 : 1)),
			W,
			H
		)!;
		expect(body.candidate[joint('rWrist')]).toEqual([-1, -1]);
		expect(body.subset[0][joint('rWrist')]).toBe(-1);
		close(body.candidate[joint('lWrist')], px(15, W, H));
		expect(body.subset[0][joint('lWrist')]).toBe(joint('lWrist'));
	});

	it('treats a missing visibility as not visible', () => {
		const lm = landmarks();
		delete lm[0].visibility;
		const body = landmarksToOpenPose(lm, W, H)!;
		expect(body.candidate[joint('nose')]).toEqual([-1, -1]);
	});

	it('returns null when nobody is there', () => {
		expect(landmarksToOpenPose(landmarks(0.2), W, H)).toBeNull();
		expect(landmarksToOpenPose([], W, H)).toBeNull();
		expect(landmarksToOpenPose(null, W, H)).toBeNull();
		expect(landmarksToOpenPose(undefined, W, H)).toBeNull();
	});

	it('honours a custom threshold', () => {
		expect(landmarksToOpenPose(landmarks(0.2), W, H, 0.1)).not.toBeNull();
	});

	it('keeps subset indices valid for every bone the renderer draws', () => {
		const body = landmarksToOpenPose(
			landmarks((i) => (i % 2 ? 1 : 0)),
			W,
			H
		)!;
		for (const [a, b] of POSE_BONES) {
			for (const j of [a, b]) {
				const idx = body.subset[0][j];
				if (idx === -1) expect(body.candidate[j]).toEqual([-1, -1]);
				else expect(body.candidate[idx][0]).toBeGreaterThanOrEqual(0);
			}
		}
	});

	it('has one source per OpenPose joint, and only the neck is computed', () => {
		expect(OPENPOSE_FROM_MEDIAPIPE).toHaveLength(POSE_JOINTS.length);
		expect(OPENPOSE_FROM_MEDIAPIPE.map((v, i) => (v === null ? i : -1)).filter((i) => i >= 0)).toEqual([joint('neck')]);
	});
});

describe('estimatePose outside a browser', () => {
	it('returns null instead of throwing', async () => {
		await expect(estimatePose({ width: 10, height: 10 } as unknown as Bitmap)).resolves.toBeNull();
	});
});
