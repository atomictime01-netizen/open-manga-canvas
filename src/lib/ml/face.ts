/**
 * Face detection, used for face-aware framing in panels and for aiming speech-bubble tails.
 *
 * NOTE: the model used here (MediaPipe BlazeFace, short range) is a general photographic face
 * detector. It is weak on drawn and anime faces: stylised faces, profiles and small faces in a
 * wide shot are often missed. Everything that consumes faces therefore has to work with an empty
 * list. The detector is pluggable: anything implementing FaceDetector (host.ts) can be passed to
 * the editor instead, for example a model trained on illustrations or a server route.
 */
import type { Bitmap, FaceDetector, ImageSource } from '../engine/host';
import { bitmapSize } from '../engine/image/pixels';
import type { Layer } from '../engine/layers';
import type { FaceBox, ImageLayerData, ReadingOrder } from '../engine/types';
import { loadVision, mlConfig } from './runtime';

export const FACE_MIN_CONFIDENCE = 0.25;
export const FACE_NMS_IOU = 0.7;
/** After a failed model load, wait this long before trying again. */
const RETRY_AFTER_MS = 30_000;

export interface MediaPipeFaceDetectorOptions {
	/** Defaults to mlConfig.faceModelUrl (Google's hosted BlazeFace short-range model). */
	modelUrl?: string;
	/** Defaults to mlConfig.wasmBase ('/mediapipe/wasm'). */
	wasmBase?: string;
	minDetectionConfidence?: number;
	/** Overlap (IoU) above which two boxes count as the same face. */
	minSuppressionThreshold?: number;
	delegate?: 'CPU' | 'GPU';
}

/** The parts of a MediaPipe detection this module reads. */
export interface RawDetection {
	boundingBox?: { originX: number; originY: number; width: number; height: number };
	categories?: { score?: number }[];
}

function iou(a: FaceBox['bbox'], b: FaceBox['bbox']): number {
	const x0 = Math.max(a[0], b[0]);
	const y0 = Math.max(a[1], b[1]);
	const x1 = Math.min(a[0] + a[2], b[0] + b[2]);
	const y1 = Math.min(a[1] + a[3], b[1] + b[3]);
	const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
	const union = a[2] * a[3] + b[2] * b[3] - inter;
	return union > 0 ? inter / union : 0;
}

/** Greedy non-maximum suppression: best score first, drop any box overlapping a kept one by `maxIou` or more. */
export function suppressOverlaps(faces: FaceBox[], maxIou: number = FACE_NMS_IOU): FaceBox[] {
	const sorted = [...faces].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
	const kept: FaceBox[] = [];
	for (const face of sorted) {
		if (kept.every((k) => iou(k.bbox, face.bbox) < maxIou)) kept.push(face);
	}
	return kept;
}

/**
 * Converts raw detections to face boxes in image pixels: clamps them to the image, drops empty
 * ones and those under the confidence threshold, and removes duplicates.
 */
export function detectionsToFaceBoxes(
	detections: RawDetection[],
	width: number,
	height: number,
	minConfidence: number = FACE_MIN_CONFIDENCE,
	maxIou: number = FACE_NMS_IOU
): FaceBox[] {
	const faces: FaceBox[] = [];
	for (const det of detections ?? []) {
		const box = det?.boundingBox;
		if (!box) continue;
		const score = det.categories?.[0]?.score;
		if (typeof score === 'number' && score < minConfidence) continue;
		const x0 = Math.max(0, Math.min(width, box.originX));
		const y0 = Math.max(0, Math.min(height, box.originY));
		const x1 = Math.max(0, Math.min(width, box.originX + box.width));
		const y1 = Math.max(0, Math.min(height, box.originY + box.height));
		if (!(x1 - x0 >= 1) || !(y1 - y0 >= 1)) continue;
		const face: FaceBox = { bbox: [x0, y0, x1 - x0, y1 - y0] };
		if (typeof score === 'number') face.score = score;
		faces.push(face);
	}
	return suppressOverlaps(faces, maxIou);
}

type FaceTask = import('@mediapipe/tasks-vision').FaceDetector;

export class MediaPipeFaceDetector implements FaceDetector {
	/** null until the first load attempt; false when the wasm runtime or the model could not be loaded. */
	available: boolean | null = null;

	private readonly opts: MediaPipeFaceDetectorOptions;
	private task: Promise<FaceTask | null> | null = null;
	private failedAt = 0;
	private logged = false;

	constructor(opts: MediaPipeFaceDetectorOptions = {}) {
		this.opts = opts;
	}

	/** Starts loading the runtime and model without running a detection. Resolves to whether it is usable. */
	async warmUp(): Promise<boolean> {
		return (await this.load()) !== null;
	}

	/** Faces in the bitmap, in the bitmap's pixels. Never throws: any failure gives an empty list. */
	async detect(bitmap: Bitmap): Promise<FaceBox[]> {
		try {
			const task = await this.load();
			if (!task) return [];
			const { width, height } = bitmapSize(bitmap);
			if (!(width > 0) || !(height > 0)) return [];
			const result = task.detect(bitmap as TexImageSource);
			return detectionsToFaceBoxes(
				result.detections,
				width,
				height,
				this.opts.minDetectionConfidence ?? FACE_MIN_CONFIDENCE,
				this.opts.minSuppressionThreshold ?? FACE_NMS_IOU
			);
		} catch (err) {
			this.logOnce('Face detection failed', err);
			return [];
		}
	}

