/**
 * Test support only: never imported by the application.
 * Gives every test its own empty data folder under the system temp folder, so tests can
 * never read or write the real `.data/`.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach } from 'vitest';

/** Call at the top of a test file (or inside a `describe`). */
export function useTempDataDir(): void {
	let dir = '';
	let previous: string | undefined;

	beforeEach(async () => {
		previous = process.env.OMC_DATA_DIR;
		dir = await mkdtemp(path.join(os.tmpdir(), 'openmangacanvas-test-'));
		process.env.OMC_DATA_DIR = dir;
	});

	afterEach(async () => {
		if (previous === undefined) delete process.env.OMC_DATA_DIR;
		else process.env.OMC_DATA_DIR = previous;
		await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
	});
}
