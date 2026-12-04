/**
 * The routes, called through the real `handle` hook with a stand-in for the request event.
 * This checks the wiring (auth gate, cookies, status codes, reply shapes) without a server.
 */
import { isRedirect } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COST_HEADER, DEBIT_HEADER, type StreamMessage } from '../api/contract';
import { handle } from '../../hooks.server';
import * as billingCheckout from '../../routes/api/billing/checkout/+server';
import * as characters from '../../routes/api/characters/+server';
import * as characterById from '../../routes/api/characters/[id]/+server';
import * as presets from '../../routes/api/comic-presets/+server';
import * as presetById from '../../routes/api/comic-presets/[id]/+server';
import * as creditHistoryRoute from '../../routes/api/credit_history/+server';
import * as credits from '../../routes/api/credits/+server';
import * as img2img from '../../routes/api/diffusion/img2img/+server';
import * as recover from '../../routes/api/diffusion/recover/+server';
import * as txt2img from '../../routes/api/diffusion/txt2img/+server';
import * as edit from '../../routes/api/edit/+server';
import * as imageDownload from '../../routes/api/image/download/+server';
import * as imageFile from '../../routes/api/image/file/[id]/+server';
import * as image from '../../routes/api/image/+server';
import * as gallery from '../../routes/api/images/+server';
import * as models from '../../routes/api/models/+server';
import * as prompts from '../../routes/api/prompts/+server';
import * as promptById from '../../routes/api/prompts/[id]/+server';
import * as session from '../../routes/api/session/+server';
import * as storyGen from '../../routes/api/story_gen/+server';
import * as upscale from '../../routes/api/upscale/+server';
import * as workspaces from '../../routes/api/workspace/+server';
import * as workspaceById from '../../routes/api/workspace/[id]/+server';
import * as workspaceDuplicate from '../../routes/api/workspace/[id]/duplicate/+server';
import * as authPage from '../../routes/auth/+page.server';
import * as login from '../../routes/auth/login/+server';
import * as logout from '../../routes/auth/logout/+server';
import * as verify from '../../routes/auth/verify/+server';
import * as dashboardLayout from '../../routes/dashboard/+layout.server';
import * as dashboardPage from '../../routes/dashboard/+page.server';
import * as billingPage from '../../routes/dashboard/billing/+page.server';
import * as galleryPage from '../../routes/dashboard/gallery/+page.server';
import * as editorPage from '../../routes/editor/[[workspaceId]]/+page.server';
import * as pricingPage from '../../routes/pricing/+page.server';
import { emptyWorkspace } from '../engine/state';
import { SESSION_COOKIE } from './auth';
import { STARTER_CREDITS } from './credits';
import { FIXED_COSTS } from './models';
import { encodePngSync } from './png';
import { useTempDataDir } from './testing';

useTempDataDir();

type Handler = (event: never) => unknown;

interface CallOptions {
	method?: string;
	body?: unknown;
	form?: FormData;
	params?: Record<string, string>;
	headers?: Record<string, string>;
}

/** One browser: it keeps its cookies between calls. */
class Browser {
	readonly cookies = new Map<string, string>();
	lastCookieOptions: Record<string, unknown> | undefined;

	private event(path: string, options: CallOptions) {
		const url = new URL(path, 'http://localhost');
		const init: RequestInit = { method: options.method ?? 'GET', headers: { ...options.headers } };
		if (options.form) init.body = options.form;
		else if (options.body !== undefined) {
			init.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
			(init.headers as Record<string, string>)['content-type'] = 'application/json';
		}
		return {
			request: new Request(url, init),
			url,
			params: options.params ?? {},
			locals: { user: null },
			cookies: {
				get: (name: string) => this.cookies.get(name),
				set: (name: string, value: string, cookieOptions: Record<string, unknown>) => {
					this.cookies.set(name, value);
					this.lastCookieOptions = cookieOptions;
				},
				delete: (name: string) => void this.cookies.delete(name)
			}
		};
	}

	/** Run a route handler behind the hook. */
	async call(handler: Handler, path: string, options: CallOptions = {}): Promise<Response> {
		const event = this.event(path, options);
		return handle({ event: event as never, resolve: async (e) => (await handler(e as never)) as Response });
	}

