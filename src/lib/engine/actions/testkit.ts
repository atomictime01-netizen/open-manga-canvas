/**
 * Helpers for the action tests: a real editor without a canvas, a model catalogue, and a fake
 * server that answers generation requests with NDJSON streams. Used by tests only.
 */
import { COST_HEADER, DEBIT_HEADER, ROUTES, type ModelInfo, type ModelsResponse } from '../../api/contract';
import { Editor } from '../Editor';
import type { Notice } from '../events';
import type { Bitmap, FaceDetector, ImageSource } from '../host';
import { emptyWorkspace } from '../state';
import type { FaceBox } from '../types';
import type { PromptParams } from './index';

const model = (id: string, family: ModelInfo['family'], patch: Partial<ModelInfo> = {}): ModelInfo => ({
	id,
	name: id.toUpperCase(),
	family,
	description: '',
	defaultSteps: 28,
	defaultGuidance: 6,
	cost: 4,
	supportsNegativePrompt: family === 'sdxl',
	supportsLoras: family === 'sdxl',
	referenceLimit: { sdxl: 4, flux: 0, gpt: 8, 'nano-banana': 14 }[family],
	canEdit: family === 'gpt' || family === 'nano-banana',
	slow: false,
	...patch
});

export const MODELS: ModelsResponse = {
	models: [model('sdxl-a', 'sdxl'), model('flux-a', 'flux', { cost: 6 }), model('gpt-a', 'gpt', { cost: 10, slow: true }), model('banana-a', 'nano-banana', { cost: 8 })],
	loras: [],
	defaultModel: 'sdxl-a',
	defaultEditModel: 'gpt-a'
};

export const modelNamed = (id: string): ModelInfo => MODELS.models.find((m) => m.id === id)!;

export const promptParams = (patch: Partial<PromptParams> = {}): PromptParams => ({
	model: 'sdxl-a',
	prompt: 'a girl reading under a tree',
	negativePrompt: 'blurry',
	steps: 28,
	guidance: 6,
	seed: 100,
	count: 1,
	loras: [],
	referenceImageIds: [],
	qualityTags: true,
	...patch
});

/** Pixel size of every picture the fake image store hands out. */
export const BITMAP_SIZE = { width: 832, height: 1216 };

export function makeEditor(opts: { faces?: (imageId: string) => FaceBox[] } = {}) {
	const images: ImageSource = {
		peek: () => null,
		load: async (id) => ({ ...BITMAP_SIZE, id }) as unknown as Bitmap,
		status: () => 'ready',
		put: () => {},
		blob: async () => new Blob(),
		upload: async () => ({ id: 'uploaded', width: 1, height: 1 }),
		release: () => {},
		onLoad: () => () => {}
	};
	const faces: FaceDetector | null = opts.faces
		? { detect: async (bitmap) => opts.faces!((bitmap as unknown as { id: string }).id).map((f) => ({ ...f, bbox: [...f.bbox] as FaceBox['bbox'] })) }
		: null;
	const editor = new Editor({ images, faces });
	editor.load(emptyWorkspace('COMIC'));
	const notices: Notice[] = [];
	const events: string[] = [];
	editor.on('NOTICE', (n) => void notices.push(n as Notice));
	editor.on('*', (e: { event: string }) => void events.push(e.event));
	return { editor, notices, events };
}

const enc = new TextEncoder();

export const jsonResponse = (body: unknown, status = 200): Response =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A finished generation stream for the given request body. */
export function completedStream(request: { width?: number; height?: number; count?: number; seed?: number }, n: number, cost = 4): Response {
	const count = Math.max(1, request.count ?? 1);
	const images = Array.from({ length: count }, (_, i) => ({
		id: `img-${n}-${i + 1}`,
		width: request.width ?? 1024,
		height: request.height ?? 1024,
		seed: (request.seed ?? 0) + i
	}));
	const text = [{ debitId: `debit-${n}`, cost }, { status: 'IN_QUEUE', queue_position: 1 }, { status: 'IN_PROGRESS', logs: '50%' }, { status: 'COMPLETED', output: { images } }]
		.map((m) => JSON.stringify(m) + '\n')
		.join('');
	return new Response(text, { status: 200, headers: { 'content-type': 'application/x-ndjson', [DEBIT_HEADER]: `debit-${n}`, [COST_HEADER]: String(cost) } });
}

/** A stream the test feeds by hand. */
export function manualStream() {
	let controller!: ReadableStreamDefaultController<Uint8Array>;
	const body = new ReadableStream<Uint8Array>({
		start(c) {
			controller = c;
		}
	});
	return {
		response: new Response(body, { status: 200, headers: { 'content-type': 'application/x-ndjson' } }),
		send: (message: unknown) => controller.enqueue(enc.encode(JSON.stringify(message) + '\n')),
		end: () => controller.close()
	};
}

export interface Call {
	url: string;
	method: string;
	body: any;
	signal: AbortSignal | null;
}

/**
 * A stand-in for `fetch`. Generation routes answer with a finished stream unless `on` returns
 * something else for the call. Every call is recorded.
 */
export function fakeServer(on?: (call: Call, n: number) => Response | undefined | Promise<Response | undefined>) {
	const calls: Call[] = [];
	const generationRoutes: string[] = [ROUTES.txt2img, ROUTES.img2img, ROUTES.inpaint, ROUTES.erase, ROUTES.upscale, ROUTES.edit, ROUTES.background];
	const fetchFn = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
		const call: Call = {
			url: String(input),
			method: init.method ?? 'GET',
			body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
			signal: init.signal ?? null
		};
		calls.push(call);
		const n = calls.length;
		const custom = await on?.(call, n);
		if (custom) return custom;
		if (generationRoutes.includes(call.url)) return completedStream(call.body ?? {}, n);
		return jsonResponse({ error: 'Not found.', code: 'not_found' }, 404);
	};
	return { fetchFn: fetchFn as typeof fetch, calls, to: (route: string) => calls.filter((c) => c.url === route) };
}

/** A request that never answers, but ends when its signal aborts (like a real fetch). */
export const hangUntilAborted = (call: Call): Promise<Response> =>
	new Promise((_, reject) => {
		call.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
	});

/** Lets pending promise callbacks and stream reads run. */
export async function settle(rounds = 6): Promise<void> {
	for (let i = 0; i < rounds; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}
