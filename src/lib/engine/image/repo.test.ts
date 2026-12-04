import { describe, expect, it } from 'vitest';
import { ROUTES, SIGNED_URL_BATCH } from '../../api/contract';
import type { Bitmap } from '../host';
import { ImageRepo, ImageRepoError, isLocalImageId, newLocalImageId } from './repo';

interface FakeBitmap {
	width: number;
	height: number;
	bytes: number;
	closed: boolean;
	close(): void;
}

function fakeBitmap(bytes = 0): Bitmap {
	const b: FakeBitmap = {
		width: 8,
		height: 8,
		bytes,
		closed: false,
		close() {
			this.closed = true;
		}
	};
	return b as unknown as Bitmap;
}

const decode = async (blob: Blob): Promise<Bitmap> => fakeBitmap(blob.size);

const CDN = 'https://cdn.test/';

interface Call {
	url: string;
	init?: RequestInit;
}

/** A fetch that signs any id and serves any CDN URL, with hooks to make downloads fail. */
function fakeServer(opts: { failDownload?: (url: string, attempt: number) => Response | Error | null; missing?: Set<string> } = {}) {
	const calls: Call[] = [];
	const signCalls: string[][] = [];
	const downloadAttempts = new Map<string, number>();

	const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const url = String(input);
		calls.push({ url, init });
		if (url.startsWith(`${ROUTES.image}?`)) {
			const ids = new URL(url, 'https://app.test').searchParams.get('ids')!.split(',');
			signCalls.push(ids);
			const urls: Record<string, string> = {};
			for (const id of ids) if (!opts.missing?.has(id)) urls[id] = `${CDN}${id}.png`;
			return new Response(JSON.stringify({ urls }), { status: 200, headers: { 'content-type': 'application/json' } });
		}
		if (url.startsWith(CDN)) {
			const attempt = (downloadAttempts.get(url) ?? 0) + 1;
			downloadAttempts.set(url, attempt);
			const failure = opts.failDownload?.(url, attempt) ?? null;
			if (failure instanceof Error) throw failure;
			if (failure) return failure;
			return new Response(new Blob(['pixels']), { status: 200 });
		}
		return new Response('not found', { status: 404 });
	}) as typeof fetch;

	return { fetchFn, calls, signCalls, downloadAttempts };
}

const repoFor = (server: ReturnType<typeof fakeServer>, extra: Record<string, unknown> = {}) =>
	new ImageRepo({ fetch: server.fetchFn, decode, retryDelayMs: 1, batchDelayMs: 5, ...extra });

describe('ImageRepo signed-URL batching', () => {
	it('asks for 95 ids in 3 requests of at most 40', async () => {
		const server = fakeServer();
		const repo = repoFor(server);
		const ids = Array.from({ length: 95 }, (_, i) => `img-${i}`);

		const bitmaps = await Promise.all(ids.map((id) => repo.load(id)));

		expect(bitmaps).toHaveLength(95);
		expect(server.signCalls).toHaveLength(3);
		expect(server.signCalls.map((c) => c.length)).toEqual([40, 40, 15]);
		for (const chunk of server.signCalls) expect(chunk.length).toBeLessThanOrEqual(SIGNED_URL_BATCH);
		expect(server.signCalls.flat().sort()).toEqual([...ids].sort());
		expect(server.calls.filter((c) => c.url.startsWith(CDN))).toHaveLength(95);
		for (const id of ids) expect(repo.status(id)).toBe('ready');
	});

	it('uses the contract route and comma-separated ids', async () => {
		const server = fakeServer();
		const repo = repoFor(server);
		await Promise.all([repo.load('a'), repo.load('b'), repo.load('c')]);
		expect(server.calls[0].url).toBe(`${ROUTES.image}?ids=a,b,c`);
	});

	it('shares one download between concurrent loads and serves later loads from memory', async () => {
		const server = fakeServer();
		const repo = repoFor(server);
		const [a, b] = await Promise.all([repo.load('same'), repo.load('same')]);
		expect(a).toBe(b);
		const before = server.calls.length;
		expect(await repo.load('same')).toBe(a);
		expect(repo.peek('same')).toBe(a);
		expect(server.calls.length).toBe(before);
		expect(server.signCalls).toEqual([['same']]);
	});

	it('rejects ids the server does not know without failing the rest of the batch', async () => {
		const server = fakeServer({ missing: new Set(['gone']) });
		const repo = repoFor(server);
		const results = await Promise.allSettled([repo.load('here'), repo.load('gone')]);
		expect(results[0].status).toBe('fulfilled');
		expect(results[1].status).toBe('rejected');
		expect((results[1] as PromiseRejectedResult).reason).toBeInstanceOf(ImageRepoError);
		expect(repo.status('gone')).toBe('error');
		expect(repo.status('here')).toBe('ready');
	});
});

