/**
 * The contract between the browser and the OpenMangaCanvas server. Both sides import these types.
 * Route paths are listed in ROUTES so neither side spells them by hand.
 */
import type { Character, LoraRef, StoryPanelPlan, WorkspaceDoc, WorkspaceType } from '../engine/types';

export const ROUTES = {
	login: '/auth/login',
	verify: '/auth/verify',
	logout: '/auth/logout',
	session: '/api/session',
	workspaces: '/api/workspace',
	workspace: (id: string) => `/api/workspace/${id}`,
	workspaceDuplicate: (id: string) => `/api/workspace/${id}/duplicate`,
	image: '/api/image',
	imageDownload: '/api/image/download',
	images: '/api/images',
	models: '/api/models',
	txt2img: '/api/diffusion/txt2img',
	img2img: '/api/diffusion/img2img',
	inpaint: '/api/diffusion/inpaint',
	erase: '/api/diffusion/erase',
	recover: '/api/diffusion/recover',
	upscale: '/api/upscale',
	edit: '/api/edit',
	background: '/api/background',
	story: '/api/story_gen',
	credits: '/api/credits',
	creditHistory: '/api/credit_history',
	characters: '/api/characters',
	character: (id: string) => `/api/characters/${id}`,
	comicPresets: '/api/comic-presets',
	comicPreset: (id: string) => `/api/comic-presets/${id}`,
	prompts: '/api/prompts',
	prompt: (id: string) => `/api/prompts/${id}`,
	checkout: '/api/billing/checkout',
	providers: '/api/providers',
	providerCheck: '/api/providers/check'
} as const;

/** Header carrying the real charge of a generation request. */
export const COST_HEADER = 'x-omc-cost';
/** Header carrying the ledger id of a generation request. */
export const DEBIT_HEADER = 'x-omc-debit';

export interface ApiError {
	error: string;
	/** Machine-readable reason: 'unauthorized', 'conflict', 'insufficient_credits', 'blocked', 'not_found', 'invalid', 'not_configured' ... */
	code: string;
}

/* ---------- session ---------- */

export interface SessionUser {
	id: string;
	email: string;
	name: string;
	plan: 'free' | 'creator' | 'pro';
}

export interface LoginRequest {
	email: string;
}
export interface LoginResponse {
	ok: true;
	/** Only present in local development, where no email is sent. */
	devCode?: string;
}
export interface VerifyRequest {
	email: string;
	code: string;
}
export interface VerifyResponse {
	ok: true;
	user: SessionUser;
}

/* ---------- workspaces ---------- */

export interface WorkspaceSummary {
	id: string;
	name: string;
	type: WorkspaceType;
	updatedAt: string;
	createdAt: string;
	thumbnailUrl: string | null;
	pageCount: number;
}

export interface WorkspaceRecord extends WorkspaceSummary {
	document: WorkspaceDoc;
}

export interface CreateWorkspaceRequest {
	name?: string;
	type: WorkspaceType;
	document?: WorkspaceDoc;
}
export interface CreateWorkspaceResponse {
	id: string;
	updatedAt: string;
}

export interface SaveWorkspaceRequest {
	document: WorkspaceDoc;
	/** The updatedAt this client last saw. The server refuses the save when its copy is newer. */
	updatedAt: string;
	name?: string;
	/** Overwrite even when the stored copy is newer. */
	force?: boolean;
	/** Small JPEG or WebP data URL of the first page. */
	thumbnail?: string;
	/** Identifies the browser tab that saves, so a tab can recognise its own earlier save. */
	clientId?: string;
}
export interface SaveWorkspaceResponse {
	updatedAt: string;
}
/** Body of the 409 reply to a save. */
export interface SaveConflict extends ApiError {
	code: 'conflict';
	updatedAt: string;
	/** The `clientId` of the save that wrote the stored copy, when it sent one. */
	savedBy?: string;
}

export interface RenameWorkspaceRequest {
	name: string;
}

/* ---------- images ---------- */

export interface UploadImageResponse {
	id: string;
	width: number;
	height: number;
}
/** GET /api/image?ids=a,b,c (at most 40 ids). */
export interface SignedUrlsResponse {
	urls: Record<string, string>;
}
export const SIGNED_URL_BATCH = 40;

export interface GalleryImage {
	id: string;
	width: number;
	height: number;
	createdAt: string;
	prompt: string | null;
	model: string | null;
	url: string;
}
/** GET /api/images?cursor=&limit= */
export interface GalleryResponse {
	images: GalleryImage[];
	nextCursor: string | null;
}

/* ---------- models ---------- */

export type ModelFamily = 'sdxl' | 'flux' | 'gpt' | 'nano-banana';

export interface ModelInfo {
	id: string;
	name: string;
	family: ModelFamily;
	description: string;
	defaultSteps: number;
	defaultGuidance: number;
	/** Credits per image, for display. The server decides the real charge. */
	cost: number;
	supportsNegativePrompt: boolean;
	supportsLoras: boolean;
	/** How many reference images one request may carry. */
	referenceLimit: number;
	/** Can follow a written instruction to change an existing image. */
	canEdit: boolean;
	/** Slow models get a longer recovery window. */
	slow: boolean;
}