	/** Run a page `load` behind the hook. Resolves to its data, or to the redirect it threw. */
	async load(load: Handler, path: string, params: Record<string, string> = {}): Promise<unknown> {
		const event = this.event(path, { params });
		let data: unknown;
		try {
			await handle({
				event: event as never,
				resolve: async (e) => {
					data = await load(e as never);
					return new Response('page');
				}
			});
		} catch (thrown) {
			if (isRedirect(thrown)) return { redirect: thrown.location, status: thrown.status };
			throw thrown;
		}
		return data;
	}

	async signIn(email: string): Promise<{ id: string; email: string }> {
		const asked = await this.call(login.POST as Handler, '/auth/login', { method: 'POST', body: { email } });
		const { devCode } = (await asked.json()) as { devCode: string };
		const answer = await this.call(verify.POST as Handler, '/auth/verify', { method: 'POST', body: { email, code: devCode } });
		expect(answer.status).toBe(200);
		return ((await answer.json()) as { user: { id: string; email: string } }).user;
	}
}

const json = async <T = Record<string, any>>(response: Response): Promise<T> => (await response.json()) as T;

async function streamLines(response: Response): Promise<StreamMessage[]> {
	return (await response.text())
		.split('\n')
		.filter((line) => line.trim())
		.map((line) => JSON.parse(line) as StreamMessage);
}

const pngBytes = (width: number, height: number, value = 120) => encodePngSync(new Uint8Array(width * height * 4).fill(value), width, height);
const pngDataUrl = (width: number, height: number) => `data:image/png;base64,${Buffer.from(pngBytes(width, height)).toString('base64')}`;

let savedEnv: Record<string, string | undefined>;
beforeEach(() => {
	savedEnv = { NODE_ENV: process.env.NODE_ENV, OMC_PLACEHOLDER_MS: process.env.OMC_PLACEHOLDER_MS };
	process.env.NODE_ENV = 'test';
	process.env.OMC_PLACEHOLDER_MS = '20';
	for (const key of ['OMC_IMAGE_API_URL', 'ANTHROPIC_API_KEY', 'OMC_EMAIL_WEBHOOK', 'OMC_ALLOW_DEV_CODE']) delete process.env[key];
	vi.spyOn(console, 'info').mockImplementation(() => undefined);
});
afterEach(() => {
	for (const [key, value] of Object.entries(savedEnv)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	vi.restoreAllMocks();
});

describe('the auth gate', () => {
	it('answers 401 JSON for an anonymous API call', async () => {
		const browser = new Browser();
		for (const [handler, path] of [
			[credits.GET, '/api/credits'],
			[workspaces.GET, '/api/workspace'],
			[models.GET, '/api/models'],
			[txt2img.POST, '/api/diffusion/txt2img']
		] as Array<[Handler, string]>) {
			const response = await browser.call(handler, path);
			expect(response.status).toBe(401);
			expect(await json(response)).toMatchObject({ code: 'unauthorized' });
		}
	});

	it('tells an anonymous caller that nobody is signed in', async () => {
		const response = await new Browser().call(session.GET as Handler, '/api/session');
		expect(response.status).toBe(200);
		expect(await json(response)).toEqual({ user: null });
	});

	it('sends anonymous visitors of private pages to sign in, and back afterwards', async () => {
		const browser = new Browser();
		expect(await browser.load(dashboardPage.load as Handler, '/dashboard')).toEqual({ redirect: '/auth?next=%2Fdashboard', status: 303 });
		expect(await browser.load(editorPage.load as Handler, '/editor?type=INFINITE')).toEqual({
			redirect: '/auth?next=%2Feditor%3Ftype%3DINFINITE',
			status: 303
		});
		expect(await browser.load(authPage.load as Handler, '/auth?next=%2Feditor%3Ftype%3DINFINITE')).toEqual({ next: '/editor?type=INFINITE' });
		// Only same-site paths are accepted.
		expect(await browser.load(authPage.load as Handler, '/auth?next=https%3A%2F%2Fevil.example')).toEqual({ next: '/dashboard' });
		expect(await browser.load(authPage.load as Handler, '/auth?next=%2F%2Fevil.example')).toEqual({ next: '/dashboard' });
		// Public pages need nobody.
		expect(await browser.load(pricingPage.load as Handler, '/pricing')).toMatchObject({ plans: expect.any(Array), packs: expect.any(Array) });
	});
});

describe('sign-in routes', () => {
	it('signs in with a code, sets an http-only cookie and signs out again', async () => {
		const browser = new Browser();
		const user = await browser.signIn('artist@example.test');
		expect(browser.cookies.get(SESSION_COOKIE)).toBeTruthy();
		expect(browser.lastCookieOptions).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/', secure: false });

		expect(await json(await browser.call(session.GET as Handler, '/api/session'))).toEqual({ user: expect.objectContaining({ id: user.id }) });
		expect(await json(await browser.call(credits.GET as Handler, '/api/credits'))).toMatchObject({ balance: STARTER_CREDITS });
		expect(await browser.load(authPage.load as Handler, '/auth?next=%2Fdashboard%2Fgallery')).toEqual({ redirect: '/dashboard/gallery', status: 303 });

		const out = await browser.call(logout.POST as Handler, '/auth/logout', { method: 'POST', headers: { accept: 'application/json' } });
		expect(await json(out)).toEqual({ ok: true });
		expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);
		expect((await browser.call(credits.GET as Handler, '/api/credits')).status).toBe(401);
	});

	it('refuses a bad address and a wrong code with a JSON error', async () => {
		const browser = new Browser();
		const bad = await browser.call(login.POST as Handler, '/auth/login', { method: 'POST', body: { email: 'not-an-address' } });
		expect(bad.status).toBe(400);
		expect(await json(bad)).toMatchObject({ code: 'invalid' });

		await browser.call(login.POST as Handler, '/auth/login', { method: 'POST', body: { email: 'artist@example.test' } });
		const wrong = await browser.call(verify.POST as Handler, '/auth/verify', { method: 'POST', body: { email: 'artist@example.test', code: 'abcdef' } });
		expect(wrong.status).toBe(400);
		expect(await json(wrong)).toMatchObject({ code: 'invalid_code' });
		expect(browser.cookies.has(SESSION_COOKIE)).toBe(false);

		const broken = await browser.call(login.POST as Handler, '/auth/login', { method: 'POST', body: '{not json' });
		expect(broken.status).toBe(400);
	});
});

