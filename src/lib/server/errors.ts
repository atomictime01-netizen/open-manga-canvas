import type { ApiError } from '../api/contract';

/**
 * An error that maps to one HTTP reply. Thrown anywhere in the server code and turned into a
 * JSON `ApiError` body by the route wrapper in ./http.
 */
export class ApiFailure extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string,
		/** Extra fields merged into the reply body. */
		readonly extra: Record<string, unknown> = {}
	) {
		super(message);
		this.name = 'ApiFailure';
	}

	body(): ApiError & Record<string, unknown> {
		return { ...this.extra, error: this.message, code: this.code };
	}
}

export function fail(
	status: number,
	code: string,
	message: string,
	extra?: Record<string, unknown>
): never {
	throw new ApiFailure(status, code, message, extra);
}

export function notFound(what = 'Not found'): never {
	throw new ApiFailure(404, 'not_found', what);
}

export function invalid(message: string): never {
	throw new ApiFailure(400, 'invalid', message);
}
