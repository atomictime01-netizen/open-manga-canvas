/**
 * Server configuration. Everything is read from process.env at call time, so tests can change
 * a value between cases. A `.env` file in the project folder is loaded once (it never overrides
 * a variable that is already set).
 */
import path from 'node:path';

let dotEnvLoaded = false;

function loadDotEnv(): void {
	if (dotEnvLoaded) return;
	dotEnvLoaded = true;
	if (process.env.VITEST) return;
	try {
		process.loadEnvFile(path.resolve(process.cwd(), '.env'));
	} catch {
		// No .env file: every setting has a working default.
	}
}

/** A setting, or undefined when it is unset or empty. */
export function env(name: string): string | undefined {
	loadDotEnv();
	const value = process.env[name];
	return value === undefined || value.trim() === '' ? undefined : value.trim();
}

export function envFlag(name: string): boolean {
	const value = env(name);
	return value === '1' || value === 'true';
}

export function envNumber(name: string, fallback: number): number {
	const value = Number(env(name));
	return Number.isFinite(value) ? value : fallback;
}

export function isProduction(): boolean {
	return env('NODE_ENV') === 'production';
}

/** Folder holding the file store. */
export function dataDir(): string {
	const configured = env('OMC_DATA_DIR');
	if (!configured && process.env.VITEST) {
		throw new Error('Tests must set OMC_DATA_DIR to a temporary folder.');
	}
	return path.resolve(configured ?? path.join(process.cwd(), '.data'));
}