describe('workspace routes', () => {
	it('creates, loads, saves with conflict handling, renames, duplicates and deletes', async () => {
		const browser = new Browser();
		await browser.signIn('artist@example.test');

		const made = await browser.call(workspaces.POST as Handler, '/api/workspace', { method: 'POST', body: { type: 'COMIC' } });
		expect(made.status).toBe(201);
		const { id, updatedAt } = await json<{ id: string; updatedAt: string }>(made);
		const params = { id };

		const loaded = await json(await browser.call(workspaceById.GET as Handler, `/api/workspace/${id}`, { params }));
		expect(loaded).toMatchObject({ id, name: 'Untitled comic', type: 'COMIC', updatedAt });
		expect(loaded.document.type).toBe('COMIC');

		const document = { ...loaded.document, somethingNew: { kept: true } };
		const saved = await browser.call(workspaceById.PUT as Handler, `/api/workspace/${id}`, { method: 'PUT', params, body: { document, updatedAt, thumbnail: pngDataUrl(16, 12) } });
		expect(saved.status).toBe(200);
		const next = (await json<{ updatedAt: string }>(saved)).updatedAt;

		// A second tab that still has the old time.
		const stale = await browser.call(workspaceById.PUT as Handler, `/api/workspace/${id}`, { method: 'PUT', params, body: { document, updatedAt } });
		expect(stale.status).toBe(409);
		expect(await json(stale)).toMatchObject({ code: 'conflict', updatedAt: next });
		const forced = await browser.call(workspaceById.PUT as Handler, `/api/workspace/${id}`, { method: 'PUT', params, body: { document, updatedAt, force: true } });
		expect(forced.status).toBe(200);

		// Fields this server does not know about survive a save.
		const again = await json(await browser.call(workspaceById.GET as Handler, `/api/workspace/${id}`, { params }));
		expect(again.document.somethingNew).toEqual({ kept: true });

		const renamed = await browser.call(workspaceById.PATCH as Handler, `/api/workspace/${id}`, { method: 'PATCH', params, body: { name: 'Chapter 1' } });
		expect(await json(renamed)).toMatchObject({ id, name: 'Chapter 1' });

		const copy = await browser.call(workspaceDuplicate.POST as Handler, `/api/workspace/${id}/duplicate`, { method: 'POST', params });
		expect(copy.status).toBe(201);

		const list = await json(await browser.call(workspaces.GET as Handler, '/api/workspace'));
		expect(list.workspaces).toHaveLength(2);
		const listed = list.workspaces.find((w: { id: string }) => w.id === id);
		expect(listed.thumbnailUrl).toMatch(/^\/api\/image\/file\//);
		// The thumbnail link works without a session.
		const thumbUrl = new URL(listed.thumbnailUrl, 'http://localhost');
		const thumb = await new Browser().call(imageFile.GET as Handler, listed.thumbnailUrl, { params: { id: thumbUrl.pathname.split('/').pop()! } });
		expect(thumb.status).toBe(200);
		expect(thumb.headers.get('content-type')).toBe('image/png');

		// Someone else cannot see or change it.
		const stranger = new Browser();
		await stranger.signIn('stranger@example.test');
		expect((await stranger.call(workspaceById.GET as Handler, `/api/workspace/${id}`, { params })).status).toBe(404);
		expect((await stranger.call(workspaceById.DELETE as Handler, `/api/workspace/${id}`, { method: 'DELETE', params })).status).toBe(404);
		expect((await stranger.call(workspaceById.PUT as Handler, `/api/workspace/${id}`, { method: 'PUT', params, body: { document, updatedAt: next, force: true } })).status).toBe(404);

		const gone = await browser.call(workspaceById.DELETE as Handler, `/api/workspace/${id}`, { method: 'DELETE', params });
		expect(await json(gone)).toEqual({ ok: true });
		expect((await browser.call(workspaceById.GET as Handler, `/api/workspace/${id}`, { params })).status).toBe(404);
		// An id that is not an id at all is a 404, not a file path.
		expect((await browser.call(workspaceById.GET as Handler, '/api/workspace/x', { params: { id: '../users' } })).status).toBe(404);
	});

	it('refuses a body that is not a workspace document', async () => {
		const browser = new Browser();
		await browser.signIn('artist@example.test');
		const { id, updatedAt } = await json(await browser.call(workspaces.POST as Handler, '/api/workspace', { method: 'POST', body: { type: 'INFINITE' } }));
		const bad = await browser.call(workspaceById.PUT as Handler, `/api/workspace/${id}`, { method: 'PUT', params: { id }, body: { document: 'nope', updatedAt } });
		expect(bad.status).toBe(400);
		const wrongType = await browser.call(workspaceById.PUT as Handler, `/api/workspace/${id}`, { method: 'PUT', params: { id }, body: { document: emptyWorkspace('COMIC'), updatedAt } });
		expect(wrongType.status).toBe(400);
	});
});

describe('image routes', () => {
	it('uploads, signs, serves and downloads an image, for its owner only', async () => {
		const browser = new Browser();
		await browser.signIn('artist@example.test');

		const form = new FormData();
		form.set('file', new File([pngBytes(20, 10) as unknown as BlobPart], 'sketch.png', { type: 'image/png' }));
		const uploaded = await browser.call(image.POST as Handler, '/api/image', { method: 'POST', form });
		expect(uploaded.status).toBe(201);
		const { id } = await json<{ id: string }>(uploaded);
		expect(await json(await browser.call(image.POST as Handler, '/api/image', { method: 'POST', body: { dataUrl: pngDataUrl(4, 4) } }))).toMatchObject({ width: 4, height: 4 });

		const signed = await json(await browser.call(image.GET as Handler, `/api/image?ids=${id},does-not-exist`));
		expect(Object.keys(signed.urls)).toEqual([id]);

		// The signed link needs no cookie.
		const anonymous = new Browser();
		const file = await anonymous.call(imageFile.GET as Handler, signed.urls[id], { params: { id } });
		expect(file.status).toBe(200);
		expect(file.headers.get('content-type')).toBe('image/png');
		expect(new Uint8Array(await file.arrayBuffer())).toEqual(pngBytes(20, 10));

		// A changed signature, or the signature of another image, does not.
		const url = new URL(signed.urls[id], 'http://localhost');
		const tampered = `${url.pathname}?exp=${Number(url.searchParams.get('exp')) + 60_000}&sig=${url.searchParams.get('sig')}`;
		expect((await anonymous.call(imageFile.GET as Handler, tampered, { params: { id } })).status).toBe(403);
		expect((await anonymous.call(imageFile.GET as Handler, signed.urls[id], { params: { id: 'another-image' } })).status).toBe(403);
		expect((await anonymous.call(imageFile.GET as Handler, `/api/image/file/${id}`, { params: { id } })).status).toBe(403);

		const download = await browser.call(imageDownload.GET as Handler, `/api/image/download?id=${id}`);
		expect(download.status).toBe(200);
		expect(download.headers.get('content-disposition')).toMatch(/^attachment/);

		const stranger = new Browser();
		await stranger.signIn('stranger@example.test');
		expect((await json(await stranger.call(image.GET as Handler, `/api/image?ids=${id}`))).urls).toEqual({});
		expect((await stranger.call(imageDownload.GET as Handler, `/api/image/download?id=${id}`)).status).toBe(404);
	});

	it('refuses a file that is not a picture', async () => {
		const browser = new Browser();
		await browser.signIn('artist@example.test');
		const form = new FormData();
		form.set('file', new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'x.png', { type: 'image/png' }));
		const response = await browser.call(image.POST as Handler, '/api/image', { method: 'POST', form });
		expect(response.status).toBe(415);
		expect(await json(response)).toMatchObject({ code: expect.any(String), error: expect.any(String) });
		const missing = await browser.call(image.POST as Handler, '/api/image', { method: 'POST', form: new FormData() });
		expect(missing.status).toBe(400);
	});
});

