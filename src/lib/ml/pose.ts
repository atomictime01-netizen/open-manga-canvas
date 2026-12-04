/**
 * Pose estimation: MediaPipe PoseLandmarker (lite) mapped to the 18-point OpenPose body the
 * pose layer uses (spec section 6, analysis/04 section 9).
 */
import type { Bitmap } from '../engine/host';
import { bitmapSize } from '../engine/image/pixels';
import type { PoseBody } from '../engine/types';
import { loadVision, mlConfig } from './runtime';

/** A landmark counts only when the model is at least this sure it is visible. */
export const POSE_MIN_VISIBILITY = 0.35;
const POSE_CONFIDENCE = 0.4;
const RETRY_AFTER_MS = 30_000;

/** The parts of a MediaPipe landmark this module reads. x and y are fractions of the image size. */
export interface PoseLandmark {
	x: number;
	y: number;
	visibility?: number;
}

/** Indices into MediaPipe's 33 pose landmarks. */
const MP = {
	nose: 0,
	leftEye: 2,
	rightEye: 5,
	leftEar: 7,
	rightEar: 8,
	leftShoulder: 11,
	rightShoulder: 12,
	leftElbow: 13,
	rightElbow: 14,
	leftWrist: 15,
	rightWrist: 16,
	leftHip: 23,
	rightHip: 24,
	leftKnee: 25,
	rightKnee: 26,
	leftAnkle: 27,
	rightAnkle: 28
} as const;

/**
 * For each OpenPose joint (order of POSE_JOINTS in constants.ts), the MediaPipe landmark it comes
 * from. Index 1, the neck, has no landmark: it is computed from the shoulders.
 */
export const OPENPOSE_FROM_MEDIAPIPE: readonly (number | null)[] = [
	MP.nose,
	null, // neck
	MP.rightShoulder,
	MP.rightElbow,
	MP.rightWrist,
	MP.leftShoulder,
	MP.leftElbow,
	MP.leftWrist,
	MP.rightHip,
	MP.rightKnee,
	MP.rightAnkle,
	MP.leftHip,
	MP.leftKnee,
	MP.leftAnkle,
	MP.rightEye,
	MP.leftEye,
	MP.rightEar,
	MP.leftEar
];

const MISSING: [number, number] = [-1, -1];

/**
 * Maps MediaPipe's 33 landmarks to the 18-point OpenPose body, in pixels of a `width` x `height`
 * image. A joint is used only when its visibility is above `minVisibility`; a missing joint is
 * [-1, -1] in `candidate` and -1 in `subset`. The neck is the midpoint of the shoulders (or the one
 * usable shoulder). Returns null when no joint is usable.
 */
export function landmarksToOpenPose(
	landmarks: readonly PoseLandmark[] | null | undefined,
	width: number,
	height: number,
	minVisibility: number = POSE_MIN_VISIBILITY
): PoseBody | null {
	if (!landmarks || !landmarks.length) return null;

	const usable = (index: number): PoseLandmark | null => {
		const lm = landmarks[index];
		if (!lm || !Number.isFinite(lm.x) || !Number.isFinite(lm.y)) return null;
		return (lm.visibility ?? 0) > minVisibility ? lm : null;
	};
	const toPixels = (lm: { x: number; y: number }): [number, number] => [lm.x * width, lm.y * height];

	const candidate: [number, number][] = [];
	const subset: number[] = [];
	let found = 0;

	for (let joint = 0; joint < OPENPOSE_FROM_MEDIAPIPE.length; joint++) {
		const source = OPENPOSE_FROM_MEDIAPIPE[joint];
		let point: [number, number] | null = null;
		if (source === null) {
			const r = usable(MP.rightShoulder);
			const l = usable(MP.leftShoulder);
			if (r && l) point = toPixels({ x: (r.x + l.x) / 2, y: (r.y + l.y) / 2 });
			else if (r || l) point = toPixels((r ?? l) as PoseLandmark);
		} else {
			const lm = usable(source);
			if (lm) point = toPixels(lm);
		}
		if (point) {
			candidate.push(point);
			subset.push(joint);
			found++;
		} else {
			candidate.push([MISSING[0], MISSING[1]]);
			subset.push(-1);
		}
	}

	return found ? { candidate, subset: [subset] } : null;
}

type PoseTask = import('@mediapipe/tasks-vision').PoseLandmarker;

let landmarker: Promise<PoseTask | null> | null = null;
let failedAt = 0;
let logged = false;

function logOnce(message: string, err: unknown): void {
	if (logged) return;
	logged = true;
	console.warn(message, err);
}

function loadLandmarker(): Promise<PoseTask | null> {
	if (landmarker) return landmarker;
	if (typeof window === 'undefined') return Promise.resolve(null);
	if (failedAt && Date.now() - failedAt < RETRY_AFTER_MS) return Promise.resolve(null);

	const task: Promise<PoseTask | null> = Promise.resolve()
		.then(async () => {
			const { vision, fileset } = await loadVision();
			const created = await vision.PoseLandmarker.createFromOptions(fileset, {
				baseOptions: { modelAssetPath: mlConfig.poseModelUrl, delegate: 'CPU' },
				runningMode: 'IMAGE',
				numPoses: 1,
				minPoseDetectionConfidence: POSE_CONFIDENCE,
				minPosePresenceConfidence: POSE_CONFIDENCE,
				minTrackingConfidence: POSE_CONFIDENCE
			});
			failedAt = 0;
			return created;
		})
		.catch((err) => {
			failedAt = Date.now();
			if (landmarker === task) landmarker = null;
			logOnce('Pose estimation is unavailable (the MediaPipe runtime or model could not be loaded)', err);
			return null;
		});
	landmarker = task;
	return task;
}

/**
 * The pose of the most prominent person in the bitmap as an 18-point OpenPose body, in the
 * bitmap's pixels. Null when nobody is found or the model cannot be loaded. Never throws.
 */
export async function estimatePose(bitmap: Bitmap): Promise<PoseBody | null> {
	try {
		const task = await loadLandmarker();
		if (!task) return null;
		const { width, height } = bitmapSize(bitmap);
		if (!(width > 0) || !(height > 0)) return null;
		const result = task.detect(bitmap as TexImageSource);
		const landmarks = result.landmarks?.[0];
		result.close?.();
		return landmarksToOpenPose(landmarks, width, height);
	} catch (err) {
		logOnce('Pose estimation failed', err);
		return null;
	}
}
