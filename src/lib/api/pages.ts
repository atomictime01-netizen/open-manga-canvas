/**
 * What the server `load` functions return, for the page components, plus the few reply and
 * request shapes the server defines that are not in ./contract.
 *
 * In a page: `let { data }: { data: DashboardPageData } = $props();` (or use the generated
 * `PageData` from './$types', which is the same shape merged with the parent layouts).
 */
import type { Character } from '../engine/types';
import type {
	ComicPreset,
	CreditEntry,
	CreditPack,
	CreditsResponse,
	GalleryResponse,
	ModelsResponse,
	PlanInfo,
	SavedPrompt,
	SessionUser,
	WorkspaceRecord,
	WorkspaceSummary
} from './contract';

/* ---------- page data ---------- */

/** src/routes/+layout.server.ts — available on every page. */
export interface RootLayoutData {
	user: SessionUser | null;
}

/** src/routes/auth/+page.server.ts — signed-in visitors are redirected away before this loads. */
export interface AuthPageData {
	/** Same-site path to open after signing in. Defaults to "/dashboard". */
	next: string;
}

/** src/routes/dashboard/+layout.server.ts — every dashboard page also receives this. */
export interface DashboardLayoutData {
	user: SessionUser;
	credits: CreditsResponse;
}

/** src/routes/dashboard/+page.server.ts — most recently edited first. */
export interface DashboardPageData {
	workspaces: WorkspaceSummary[];
}

/** src/routes/dashboard/gallery/+page.server.ts — the first page; fetch more from ROUTES.images with `nextCursor`. */
export type GalleryPageData = GalleryResponse;

/** src/routes/dashboard/characters/+page.server.ts */
export interface CharactersPageData {
	characters: Character[];
}

/** src/routes/dashboard/presets/+page.server.ts — built-in presets first. */
export interface PresetsPageData {
	presets: ComicPreset[];
}

/** src/routes/dashboard/billing/+page.server.ts */
export interface BillingPageData {
	plans: PlanInfo[];
	packs: CreditPack[];
	/** Newest first. */
	history: CreditEntry[];
	credits: CreditsResponse;
	/** False until a payment key is set; checkout answers 501 `not_configured` either way for now. */
	billingConfigured: boolean;
}

/** src/routes/editor/[[workspaceId]]/+page.server.ts — without an id the route creates a workspace and redirects. */
export interface EditorPageData {
	workspace: WorkspaceRecord;
	user: SessionUser;
	credits: CreditsResponse;
	models: ModelsResponse;
	/** Built-in presets first, then the user's own. */
	presets: ComicPreset[];
	/** The user's library characters (the document keeps its own copy in `document.characters`). */
	characters: Character[];
}

/** src/routes/pricing/+page.server.ts — public. */
export interface PricingPageData {
	plans: PlanInfo[];
	packs: CreditPack[];
}

/* ---------- replies not covered by the contract ---------- */

/** GET /api/session. Answers 200 with `user: null` when nobody is signed in. */
export interface SessionResponse {
	user: SessionUser | null;
}

/** POST /auth/logout, and every DELETE route. */
export interface OkResponse {
	ok: true;
}

/* ---------- request bodies of the library routes ---------- */
/* POST creates and answers 201 with the new object itself (a Character, ComicPreset or
   SavedPrompt). PUT and PATCH on /{id} accept any subset of the fields and answer with the
   updated object. GET /{id} answers with the object. DELETE answers `OkResponse`. */

export interface CharacterInput {
	name: string;
	description?: string;
	/** Ids of the user's own stored images. Unknown ids are dropped. */
	imageIds?: string[];
}

export type ComicPresetInput = Pick<ComicPreset, 'name' | 'model'> & Partial<Pick<ComicPreset, 'basePrompt' | 'tags' | 'negativePrompt' | 'loras'>>;

export type SavedPromptInput = Pick<SavedPrompt, 'name' | 'prompt'> & Partial<Pick<SavedPrompt, 'negativePrompt'>>;

/** POST /api/image also accepts JSON instead of a multipart `file` field. */
export interface UploadImageJsonRequest {
	dataUrl: string;
}