export interface LoraInfo {
	id: string;
	name: string;
	triggerWords: string[];
	family: ModelFamily;
}

export interface ModelsResponse {
	models: ModelInfo[];
	loras: LoraInfo[];
	defaultModel: string;
	defaultEditModel: string;
}

/* ---------- generation ---------- */

/** A stored image by id, or inline pixels. */
export type ImageInput = { id: string } | { dataUrl: string };

export interface GenerationRequestBase {
	model: string;
	prompt: string;
	negativePrompt?: string;
	width: number;
	height: number;
	steps?: number;
	guidance?: number;
	seed?: number;
	/** 1 to 4. */
	count?: number;
	loras?: LoraRef[];
	referenceImageIds?: string[];
	qualityTags?: boolean;
	workspaceId?: string;
}

export interface Txt2ImgRequest extends GenerationRequestBase {
	/** Pose skeleton or sketch to follow. */
	controlImage?: ImageInput;
	controlType?: 'pose' | 'sketch';
}
export interface Img2ImgRequest extends GenerationRequestBase {
	image: ImageInput;
	/** 0 to 1: how far the result may move from the source. */
	strength: number;
}
export interface InpaintRequest extends GenerationRequestBase {
	image: ImageInput;
	/** White = repaint. Same pixel size as the image. */
	mask: ImageInput;
	strength?: number;
}
export interface EraseRequest {
	image: ImageInput;
	mask: ImageInput;
	workspaceId?: string;
}
export interface UpscaleRequest {
	image: ImageInput;
	/** 2 or 4. */
	scale?: number;
	workspaceId?: string;
}
export interface EditRequest {
	image: ImageInput;
	instruction: string;
	model: string;
	referenceImageIds?: string[];
	count?: number;
	workspaceId?: string;
}
export interface BackgroundRequest {
	image: ImageInput;
	mode: 'remove' | 'replace';
	prompt?: string;
	workspaceId?: string;
}

export interface GeneratedImage {
	id: string;
	width: number;
	height: number;
	seed: number;
}

export type JobStatus = 'IN_QUEUE' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'QUEUE_TIMEOUT';

/**
 * One line of the newline-delimited JSON reply to a generation request.
 * Any line may carry debitId; the first line always does.
 */
export interface StreamMessage {
	debitId?: string;
	cost?: number;
	status?: JobStatus;
	queue_position?: number;
	/** Data URL of a low-resolution preview frame. */
	preview?: string;
	/** Free text; may contain a percentage such as "42%". */
	logs?: string;
	output?: { images: GeneratedImage[] };
	error?: string;
	code?: string;
	refunded?: boolean;
}

/** GET /api/diffusion/recover?debit=... */
export interface RecoverResponse {
	status: JobStatus | 'UNKNOWN';
	images?: GeneratedImage[];
	error?: string;
	refunded?: boolean;
}

/* ---------- story ---------- */

export interface StoryRequest {
	story: string;
	panelCount: number;
	model: string;
	basePrompt?: string;
	tags?: string;
	loras?: LoraRef[];
	characters?: Character[];
	referenceImageIds?: string[];
	/** Short descriptions of the panels the user wrote, by reading order. */
	panelDescriptions?: string[];
	writeDialogue: boolean;
	embedDialogue: boolean;
	wholePage: boolean;
	language?: string;
	readingOrder?: 'LEFT_TO_RIGHT' | 'RIGHT_TO_LEFT';
}
export interface StoryResponse {
	panels: StoryPanelPlan[];
	/** Credits charged for planning. */
	cost: number;
}
export const STORY_TIMEOUT_MS = 180_000;

/* ---------- credits ---------- */

export interface CreditsResponse {
	balance: number;
	plan: SessionUser['plan'];
}
export interface CreditEntry {
	id: string;
	at: string;
	/** Negative for a charge, positive for a top-up or refund. */
	amount: number;
	kind: 'grant' | 'debit' | 'refund' | 'purchase';
	description: string;
	status: 'pending' | 'settled' | 'refunded';
}
export interface CreditHistoryResponse {
	entries: CreditEntry[];
}

/* ---------- library ---------- */

export interface ComicPreset {
	id: string;
	name: string;
	basePrompt: string;
	tags: string;
	negativePrompt: string;
	model: string;
	loras: LoraRef[];
	builtIn: boolean;
}
export interface SavedPrompt {
	id: string;
	name: string;
	prompt: string;
	negativePrompt: string;
	createdAt: string;
}
export interface CharactersResponse {
	characters: Character[];
}
export interface ComicPresetsResponse {
	presets: ComicPreset[];
}
export interface SavedPromptsResponse {
	prompts: SavedPrompt[];
}

/* ---------- billing ---------- */

export interface CheckoutRequest {
	kind: 'plan' | 'pack';
	id: string;
}
export interface CheckoutResponse {
	url: string;
}

export interface PlanInfo {
	id: SessionUser['plan'];
	name: string;
	priceUsd: number;
	monthlyCredits: number;
	features: string[];
}
export interface CreditPack {
	id: string;
	credits: number;
	priceUsd: number;
}
