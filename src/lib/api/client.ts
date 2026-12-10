/**
 * Typed fetch for the browser. Every non-streaming route in the contract has a thin wrapper here.
 * Streaming generation requests live in ./generation.
 */
import type { Character, WorkspaceDoc, WorkspaceType } from '../engine/types';
import {
	ROUTES,
	type ApiError,
	type CharactersResponse,
	type CheckoutRequest,
	type CheckoutResponse,
	type ComicPreset,
	type ComicPresetsResponse,
	type CreateWorkspaceRequest,
	type CreateWorkspaceResponse,
	type CreditHistoryResponse,
	type CreditsResponse,
	type GalleryResponse,
	type LoginResponse,
	type ModelsResponse,
	type SavedPrompt,
	type SavedPromptsResponse,
	type SaveWorkspaceRequest,
	type SaveWorkspaceResponse,
	type SessionUser,
	type VerifyResponse,
	type WorkspaceRecord,
	type WorkspaceSummary
} from './contract';
import { keyHeaders } from './byok';
import type { ProviderCheckRequest, ProviderCheckResponse, ProviderStatusResponse, ServiceId } from './providers';

/** A reply that was not 2xx, or a request that never got a reply (status 0). */
export class ApiFailure extends Error {
	status: number;
	code: string;
	/** The parsed error body, when the server sent JSON. */
	body: unknown;

	constructor(status: number, code: string, message: string, body: unknown = null) {
		super(message);
		this.name = 'ApiFailure';
		this.status = status;
		this.code = code;
		this.body = body;
	}

	/** True when no reply arrived at all (offline, DNS, connection reset, timeout). */
	get isNetwork(): boolean {
		return this.status === 0;
	}
}

export interface RequestOptions {
	signal?: AbortSignal;
	/** Let the request outlive the page (tab close). Browsers cap such bodies at about 64 KB. */
	keepalive?: boolean;
	/** Replacement for the global fetch (SvelteKit's load fetch, or a fake in tests). */
	fetch?: typeof fetch;
	/** Abort after this many milliseconds. */
	timeoutMs?: number;
	/** Send the user's own API keys (story planning and key checks only). */
	keys?: boolean;
}

const DEFAULT_MESSAGES: Record<number, string> = {
	400: 'The request was not valid.',
	401: 'Please sign in again.',
	402: 'Not enough credits.',
	403: 'You are not allowed to do that.',
	404: 'Not found.',
	409: 'The saved copy is newer than this one.',
	413: 'That is too large to send.',
	429: 'Too many requests. Try again in a moment.'
};

/** Builds the error for a non-2xx reply from its ApiError body (or a generic one when there is none). */
export async function failureFromResponse(res: Response): Promise<ApiFailure> {
	let body: unknown = null;
	try {
		const text = await res.text();
		body = text ? JSON.parse(text) : null;
	} catch {
		body = null;
	}
	const err = body && typeof body === 'object' ? (body as Partial<ApiError>) : {};
	const message =
		typeof err.error === 'string' && err.error
			? err.error
			: (DEFAULT_MESSAGES[res.status] ?? `The server answered with an error (${res.status}).`);
	const code = typeof err.code === 'string' && err.code ? err.code : `http_${res.status}`;
	return new ApiFailure(res.status, code, message, body);
}

/** Joins a caller's signal with a timeout. Returns the signal to pass to fetch and a cleanup. */
function withTimeout(signal: AbortSignal | undefined, timeoutMs: number | undefined): { signal?: AbortSignal; timedOut: () => boolean; done: () => void } {
	if (!timeoutMs) return { signal, timedOut: () => false, done: () => {} };
	const controller = new AbortController();
	let fired = false;
	const timer = setTimeout(() => {
		fired = true;
		controller.abort();
	}, timeoutMs);
	const forward = () => controller.abort();
	if (signal) {
		if (signal.aborted) controller.abort();
		else signal.addEventListener('abort', forward, { once: true });
	}
	return {
		signal: controller.signal,
		timedOut: () => fired,
		done: () => {
			clearTimeout(timer);
			signal?.removeEventListener('abort', forward);
		}
	};
}

