/**
 * Saved document types. Everything in this file is plain JSON: it is what goes to the server
 * and comes back. Runtime classes live in ./layers and ./state.
 */

export const SCHEMA_VERSION = 1;

export interface Vec {
	x: number;
	y: number;
}

export interface Size {
	width: number;
	height: number;
}

export interface Transform {
	x: number;
	y: number;
	size: Size;
	/** Radians. */
	rotation: number;
}

export interface ViewTransform {
	x: number;
	y: number;
	zoom: number;
}

export type LayerType = 'GROUP' | 'IMAGE' | 'POSE' | 'PANEL' | 'TEXT' | 'SKETCH';

export interface LayerDoc<D = unknown> {
	id: string;
	type: LayerType;
	name: string;
	transform: Transform;
	originalSize: Size;
	visible: boolean;
	locked: boolean;
	clippedLayers: LayerDoc[];
	children: LayerDoc[];
	data: D;
}

/* ---------- IMAGE ---------- */

export type GenerationOp =
	| 'txt2img'
	| 'img2img'
	| 'inpaint'
	| 'erase'
	| 'upscale'
	| 'edit'
	| 'background'
	| 'face'
	| 'outpaint'
	| 'pose2img'
	| 'sketch2img'
	| 'import';

export interface LoraRef {
	id: string;
	weight: number;
}

export interface GenerationParams {
	op: GenerationOp;
	model: string;
	prompt: string;
	negativePrompt: string;
	width: number;
	height: number;
	steps: number;
	guidance: number;
	seed: number;
	count: number;
	loras: LoraRef[];
	referenceImageIds: string[];
	qualityTags: boolean;
	strength?: number;
}

export interface FaceBox {
	/** [x, y, width, height] in the image's original pixel space. */
	bbox: [number, number, number, number];
	score?: number;
}

export interface FilterParams {
	exposure: number;
	saturation: number;
	contrast: number;
	highlights: number;
	shadows: number;
	whites: number;
	blacks: number;
	vignette: number;
	grain: number;
}

export interface MaskStroke {
	x: number;
	y: number;
	radius: number;
}

export interface MaskParams {
	/** Brush dabs in the image's original pixel space. */
	mask: MaskStroke[];
	/** Optional pre-rendered mask as a data URL. */
	maskImage?: string;
	blurRadius: number;
	feathering: number;
	fullImage: boolean;
}

export interface ImageLayerData {
	params: GenerationParams | null;
	/** Image ids. The document never stores pixels. */
	variations: string[];
	variationsIdx: number;
	variationParams: Record<string, GenerationParams>;
	faceStore: Record<string, FaceBox[]>;
	filterParams: FilterParams;
	maskParams?: MaskParams;
	lastEditPrompt?: string;
	lastEditModel?: string;
}

/* ---------- POSE ---------- */

export interface PoseBody {
	/** 18 OpenPose points, [x, y] in layer-local units. [-1, -1] means "not present". */
	candidate: [number, number][];
	/** One row per person: 18 indices into candidate, -1 for a missing joint. */
	subset: number[][];
}

export interface PoseLayerData {
	body: PoseBody;
	pairedLayerId: string | null;
	forceFullBody: boolean;
}

/* ---------- SKETCH ---------- */

export interface SketchStroke {
	/** Flat list of points in layer-local units. */
	points: Vec[];
	erase?: boolean;
}

export interface SketchBrush {
	color: string;
	radius: number;
	strokes: SketchStroke[];
}

export interface SketchLayerData {
	brushes: SketchBrush[];
	imgLayerId: string | null;
}

/* ---------- PANEL ---------- */

export interface NeighborPanels {
	left: string[];
	right: string[];
	top: string[];
	bottom: string[];
}

export type PanelSide = keyof NeighborPanels;