	/** Frees the model. The next detect() loads it again. */
	dispose(): void {
		const task = this.task;
		this.task = null;
		void task?.then((t) => t?.close()).catch(() => {});
	}

	private load(): Promise<FaceTask | null> {
		if (this.task) return this.task;
		if (typeof window === 'undefined') return Promise.resolve(null);
		if (this.failedAt && Date.now() - this.failedAt < RETRY_AFTER_MS) return Promise.resolve(null);

		const task: Promise<FaceTask | null> = Promise.resolve()
			.then(async () => {
				const { vision, fileset } = await loadVision(this.opts.wasmBase ?? mlConfig.wasmBase);
				const detector = await vision.FaceDetector.createFromOptions(fileset, {
					baseOptions: {
						modelAssetPath: this.opts.modelUrl ?? mlConfig.faceModelUrl,
						delegate: this.opts.delegate ?? 'CPU'
					},
					runningMode: 'IMAGE',
					minDetectionConfidence: this.opts.minDetectionConfidence ?? FACE_MIN_CONFIDENCE,
					minSuppressionThreshold: this.opts.minSuppressionThreshold ?? FACE_NMS_IOU
				});
				this.available = true;
				this.failedAt = 0;
				return detector;
			})
			.catch((err) => {
				this.available = false;
				this.failedAt = Date.now();
				if (this.task === task) this.task = null;
				this.logOnce('Face detection is unavailable (the MediaPipe runtime or model could not be loaded)', err);
				return null;
			});
		this.task = task;
		return task;
	}

	private logOnce(message: string, err: unknown): void {
		if (this.logged) return;
		this.logged = true;
		console.warn(message, err);
	}
}

let shared: MediaPipeFaceDetector | null = null;

/** The detector shared by the whole app. */
export function getFaceDetector(): FaceDetector {
	if (!shared) shared = new MediaPipeFaceDetector();
	return shared;
}

/** Faces in reading order: by centre x (ascending for left-to-right, descending for right-to-left), ties by y. */
export function sortFacesReadingOrder(faces: FaceBox[], order: ReadingOrder): FaceBox[] {
	const dir = order === 'RIGHT_TO_LEFT' ? -1 : 1;
	return [...faces].sort((a, b) => {
		const ax = a.bbox[0] + a.bbox[2] / 2;
		const bx = b.bbox[0] + b.bbox[2] / 2;
		if (ax !== bx) return (ax - bx) * dir;
		return a.bbox[1] + a.bbox[3] / 2 - (b.bbox[1] + b.bbox[3] / 2);
	});
}

interface DetectionRun {
	/** In the bitmap's pixels. */
	faces: FaceBox[];
	width: number;
	height: number;
	/** False when nothing was learned (image or detector unavailable), so the result must not be stored. */
	conclusive: boolean;
}

/** One detection per image id at a time, shared by every layer showing that image. */
const inflight = new Map<string, Promise<DetectionRun>>();

async function runDetection(id: string, images: ImageSource, detector: FaceDetector): Promise<DetectionRun> {
	const nothing: DetectionRun = { faces: [], width: 0, height: 0, conclusive: false };
	let bitmap: Bitmap;
	try {
		bitmap = await images.load(id);
	} catch {
		return nothing;
	}
	let faces: FaceBox[];
	try {
		faces = await detector.detect(bitmap);
	} catch {
		return nothing;
	}
	if (!faces.length && (detector as { available?: boolean | null }).available === false) return nothing;
	const size = bitmapSize(bitmap);
	return { faces, width: size.width, height: size.height, conclusive: true };
}

/**
 * Faces of the layer's current variation, in the image's original pixels. Reads
 * layer.data.faceStore[imageId] when present; otherwise runs the detector and stores the result
 * there (the store is part of the saved document, so detection runs once per image).
 * Returns an empty list when the image cannot be loaded or the detector is unavailable; neither
 * case is stored, so a later call tries again.
 */
export async function detectFacesCached(layer: Layer<ImageLayerData>, images: ImageSource, detector: FaceDetector): Promise<FaceBox[]> {
	const id = layer.imageId;
	if (!id) return [];
	const cached = layer.data.faceStore?.[id];
	if (Array.isArray(cached)) return cached;

	let run = inflight.get(id);
	if (!run) {
		run = runDetection(id, images, detector).finally(() => {
			inflight.delete(id);
		});
		inflight.set(id, run);
	}
	const result = await run;
	if (!result.conclusive) return [];

	// The detector works in bitmap pixels; the document stores original pixels.
	const kx = layer.originalSize.width > 0 && result.width > 0 ? layer.originalSize.width / result.width : 1;
	const ky = layer.originalSize.height > 0 && result.height > 0 ? layer.originalSize.height / result.height : 1;
	const faces: FaceBox[] = result.faces.map((f) => ({
		...f,
		bbox: [f.bbox[0] * kx, f.bbox[1] * ky, f.bbox[2] * kx, f.bbox[3] * ky]
	}));
	if (!layer.data.faceStore) layer.data.faceStore = {};
	layer.data.faceStore[id] = faces;
	return faces;
}