async function request<T>(method: string, url: string, body: unknown, opts: RequestOptions = {}): Promise<T> {
	const doFetch = opts.fetch ?? fetch;
	const t = withTimeout(opts.signal, opts.timeoutMs);
	const init: RequestInit = { method, headers: { accept: 'application/json', ...(opts.keys ? keyHeaders() : {}) }, credentials: 'same-origin' };
	if (body !== undefined) {
		init.body = JSON.stringify(body);
		(init.headers as Record<string, string>)['content-type'] = 'application/json';
	}
	if (t.signal) init.signal = t.signal;
	if (opts.keepalive) init.keepalive = true;

	let res: Response;
	try {
		res = await doFetch(url, init);
	} catch (err) {
		t.done();
		if (t.timedOut()) throw new ApiFailure(0, 'timeout', 'The server took too long to answer.');
		if (opts.signal?.aborted) throw new ApiFailure(0, 'aborted', 'The request was cancelled.');
		throw new ApiFailure(0, 'network', err instanceof Error && err.message ? `Could not reach the server (${err.message}).` : 'Could not reach the server.');
	}
	try {
		if (!res.ok) throw await failureFromResponse(res);
		if (res.status === 204) return undefined as T;
		const text = await res.text();
		if (!text) return undefined as T;
		try {
			return JSON.parse(text) as T;
		} catch {
			throw new ApiFailure(res.status, 'bad_reply', 'The server sent a reply that could not be read.');
		}
	} catch (err) {
		if (err instanceof ApiFailure) throw err;
		if (t.timedOut()) throw new ApiFailure(0, 'timeout', 'The server took too long to answer.');
		throw new ApiFailure(0, 'network', 'The connection dropped while reading the reply.');
	} finally {
		t.done();
	}
}

/** Adds query parameters to a path, skipping empty values. */
export function withQuery(url: string, params: Record<string, string | number | null | undefined>): string {
	const parts: string[] = [];
	for (const [k, v] of Object.entries(params)) {
		if (v === null || v === undefined || v === '') continue;
		parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
	}
	if (!parts.length) return url;
	return `${url}${url.includes('?') ? '&' : '?'}${parts.join('&')}`;
}

type CharacterInput = Pick<Character, 'name' | 'description' | 'imageIds'>;
type PresetInput = Omit<ComicPreset, 'id' | 'builtIn'>;
type PromptInput = Pick<SavedPrompt, 'name' | 'prompt' | 'negativePrompt'>;

/** Some list routes answer with a bare array, others wrap it. Accept both. */
function listOf<T>(reply: unknown, key: string): T[] {
	if (Array.isArray(reply)) return reply as T[];
	const inner = reply && typeof reply === 'object' ? (reply as Record<string, unknown>)[key] : null;
	return Array.isArray(inner) ? (inner as T[]) : [];
}