export interface PanelLayerData {
	/** Top-left, top-right, bottom-right, bottom-left, local to the panel origin. */
	vertices: [Vec, Vec, Vec, Vec];
	border: boolean;
	/** Reading-order index, 1-based. -1 = not part of the story. */
	position: number;
	neighborPanels: NeighborPanels;
	ignoreNeighbors: boolean;
	description: string;
}

/* ---------- TEXT ---------- */

export type TextBackground = 'NONE' | 'RECTANGLE' | 'SPEECH_BUBBLE';
export type TextAlign = 'left' | 'center' | 'right';

export interface TextLayerData {
	text: string;
	backgroundType: TextBackground;
	bubbleStyle: string;
	backgroundColor: string;
	backgroundStrokeColor: string;
	backgroundBorderSize: number;
	backgroundPaddingHorizontal: number;
	backgroundPaddingVertical: number;
	textPaddingHorizontal: number;
	textPaddingVertical: number;
	rectRounding: number;
	hasTail: boolean;
	tailAngle: number;
	tailGap: number;
	tailLength: number;
	tailTargetLayerId?: string;
	tailTargetFaceIdx?: number;
	pinToFace: boolean;
	fontSize: number;
	fontName: string;
	fontBold: boolean;
	fontItalic: boolean;
	fontColor: string;
	fontStroke: boolean;
	fontStrokeColor: string;
	fontStrokeSize: number;
	textAlign: TextAlign;
	vertical: boolean;
	characterSpacing: number;
	lineSpacing: number;
	wobbleAmplitude: number;
	wobbleFrequency: number;
	wobblePhase: number;
}

/* ---------- WORKSPACE ---------- */

export type ReadingOrder = 'LEFT_TO_RIGHT' | 'RIGHT_TO_LEFT';
export type WorkspaceType = 'COMIC' | 'INFINITE';

export interface ComicConfiguration {
	width: number;
	height: number;
	readingOrder: ReadingOrder;
}

export interface Character {
	id: string;
	name: string;
	description: string;
	imageIds: string[];
}

export type DialogueKind = 'speech' | 'thought' | 'sfx';

export interface StoryPanelPlan {
	prompt: string;
	description: string;
	charactersPresent: string[];
	dialogue: string[];
	dialogueLineKinds?: DialogueKind[];
}

export interface GeneratedStory {
	story: string;
	panels: StoryPanelPlan[];
}

export interface GenerationReceipt {
	at: string;
	model: string;
	panelCount: number;
	cost: number;
	debitIds: string[];
}

export interface PageDoc {
	uuid: string;
	viewTransform: ViewTransform;
	rootLayer: LayerDoc;
	generationReceipt?: GenerationReceipt;
	generatedStory?: GeneratedStory;
	thumbnailUrl?: string;
	galleryPublishUrl?: string;
	galleryPublishUpdatedAt?: string;
}

export interface WorkspaceDoc {
	schemaVersion?: number;
	type: WorkspaceType;
	viewTransform: ViewTransform;
	rootLayer: LayerDoc;
	pages: PageDoc[];
	comicConfiguration?: ComicConfiguration;
	lastPage?: number;
	characters?: Character[];
	storyReferenceLimit?: number;
	comicPresetId?: string;
}

/* ---------- Editor tools and settings ---------- */

export type Tool = 'MOVE' | 'SELECT' | 'BRUSH' | 'POSE' | 'PANEL' | 'TEXT' | 'ERASER' | 'MULTIPEN';

export const TOOL_ORDER: Tool[] = [
	'MOVE',
	'SELECT',
	'BRUSH',
	'POSE',
	'PANEL',
	'TEXT',
	'ERASER',
	'MULTIPEN'
];

export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface EditorSettings {
	fps: number;
	brushSize: number;
	brushColor: string;
	brushOpacity: number;
	/** Which of the three panel-tool sizes is active. */
	panelToolSize: Size;
	/** New panels start locked (default on narrow screens). */
	lockNewPanels: boolean;
	/** Default background for text placed with the Text tool. */
	textToolBackground: TextBackground;
	textToolBubbleStyle: string;
	snapping: boolean;
}
