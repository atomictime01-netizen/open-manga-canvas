import type { EditorSettings, FilterParams, Size, TextLayerData } from './types';

export const PAGE_WIDTH = 1700;
export const PAGE_HEIGHT = 2400;
export const PAGE_MARGIN = 110;
export const GUTTER = 30;
export const PANEL_BORDER = 5;
export const VERTEX_GRAB_RADIUS = 30;
export const HIT_TOLERANCE = 8;
export const MIN_LAYER_SIDE = 4;
export const HISTORY_LIMIT = 100;

export const PANEL_TOOL_SIZES: Size[] = [
	{ width: 512, height: 512 },
	{ width: 1024, height: 512 },
	{ width: 512, height: 1024 }
];

export const ZOOM_MIN = 0.01;
export const ZOOM_MAX = 4;
export const ZOOM_STEPS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1, 2, 4];
export const ZOOM_ANIMATION_MS = 300;
export const WHEEL_PAN_FACTOR = 2.5;
export const WHEEL_ZOOM_IN = 1.05;
export const WHEEL_ZOOM_OUT = 0.95;

/** Selection chrome, in screen pixels (divide by zoom when drawing). */
export const CHROME = {
	color: '#2563eb',
	lineWidth: 2,
	cornerRadius: 8,
	edgeBarLength: 48,
	edgeBarThickness: 8,
	rotationHandleOffset: 20,
	rotationHandleRadius: 7,
	tailGrabRadius: 12,
	handleGrabRadius: 14
} as const;

export const DOUBLE_TAP_MS = 350;
export const DOUBLE_TAP_PX = 45;
/** How much wider the grab area of a selection handle is for a finger than for a mouse. */
export const TOUCH_GRAB_SLOP = 1.6;
/** Highest device pixel ratio the canvas renders at on touch devices. */
export const TOUCH_MAX_DPR = 2;

export const TAIL_LENGTH_MAX = 500;
export const TEXT_MAX_CHARS = 4000;

export const GENERATION_SIZES: Size[] = [
	{ width: 640, height: 1536 },
	{ width: 704, height: 1408 },
	{ width: 768, height: 1344 },
	{ width: 832, height: 1216 },
	{ width: 896, height: 1152 },
	{ width: 1024, height: 1024 },
	{ width: 1152, height: 896 },
	{ width: 1216, height: 832 },
	{ width: 1344, height: 768 },
	{ width: 1408, height: 704 },
	{ width: 1536, height: 640 }
];
export const DEFAULT_GENERATION_SIZE: Size = { width: 1024, height: 1024 };

export const MAX_PARALLEL_GENERATIONS = 10;

export const BUBBLE_FONTS = [
	'Comic Neue',
	'Bangers',
	'Patrick Hand',
	'IBM Plex Sans',
	'Noto Sans JP'
] as const;
export const DEFAULT_BUBBLE_FONT = 'Comic Neue';
export const JAPANESE_FONT_STACK = "'Noto Sans JP', 'Hiragino Kaku Gothic ProN', 'Yu Gothic', 'Meiryo', sans-serif";

export const DEFAULT_TEXT_DATA: TextLayerData = {
	text: 'Enter Text',
	backgroundType: 'NONE',
	bubbleStyle: 'b0',
	backgroundColor: '#ffffff',
	backgroundStrokeColor: '#000000',
	backgroundBorderSize: 5,
	backgroundPaddingHorizontal: 0,
	backgroundPaddingVertical: 0,
	textPaddingHorizontal: 0,
	textPaddingVertical: 0,
	rectRounding: 0,
	hasTail: true,
	tailAngle: Math.PI / 4,
	tailGap: 0.2,
	tailLength: 100,
	pinToFace: false,
	fontSize: 50,
	fontName: DEFAULT_BUBBLE_FONT,
	fontBold: false,
	fontItalic: false,
	fontColor: '#000000',
	fontStroke: false,
	fontStrokeColor: '#cccccc',
	fontStrokeSize: 5,
	textAlign: 'center',
	vertical: false,
	characterSpacing: 1,
	lineSpacing: 1,
	wobbleAmplitude: 0,
	wobbleFrequency: 0,
	wobblePhase: 0
};

export const DEFAULT_FILTERS: FilterParams = {
	exposure: 0,
	saturation: 0,
	contrast: 0,
	highlights: 0,
	shadows: 0,
	whites: 0,
	blacks: 0,
	vignette: 0,
	grain: 0
};

export const DEFAULT_SETTINGS: EditorSettings = {
	fps: 60,
	brushSize: 20,
	brushColor: '#111111',
	brushOpacity: 1,
	panelToolSize: PANEL_TOOL_SIZES[0],
	lockNewPanels: false,
	textToolBackground: 'SPEECH_BUBBLE',
	textToolBubbleStyle: 'b0',
	snapping: true
};

/** The 18 OpenPose joints, in order. */
export const POSE_JOINTS = [
	'nose',
	'neck',
	'rShoulder',
	'rElbow',
	'rWrist',
	'lShoulder',
	'lElbow',
	'lWrist',
	'rHip',
	'rKnee',
	'rAnkle',
	'lHip',
	'lKnee',
	'lAnkle',
	'rEye',
	'lEye',
	'rEar',
	'lEar'
] as const;

/** Bone list as index pairs into POSE_JOINTS. */
export const POSE_BONES: [number, number][] = [
	[1, 2],
	[1, 5],
	[2, 3],
	[3, 4],
	[5, 6],
	[6, 7],
	[1, 8],
	[8, 9],
	[9, 10],
	[1, 11],
	[11, 12],
	[12, 13],
	[1, 0],
	[0, 14],
	[14, 16],
	[0, 15],
	[15, 17]
];