export const api = {
	get: <T>(url: string, opts?: RequestOptions) => request<T>('GET', url, undefined, opts),
	post: <T>(url: string, body?: unknown, opts?: RequestOptions) => request<T>('POST', url, body, opts),
	put: <T>(url: string, body?: unknown, opts?: RequestOptions) => request<T>('PUT', url, body, opts),
	patch: <T>(url: string, body?: unknown, opts?: RequestOptions) => request<T>('PATCH', url, body, opts),
	del: <T = void>(url: string, opts?: RequestOptions) => request<T>('DELETE', url, undefined, opts),

	/* ----- session ----- */

	/** The signed-in user, or null. */
	async session(opts?: RequestOptions): Promise<SessionUser | null> {
		try {
			const reply = await request<{ user?: SessionUser | null } | SessionUser | null>('GET', ROUTES.session, undefined, opts);
			if (!reply) return null;
			if ('user' in reply) return reply.user ?? null;
			return 'id' in reply ? (reply as SessionUser) : null;
		} catch (err) {
			if (err instanceof ApiFailure && err.status === 401) return null;
			throw err;
		}
	},
	login: (email: string, opts?: RequestOptions) => request<LoginResponse>('POST', ROUTES.login, { email }, opts),
	verify: (email: string, code: string, opts?: RequestOptions) => request<VerifyResponse>('POST', ROUTES.verify, { email, code }, opts),
	logout: (opts?: RequestOptions) => request<void>('POST', ROUTES.logout, {}, opts),

	/* ----- workspaces ----- */

	workspaces: {
		async list(opts?: RequestOptions): Promise<WorkspaceSummary[]> {
			return listOf<WorkspaceSummary>(await request<unknown>('GET', ROUTES.workspaces, undefined, opts), 'workspaces');
		},
		get: (id: string, opts?: RequestOptions) => request<WorkspaceRecord>('GET', ROUTES.workspace(id), undefined, opts),
		create: (body: CreateWorkspaceRequest, opts?: RequestOptions) => request<CreateWorkspaceResponse>('POST', ROUTES.workspaces, body, opts),
		/** Stores the whole document. A 409 (code 'conflict') means the stored copy is newer. */
		save: (id: string, body: SaveWorkspaceRequest, opts?: RequestOptions) => request<SaveWorkspaceResponse>('PUT', ROUTES.workspace(id), body, opts),
		rename: (id: string, name: string, opts?: RequestOptions) => request<WorkspaceSummary>('PATCH', ROUTES.workspace(id), { name }, opts),
		delete: (id: string, opts?: RequestOptions) => request<void>('DELETE', ROUTES.workspace(id), undefined, opts),
		duplicate: (id: string, opts?: RequestOptions) => request<CreateWorkspaceResponse>('POST', ROUTES.workspaceDuplicate(id), {}, opts)
	},

	/* ----- credits and catalogue ----- */

	credits: (opts?: RequestOptions) => request<CreditsResponse>('GET', ROUTES.credits, undefined, opts),
	/** Which image services the server has keys for (never the keys). */
	providerStatus: (opts?: RequestOptions) => request<ProviderStatusResponse>('GET', ROUTES.providers, undefined, opts),
	/** Try the browser's key for one service with a free, read-only call. */
	checkProviderKey: (service: ServiceId, opts?: RequestOptions) =>
		request<ProviderCheckResponse>('POST', ROUTES.providerCheck, { service } satisfies ProviderCheckRequest, { timeoutMs: 20_000, ...opts, keys: true }),
	creditHistory: (opts?: RequestOptions) => request<CreditHistoryResponse>('GET', ROUTES.creditHistory, undefined, opts),
	models: (opts?: RequestOptions) => request<ModelsResponse>('GET', ROUTES.models, undefined, opts),

	/* ----- library ----- */

	characters: {
		async list(opts?: RequestOptions): Promise<Character[]> {
			return listOf<Character>(await request<CharactersResponse>('GET', ROUTES.characters, undefined, opts), 'characters');
		},
		create: (body: CharacterInput, opts?: RequestOptions) => request<Character>('POST', ROUTES.characters, body, opts),
		update: (id: string, body: Partial<CharacterInput>, opts?: RequestOptions) => request<Character>('PATCH', ROUTES.character(id), body, opts),
		delete: (id: string, opts?: RequestOptions) => request<void>('DELETE', ROUTES.character(id), undefined, opts)
	},
	comicPresets: {
		async list(opts?: RequestOptions): Promise<ComicPreset[]> {
			return listOf<ComicPreset>(await request<ComicPresetsResponse>('GET', ROUTES.comicPresets, undefined, opts), 'presets');
		},
		create: (body: PresetInput, opts?: RequestOptions) => request<ComicPreset>('POST', ROUTES.comicPresets, body, opts),
		update: (id: string, body: Partial<PresetInput>, opts?: RequestOptions) => request<ComicPreset>('PATCH', ROUTES.comicPreset(id), body, opts),
		delete: (id: string, opts?: RequestOptions) => request<void>('DELETE', ROUTES.comicPreset(id), undefined, opts)
	},
	prompts: {
		async list(opts?: RequestOptions): Promise<SavedPrompt[]> {
			return listOf<SavedPrompt>(await request<SavedPromptsResponse>('GET', ROUTES.prompts, undefined, opts), 'prompts');
		},
		create: (body: PromptInput, opts?: RequestOptions) => request<SavedPrompt>('POST', ROUTES.prompts, body, opts),
		update: (id: string, body: Partial<PromptInput>, opts?: RequestOptions) => request<SavedPrompt>('PATCH', ROUTES.prompt(id), body, opts),
		delete: (id: string, opts?: RequestOptions) => request<void>('DELETE', ROUTES.prompt(id), undefined, opts)
	},

	/* ----- billing ----- */

	/** Returns the URL of the payment page to send the browser to. */
	checkout: (body: CheckoutRequest, opts?: RequestOptions) => request<CheckoutResponse>('POST', ROUTES.checkout, body, opts),

	/* ----- gallery ----- */

	gallery: (page: { cursor?: string | null; limit?: number } = {}, opts?: RequestOptions) =>
		request<GalleryResponse>('GET', withQuery(ROUTES.images, { cursor: page.cursor, limit: page.limit }), undefined, opts)
};

/** Convenience for "new workspace" buttons. */
export function createWorkspace(type: WorkspaceType, name?: string, document?: WorkspaceDoc, opts?: RequestOptions): Promise<CreateWorkspaceResponse> {
	return api.workspaces.create({ type, name, document }, opts);
}