describe('generation routes', () => {
	const request = { model: 'omc-anime-xl', prompt: 'a fox reading under a lantern', width: 128, height: 96, seed: 7 };

	it('lists the models', async () => {
		const browser = new Browser();
		await browser.signIn('artist@example.test');
		const body = await json(await browser.call(models.GET as Handler, '/api/models'));
		expect(body.models.length).toBeGreaterThan(3);
		expect(body.models.map((m: { id: string }) => m.id)).toContain(body.defaultModel);
		expect(body.models.map((m: { id: string }) => m.id)).toContain(body.defaultEditModel);
		expect(body.loras.length).toBeGreaterThan(0);
	});

	it('charges, streams and stores a text-to-image job, then shows it in the gallery', async () => {
		const browser = new Browser();
		await browser.signIn('artist@example.test');

		const response = await browser.call(txt2img.POST as Handler, '/api/diffusion/txt2img', { method: 'POST', body: { ...request, count: 2 } });
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('application/x-ndjson');
		const cost = Number(response.headers.get(COST_HEADER));
		const debitId = response.headers.get(DEBIT_HEADER)!;
		expect(cost).toBe(8);

		const lines = await streamLines(response);
		expect(lines[0]).toEqual({ debitId, cost, status: 'IN_QUEUE' });
		const last = lines[lines.length - 1];
		expect(last.status).toBe('COMPLETED');
		expect(last.output?.images).toHaveLength(2);
		expect(last.output?.images[0]).toMatchObject({ width: 128, height: 96, seed: 7 });

		expect(await json(await browser.call(credits.GET as Handler, '/api/credits'))).toMatchObject({ balance: STARTER_CREDITS - cost });
		const recovered = await json(await browser.call(recover.GET as Handler, `/api/diffusion/recover?debit=${debitId}`));
		expect(recovered).toEqual({ status: 'COMPLETED', images: last.output?.images });
		expect(await json(await browser.call(recover.GET as Handler, '/api/diffusion/recover?debit=nothing'))).toEqual({ status: 'UNKNOWN' });

		const page = await json(await browser.call(gallery.GET as Handler, '/api/images?limit=1'));
		expect(page.images).toHaveLength(1);
		expect(page.images[0]).toMatchObject({ prompt: request.prompt, model: 'omc-anime-xl' });
		expect(page.nextCursor).toBeTruthy();
		const rest = await json(await browser.call(gallery.GET as Handler, `/api/images?cursor=${page.nextCursor}`));
		expect(rest.images).toHaveLength(1);
		expect(rest.nextCursor).toBeNull();
		expect(await browser.load(galleryPage.load as Handler, '/dashboard/gallery')).toMatchObject({ images: expect.any(Array) });

		const history = await json(await browser.call(creditHistoryRoute.GET as Handler, '/api/credit_history'));
		expect(history.entries.some((entry: { amount: number }) => entry.amount === -cost)).toBe(true);
	});

	it('accepts -1 as "pick a seed" and a size with a fraction', async () => {
		const browser = new Browser();
		await browser.signIn('artist@example.test');
		const response = await browser.call(txt2img.POST as Handler, '/api/diffusion/txt2img', {
			method: 'POST',
			body: { ...request, seed: -1, steps: 0, width: 127.6, workspaceId: null }
		});
		expect(response.status).toBe(200);
		const lines = await streamLines(response);
		expect(lines[lines.length - 1].output?.images[0]).toMatchObject({ width: 128, height: 96 });
		expect(lines[lines.length - 1].output?.images[0].seed).toBeGreaterThanOrEqual(0);
	});

	it('runs image-to-image, upscale and an instruction edit on an uploaded picture', async () => {
		const browser = new Browser();
		await browser.signIn('artist@example.test');
		const { id } = await json(await browser.call(image.POST as Handler, '/api/image', { method: 'POST', body: { dataUrl: pngDataUrl(64, 64) } }));

		const moved = await browser.call(img2img.POST as Handler, '/api/diffusion/img2img', { method: 'POST', body: { ...request, width: 64, height: 64, image: { id }, strength: 0.5 } });
		expect((await streamLines(moved)).pop()?.status).toBe('COMPLETED');

		const bigger = await browser.call(upscale.POST as Handler, '/api/upscale', { method: 'POST', body: { image: { id }, scale: 2 } });
		expect(Number(bigger.headers.get(COST_HEADER))).toBe(FIXED_COSTS.upscale2x);
		expect((await streamLines(bigger)).pop()?.output?.images[0]).toMatchObject({ width: 128, height: 128 });

		const edited = await browser.call(edit.POST as Handler, '/api/edit', { method: 'POST', body: { image: { dataUrl: pngDataUrl(64, 64) }, instruction: 'make it night', model: 'omc-sketchbook' } });
		expect((await streamLines(edited)).pop()?.status).toBe('COMPLETED');

		// A model that cannot edit, and a picture that belongs to nobody.
		const cannot = await browser.call(edit.POST as Handler, '/api/edit', { method: 'POST', body: { image: { id }, instruction: 'make it night', model: 'omc-anime-xl' } });
		expect(cannot.status).toBe(400);
		const missing = await browser.call(upscale.POST as Handler, '/api/upscale', { method: 'POST', body: { image: { id: 'no-such-image' } } });
		expect(missing.status).toBe(404);
	});

	it('refuses bad requests before charging anything', async () => {
		const browser = new Browser();
		await browser.signIn('artist@example.test');
		const post = (body: unknown) => browser.call(txt2img.POST as Handler, '/api/diffusion/txt2img', { method: 'POST', body });

		expect((await post({ ...request, model: 'no-such-model' })).status).toBe(400);
		expect((await post({ ...request, width: 9000 })).status).toBe(400);
		expect((await post({ ...request, count: 9 })).status).toBe(400);
		expect((await post({ prompt: 'no model or size' })).status).toBe(400);
		const blocked = await post({ ...request, prompt: 'a nude child' });
		expect(blocked.status).toBe(400);
		expect(await json(blocked)).toMatchObject({ code: 'blocked' });

		expect(await json(await browser.call(credits.GET as Handler, '/api/credits'))).toMatchObject({ balance: STARTER_CREDITS });
	});

	it('answers 402 when the credits run out', async () => {
		const browser = new Browser();
		await browser.signIn('artist@example.test');
		const post = () =>
			browser.call(txt2img.POST as Handler, '/api/diffusion/txt2img', { method: 'POST', body: { ...request, model: 'omc-sketchbook-pro', count: 4 } });
		let response = await post();
		let spent = 0;
		while (response.status === 200) {
			spent += Number(response.headers.get(COST_HEADER));
			await response.text();
			response = await post();
		}
		expect(response.status).toBe(402);
		expect(await json(response)).toMatchObject({ code: 'insufficient_credits', balance: STARTER_CREDITS - spent });
		expect(spent).toBeGreaterThan(0);
	});
});

