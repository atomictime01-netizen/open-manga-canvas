/** Client-side models: face detection and pose estimation (MediaPipe Tasks, loaded on first use). */
export {
	DEFAULT_FACE_MODEL_URL,
	DEFAULT_POSE_MODEL_URL,
	DEFAULT_WASM_BASE,
	configureMl,
	mlConfig,
	type MlConfig
} from './runtime';

export {
	FACE_MIN_CONFIDENCE,
	FACE_NMS_IOU,
	MediaPipeFaceDetector,
	detectFacesCached,
	detectionsToFaceBoxes,
	getFaceDetector,
	sortFacesReadingOrder,
	suppressOverlaps,
	type MediaPipeFaceDetectorOptions
} from './face';

export { OPENPOSE_FROM_MEDIAPIPE, POSE_MIN_VISIBILITY, estimatePose, landmarksToOpenPose, type PoseLandmark } from './pose';