describe('ImageRepo download retries', () => {
	it('succeeds on the third try', async () => {
		const server = fakeServer({
			failDownload: (_url, attempt) => (attempt === 1 ? new Response('busy', { status: 503 }) : attempt === 2 ? new TypeError('network down') : null)
		});
		const repo = repoFor(server);
		const bitmap = await repo.load('flaky');
		expect(bitmap).toBeTruthy();
		expect(server.downloadAttempts.get(`${CDN}flaky.png`)).toBe(3);
		expect(repo.status('flaky')).toBe('ready');
	});

	it('gives up after three tries and reports an error', async () => {
		const server = fakeServer({ failDownload: () => new Response('busy', { status: 503 }) });
		const repo = repoFor(server);
		await expect(repo.load('down')).rejects.toBeInstanceOf(ImageRepoError);
		expect(server.downloadAttempts.get(`${CDN}down.png`)).toBe(3);
		expect(repo.status('down')).toBe('error');

		// peek() does not hammer a failed id ...
		const calls = server.calls.length;
		expect(repo.peek('down')).toBeNull();
		await new Promise((r) => setTimeout(r, 20));
		expect(server.calls.length).toBe(calls);
	});

	it('an explicit load() after a failure tries again', async () => {
		let healthy = false;
		const server = fakeServer({ failDownload: () => (healthy ? null : new Response('busy', { status: 500 })) });
		const repo = repoFor(server);
		await expect(repo.load('later')).rejects.toBeTruthy();
		healthy = true;
		await expect(repo.load('later')).resolves.toBeTruthy();
		expect(repo.status('later')).toBe('ready');
	});

	it('does not retry a plain client error', async () => {
		const server = fakeServer({ failDownload: () => new Response('nope', { status: 404 }) });
		const repo = repoFor(server);
		await expect(repo.load('missing')).rejects.toMatchObject({ status: 404 });
		expect(server.downloadAttempts.get(`${CDN}missing.png`)).toBe(1);
	});

	it('signs again once when a remembered URL has gone stale', async () => {
		// 1st download (blob) works, 2nd (load, with the remembered URL) is refused, 3rd (freshly signed) works.
		const server = fakeServer({ failDownload: (_url, attempt) => (attempt === 2 ? new Response('expired', { status: 403 }) : null) });
		const repo = repoFor(server);

		expect(await repo.blob('pic')).toBeInstanceOf(Blob);
		expect(server.signCalls).toHaveLength(1);
		expect(repo.status('pic')).toBe('idle');

		await expect(repo.load('pic')).resolves.toBeTruthy();
		expect(server.signCalls).toEqual([['pic'], ['pic']]);
		expect(server.downloadAttempts.get(`${CDN}pic.png`)).toBe(3);
	});

	it('blob() returns the stored bytes', async () => {
		const server = fakeServer();
		const repo = repoFor(server);
		const blob = await repo.blob('bytes');
		expect(await blob.text()).toBe('pixels');
	});
});