describe('story route', () => {
	it('plans a page with the built-in planner and charges for it', async () => {
		const browser = new Browser();
		await browser.signIn('writer@example.test');
		const response = await browser.call(storyGen.POST as Handler, '/api/story_gen', {
			method: 'POST',
			body: {
				story: 'Rin opens the old shop. "Anyone here?" she calls. BANG! A shelf falls over.',
				panelCount: 3,
				model: 'omc-anime-xl',
				writeDialogue: true,
				embedDialogue: false,
				wholePage: false,
				characters: [{ id: 'c1', name: 'Rin', description: 'a courier with a yellow scarf', imageIds: [] }]
			}
		});
		expect(response.status).toBe(200);
		const body = await json(response);
		expect(body.panels).toHaveLength(3);
		expect(body.cost).toBe(FIXED_COSTS.story);
		expect(body.panels.flatMap((panel: { dialogue: string[] }) => panel.dialogue)).toContain('Anyone here?');
		expect(await json(await browser.call(credits.GET as Handler, '/api/credits'))).toMatchObject({ balance: STARTER_CREDITS - FIXED_COSTS.story });

		const empty = await browser.call(storyGen.POST as Handler, '/api/story_gen', { method: 'POST', body: { story: '  ', panelCount: 3 } });
		expect(empty.status).toBe(400);
	});
});

