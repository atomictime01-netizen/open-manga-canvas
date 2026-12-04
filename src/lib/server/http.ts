/**
 * Helpers shared by the route files: one error format, the signed-in user, body parsing.
 */
import { isHttpError, isRedirect, json, redirect, type RequestEvent } from '@sveltejs/kit';
import type { z } from 'zod';
import type { ApiError, SessionUser } from '../api/contract';
import { ApiFailure, fail } from './errors';

export function errorResponse(status: number, code: string, message: string, extra: Record<string, unknown> = {}): Response {
	const body: ApiError & Record<string, unknown> = { ...extra, error: message, code };
	return json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** JSON reply that is never cached. */
export function reply(data: unknown, status = 200): Response {
	return json(data, { status, headers: { 'cache-control': 'no-store' } });
}

/**
 * Wrap a route handler so that every failure leaves as a JSON `ApiError`:
 * ApiFailure keeps its status and code, anything unexpected becomes a 500.
 */
export function api<E extends RequestEvent>(handler: (event: E) => Response | Promise<Response>): (event: E) => Promise<Response> {
	return async (event) => {
		try {
			return await handler(event);
		} catch (error) {
			if (isRedirect(error) || isHttpError(error)) throw error;
			if (error instanceof ApiFailure) return json(error.body(), { status: error.status, headers: { 'cache-control': 'no-store' } });
			console.error(`[openmangacanvas] ${event.request.method} ${event.url.pathname} failed:`, error);
			return errorResponse(500, 'server_error', 'Something went wrong on the server.');
		}
	};
}

/** The signed-in user. hooks.server.ts already refuses anonymous /api requests; this is the type-safe check. */
export function requireUser(event: RequestEvent): SessionUser {
	const user = event.locals.user;
	if (!user) fail(401, 'unauthorized', 'Sign in to continue.');
	return user;
}

/** Only same-site paths are accepted as a place to return to after sign-in. */
export function safeNext(next: string | null | undefined, fallback = '/dashboard'): string {
	if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\') || /[\r\n]/.test(next)) return fallback;
	if (next === '/auth' || next.startsWith('/auth/') || next.startsWith('/auth?')) return fallback;
	return next;
}

/** For page loads: the user, or a redirect to the sign-in page that comes back here. */
export function requirePageUser(event: RequestEvent): SessionUser {
	const user = event.locals.user;
	if (!user) redirect(303, `/auth?next=${encodeURIComponent(event.url.pathname + event.url.search)}`);
	return user;
}

function describe(error: z.ZodError): string {
	const issue = error.issues[0];
	if (!issue) return 'The request is not valid.';
	const path = issue.path.join('.');
	return path ? `${path}: ${issue.message}` : issue.message;
}

/** Check a value against a schema, or throw the 400 reply. */
export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
	const result = schema.safeParse(value);
	if (!result.success) fail(400, 'invalid', describe(result.error));
	return result.data;
}

/** Read and check a JSON request body. An empty body counts as `{}`. */
export async function readJson<S extends z.ZodType>(event: RequestEvent, schema: S): Promise<z.output<S>> {
	let raw: unknown;
	try {
		const text = await event.request.text();
		raw = text.trim() === '' ? {} : JSON.parse(text);
	} catch {
		fail(400, 'invalid', 'The request body is not valid JSON.');
	}
	return parse(schema, raw);
}

/** Send bytes with the given headers. */
export function bytesResponse(bytes: Uint8Array, headers: Record<string, string>): Response {
	return new Response(bytes as unknown as BodyInit, { headers: { 'content-length': String(bytes.length), ...headers } });
}