describe('ImageRepo peek, put and release', () => {
	it('peek of an unknown id starts a load, returns null, and announces the result', async () => {
		const server = fakeServer();
		const repo = repoFor(server);
		const loaded: string[] = [];
		const off = repo.onLoad((id) => loaded.push(id));

		expect(repo.status('p1')).toBe('idle');
		expect(repo.peek('p1')).toBeNull();
		expect(repo.status('p1')).toBe('loading');
		const bitmap = await repo.load('p1');
		expect(loaded).toEqual(['p1']);
		expect(repo.peek('p1')).toBe(bitmap);

		off();
		await repo.load('p2');
		expect(loaded).toEqual(['p1']);
	});

	it('never fetches local ids', async () => {
		const server = fakeServer();
		const repo = repoFor(server);
		const id = newLocalImageId('preview');
		expect(isLocalImageId(id)).toBe(true);

		expect(repo.peek(id)).toBeNull();
		expect(repo.status(id)).toBe('idle');
		await expect(repo.load(id)).rejects.toBeInstanceOf(ImageRepoError);

		const bitmap = fakeBitmap();
		const seen: string[] = [];
		repo.onLoad((x) => seen.push(x));
		repo.put(id, bitmap);
		expect(seen).toEqual([id]);
		expect(repo.peek(id)).toBe(bitmap);
		expect(await repo.load(id)).toBe(bitmap);
		expect(repo.status(id)).toBe('ready');

		await new Promise((r) => setTimeout(r, 20));
		expect(server.calls).toHaveLength(0);
	});

	it('release closes bitmaps and forgets them', async () => {
		const server = fakeServer();
		const repo = repoFor(server);
		const bitmap = (await repo.load('r1')) as unknown as FakeBitmap;
		expect(bitmap.closed).toBe(false);
		repo.release(['r1', 'never-loaded']);
		expect(bitmap.closed).toBe(true);
		expect(repo.status('r1')).toBe('idle');
		expect(repo.has('r1')).toBe(false);
	});

	it('pixels supplied with put() win over a download that finishes later', async () => {
		const server = fakeServer();
		const repo = repoFor(server);
		const pending = repo.load('race');
		const mine = fakeBitmap();
		repo.put('race', mine);
		expect(await pending).toBe(mine);
		expect(repo.peek('race')).toBe(mine);
	});
});

describe('ImageRepo upload', () => {
	it('posts the file as multipart field "file" and keeps the decoded pixels under the new id', async () => {
		const calls: Call[] = [];
		const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
			calls.push({ url: String(input), init });
			return new Response(JSON.stringify({ id: 'srv-1', width: 640, height: 480 }), { status: 200 });
		}) as typeof fetch;
		const repo = new ImageRepo({ fetch: fetchFn, decode });

		const source = new Blob(['abcdef'], { type: 'image/png' });
		const out = await repo.upload(source);

		expect(out).toEqual({ id: 'srv-1', width: 640, height: 480 });
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe(ROUTES.image);
		expect(calls[0].init?.method).toBe('POST');
		const body = calls[0].init?.body as FormData;
		expect(body).toBeInstanceOf(FormData);
		const file = body.get('file');
		expect(file).toBeInstanceOf(Blob);
		expect((file as Blob).size).toBe(6);

		// No download needed afterwards.
		expect(repo.status('srv-1')).toBe('ready');
		expect((repo.peek('srv-1') as unknown as FakeBitmap).bytes).toBe(6);
		expect(calls).toHaveLength(1);
	});

	it('turns an error reply into an ImageRepoError carrying the server code', async () => {
		const fetchFn = (async (): Promise<Response> =>
			new Response(JSON.stringify({ error: 'Too big', code: 'invalid' }), { status: 413 })) as typeof fetch;
		const repo = new ImageRepo({ fetch: fetchFn, decode });
		await expect(repo.upload(new Blob(['x']))).rejects.toMatchObject({ message: 'Too big', code: 'invalid', status: 413 });
	});
});