describe('library routes', () => {
	it('keeps characters per user', async () => {
		const browser = new Browser();
		await browser.signIn('artist@example.test');
		const made = await browser.call(characters.POST as Handler, '/api/characters', { method: 'POST', body: { name: 'Rin', description: 'yellow scarf' } });
		expect(made.status).toBe(201);
		const character = await json(made);
		expect(character).toMatchObject({ name: 'Rin', description: 'yellow scarf', imageIds: [] });
		const params = { id: character.id };

		const patched = await browser.call(characterById.PATCH as Handler, `/api/characters/${character.id}`, { method: 'PATCH', params, body: { description: 'red scarf' } });
		expect(await json(patched)).toMatchObject({ id: character.id, name: 'Rin', description: 'red scarf' });
		expect((await json(await browser.call(characters.GET as Handler, '/api/characters'))).characters).toHaveLength(1);

		const stranger = new Browser();
		await stranger.signIn('stranger@example.test');
		expect((await json(await stranger.call(characters.GET as Handler, '/api/characters'))).characters).toHaveLength(0);
		expect((await stranger.call(characterById.GET as Handler, `/api/characters/${character.id}`, { params })).status).toBe(404);
		expect((await stranger.call(characterById.DELETE as Handler, `/api/characters/${character.id}`, { method: 'DELETE', params })).status).toBe(404);

		expect(await json(await browser.call(characterById.DELETE as Handler, `/api/characters/${character.id}`, { method: 'DELETE', params }))).toEqual({ ok: true });
		expect((await browser.call(characters.POST as Handler, '/api/characters', { method: 'POST', body: { name: '' } })).status).toBe(400);
	});

	it('lists built-in presets, which cannot be changed, next to the user’s own', async () => {
		const browser = new Browser();
		await browser.signIn('artist@example.test');
		const builtIn = (await json(await browser.call(presets.GET as Handler, '/api/comic-presets'))).presets;
		expect(builtIn.length).toBeGreaterThan(0);
		expect(builtIn.every((preset: { builtIn: boolean }) => preset.builtIn)).toBe(true);

		const first = builtIn[0];
		const change = await browser.call(presetById.PATCH as Handler, `/api/comic-presets/${first.id}`, { method: 'PATCH', params: { id: first.id }, body: { name: 'Mine' } });
		expect(change.status).toBe(403);
		expect((await browser.call(presetById.DELETE as Handler, `/api/comic-presets/${first.id}`, { method: 'DELETE', params: { id: first.id } })).status).toBe(403);

		const made = await browser.call(presets.POST as Handler, '/api/comic-presets', { method: 'POST', body: { name: 'My style', model: 'omc-ink', basePrompt: 'heavy shadows' } });
		expect(made.status).toBe(201);
		const own = await json(made);
		expect(own).toMatchObject({ name: 'My style', builtIn: false });
		expect((await json(await browser.call(presets.GET as Handler, '/api/comic-presets'))).presets).toHaveLength(builtIn.length + 1);
		const updated = await browser.call(presetById.PUT as Handler, `/api/comic-presets/${own.id}`, { method: 'PUT', params: { id: own.id }, body: { name: 'My style 2' } });
		expect(await json(updated)).toMatchObject({ id: own.id, name: 'My style 2', basePrompt: 'heavy shadows' });
	});

	it('saves prompts', async () => {
		const browser = new Browser();
		await browser.signIn('artist@example.test');
		const made = await browser.call(prompts.POST as Handler, '/api/prompts', { method: 'POST', body: { name: 'Rainy street', prompt: 'rain, neon signs' } });
		expect(made.status).toBe(201);
		const prompt = await json(made);
		expect((await json(await browser.call(prompts.GET as Handler, '/api/prompts'))).prompts).toHaveLength(1);
		expect(await json(await browser.call(promptById.DELETE as Handler, `/api/prompts/${prompt.id}`, { method: 'DELETE', params: { id: prompt.id } }))).toEqual({ ok: true });
		expect((await json(await browser.call(prompts.GET as Handler, '/api/prompts'))).prompts).toHaveLength(0);
	});
});

