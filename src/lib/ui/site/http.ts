/**
 * Small fetch wrapper for the pages outside the editor.
 * Every failure becomes an HttpError carrying the server's ApiError code and message.
 */
import type { ApiError } from '../../api/contract';

export class HttpError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string, message: string) {
		super(message);
		this.name = 'HttpError';
		this.status = status;
		this.code = code;
	}
}

export interface SendOptions {
	/** Defaults to POST when there is a body, GET otherwise. */
	method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
	/** Sent as JSON. */
	body?: unknown;
	/** Sent as multipart form data. Takes precedence over `body`. */
	form?: FormData;
	signal?: AbortSignal;
}

const FALLBACK: Record<number, string> = {
	400: 'That request was not valid.',
	401: 'Your session has ended. Sign in again.',
	402: 'Not enough credits.',
	403: 'You are not allowed to do that.',
	404: 'That could not be found.',
	413: 'That file is too large.',
	429: 'Too many requests. Wait a moment and try again.'
};

export async function send<T = unknown>(url: string, options: SendOptions = {}): Promise<T> {
	const hasBody = options.form !== undefined || options.body !== undefined;
	const headers: Record<string, string> = { accept: 'application/json' };
	const init: RequestInit = {
		method: options.method ?? (hasBody ? 'POST' : 'GET'),
		headers,
		credentials: 'same-origin',
		signal: options.signal
	};
	if (options.form) {
		init.body = options.form;
	} else if (options.body !== undefined) {
		headers['content-type'] = 'application/json';
		init.body = JSON.stringify(options.body);
	}

	let response: Response;
	try {
		response = await fetch(url, init);
	} catch {
		throw new HttpError(0, 'network', 'Could not reach the server. Check your connection and try again.');
	}

	let data: unknown = null;
	try {
		const text = await response.text();
		data = text ? JSON.parse(text) : null;
	} catch {
		data = null;
	}

	if (!response.ok) {
		const reply = data && typeof data === 'object' ? (data as Partial<ApiError>) : {};
		const message =
			typeof reply.error === 'string' && reply.error
				? reply.error
				: (FALLBACK[response.status] ?? `The server answered with an error (${response.status}).`);
		const code = typeof reply.code === 'string' && reply.code ? reply.code : `http_${response.status}`;
		throw new HttpError(response.status, code, message);
	}
	return data as T;
}

/** Text to show a person for any thrown value. */
export function errorMessage(error: unknown, fallback = 'Something went wrong. Try again.'): string {
	if (error instanceof HttpError) return error.message;
	if (error instanceof Error && error.message) return error.message;
	return fallback;
}

/** True when the server says a feature (payments) is not set up in this build. */
export function isNotConfigured(error: unknown): boolean {
	return error instanceof HttpError && (error.status === 501 || error.code === 'not_configured');
}
