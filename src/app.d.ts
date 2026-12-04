// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { SessionUser } from './lib/api/contract';

declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			/** The signed-in user, resolved from the session cookie in hooks.server.ts. */
			user: SessionUser | null;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