describe('billing', () => {
	it('answers 501 for checkout until payments are built', async () => {
		const browser = new Browser();
		await browser.signIn('artist@example.test');
		const page = (await browser.load(billingPage.load as Handler, '/dashboard/billing')) as Record<string, any>;
		expect(page.billingConfigured).toBe(false);
		expect(page.credits.balance).toBe(STARTER_CREDITS);
		expect(page.history).toHaveLength(1);

		const response = await browser.call(billingCheckout.POST as Handler, '/api/billing/checkout', { method: 'POST', body: { kind: 'pack', id: page.packs[0].id } });
		expect(response.status).toBe(501);
		expect(await json(response)).toMatchObject({ code: 'not_configured' });
		const unknown = await browser.call(billingCheckout.POST as Handler, '/api/billing/checkout', { method: 'POST', body: { kind: 'pack', id: 'no-such-pack' } });
		expect(unknown.status).toBe(400);
	});
});

describe('page loads', () => {
	it('gives the dashboard its user, credits and workspaces', async () => {
		const browser = new Browser();
		const user = await browser.signIn('artist@example.test');
		expect(await browser.load(dashboardLayout.load as Handler, '/dashboard')).toEqual({
			user: expect.objectContaining({ id: user.id }),
			credits: { balance: STARTER_CREDITS, plan: 'free' }
		});
		expect(await browser.load(dashboardPage.load as Handler, '/dashboard')).toEqual({ workspaces: [] });
	});

	it('makes a new workspace for /editor and opens an existing one', async () => {
		const browser = new Browser();
		await browser.signIn('artist@example.test');

		const created = (await browser.load(editorPage.load as Handler, '/editor?type=INFINITE')) as { redirect: string; status: number };
		expect(created.status).toBe(303);
		expect(created.redirect).toMatch(/^\/editor\/[0-9a-f-]{36}$/);
		const workspaceId = created.redirect.split('/').pop()!;

		const data = (await browser.load(editorPage.load as Handler, created.redirect, { workspaceId })) as Record<string, any>;
		expect(data.workspace).toMatchObject({ id: workspaceId, type: 'INFINITE', name: 'Untitled canvas' });
		expect(data.workspace.document.type).toBe('INFINITE');
		expect(data.credits.balance).toBe(STARTER_CREDITS);
		expect(data.models.models.length).toBeGreaterThan(0);
		expect(data.presets.length).toBeGreaterThan(0);
		expect(data.characters).toEqual([]);

		// Someone else's workspace, or an unknown one, is a 404 page.
		const stranger = new Browser();
		await stranger.signIn('stranger@example.test');
		await expect(stranger.load(editorPage.load as Handler, created.redirect, { workspaceId })).rejects.toMatchObject({ status: 404 });
	});
});
