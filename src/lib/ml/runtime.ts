/**
 * Shared loader for the MediaPipe Tasks vision runtime.
 *
 * The wasm runtime is served by this app from /mediapipe/wasm (copied from
 * node_modules/@mediapipe/tasks-vision/wasm into static/). Model files are NOT bundled: the user's
 * browser fetches them from Google's public model storage the first time a detector is used.
 * Point the URLs somewhere else with configureMl() to self-host them.
 */

export const DEFAULT_WASM_BASE = '/mediapipe/wasm';
export const DEFAULT_FACE_MODEL_URL =
	'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
export const DEFAULT_POSE_MODEL_URL =
	'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

export interface MlConfig {
	/** Folder holding vision_wasm_internal.js / .wasm. */
	wasmBase: string;
	faceModelUrl: string;
	poseModelUrl: string;
}

/** Current settings. Change them with configureMl() before the first detection. */
export const mlConfig: MlConfig = {
	wasmBase: DEFAULT_WASM_BASE,
	faceModelUrl: DEFAULT_FACE_MODEL_URL,
	poseModelUrl: DEFAULT_POSE_MODEL_URL
};

export function configureMl(patch: Partial<MlConfig>): void {
	Object.assign(mlConfig, patch);
}

export type VisionModule = typeof import('@mediapipe/tasks-vision');
export type VisionFileset = Awaited<ReturnType<VisionModule['FilesetResolver']['forVisionTasks']>>;

export interface VisionRuntime {
	vision: VisionModule;
	fileset: VisionFileset;
}

const runtimes = new Map<string, Promise<VisionRuntime>>();

/** Imports the MediaPipe bundle and resolves its wasm files. Browser only; a failed load can be retried. */
export function loadVision(wasmBase: string = mlConfig.wasmBase): Promise<VisionRuntime> {
	if (typeof window === 'undefined') return Promise.reject(new Error('MediaPipe runs in the browser only'));
	const base = wasmBase.replace(/\/+$/, '');
	let runtime = runtimes.get(base);
	if (!runtime) {
		runtime = (async () => {
			const vision = await import('@mediapipe/tasks-vision');
			const fileset = await vision.FilesetResolver.forVisionTasks(base);
			return { vision, fileset };
		})();
		runtimes.set(base, runtime);
		runtime.catch(() => {
			if (runtimes.get(base) === runtime) runtimes.delete(base);
		});
	}
	return runtime;
}
