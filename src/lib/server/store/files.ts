/**
 * File primitives for the local store: an async lock, atomic writes and a JSON collection.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

/** Runs tasks one after another, in the order they were queued. */
export class Mutex {
	private tail: Promise<unknown> = Promise.resolve();

	run<T>(task: () => T | Promise<T>): Promise<T> {
		const result = this.tail.then(() => task());
		this.tail = result.catch(() => undefined);
		return result;
	}
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Write to a temporary file next to the target, then rename over it, so a reader or a crash
 * never sees a half-written file. Windows can refuse the rename for a moment while a virus
 * scanner or sync client holds the target open, so the rename is retried.
 */
export async function writeFileAtomic(file: string, data: string | Uint8Array): Promise<void> {
	await fs.mkdir(path.dirname(file), { recursive: true });
	const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
	await fs.writeFile(temp, data);
	let lastError: unknown;
	for (let attempt = 0; attempt < 6; attempt++) {
		try {
			await fs.rename(temp, file);
			return;
		} catch (error) {
			lastError = error;
			const code = (error as NodeJS.ErrnoException).code;
			if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') break;
			await sleep(15 * (attempt + 1));
		}
	}
	await fs.rm(temp, { force: true });
	throw lastError;
}

/** Read a file, or return null when it does not exist. */
export async function readFileOrNull(file: string): Promise<Buffer | null> {
	try {
		return await fs.readFile(file);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
		throw error;
	}
}

export async function removeFile(file: string): Promise<void> {
	await fs.rm(file, { force: true });
}

interface CollectionFile<T> {
	version: 1;
	items: T[];
}

/**
 * A set of records with string ids, kept in one JSON file and mirrored in memory.
 * Reads return copies. Every change goes through `mutate`, which runs changes one at a time
 * and writes the file before it resolves, so two requests cannot interleave a
 * read-check-write sequence or corrupt the file.
 */
export class Collection<T extends { id: string }> {
	private items: Map<string, T> | null = null;
	private loading: Promise<Map<string, T>> | null = null;
	private readonly lock = new Mutex();

	constructor(private readonly file: string) {}

	private load(): Promise<Map<string, T>> {
		if (this.items) return Promise.resolve(this.items);
		this.loading ??= (async () => {
			const raw = await readFileOrNull(this.file);
			const map = new Map<string, T>();
			if (raw) {
				let parsed: CollectionFile<T>;
				try {
					parsed = JSON.parse(raw.toString('utf8')) as CollectionFile<T>;
				} catch {
					throw new Error(`Store file is not valid JSON: ${this.file}`);
				}
				for (const item of parsed.items ?? []) map.set(item.id, item);
			}
			this.items = map;
			return map;
		})();
		return this.loading;
	}

	private async flush(map: Map<string, T>): Promise<void> {
		const body: CollectionFile<T> = { version: 1, items: [...map.values()] };
		await writeFileAtomic(this.file, JSON.stringify(body));
	}

	async get(id: string): Promise<T | undefined> {
		const item = (await this.load()).get(id);
		return item ? structuredClone(item) : undefined;
	}

	async filter(predicate: (item: T) => boolean): Promise<T[]> {
		const out: T[] = [];
		for (const item of (await this.load()).values()) {
			if (predicate(item)) out.push(structuredClone(item));
		}
		return out;
	}

	async find(predicate: (item: T) => boolean): Promise<T | undefined> {
		for (const item of (await this.load()).values()) {
			if (predicate(item)) return structuredClone(item);
		}
		return undefined;
	}

	/** Fold over the records without copying them. The callback must not change them. */
	async reduce<R>(fn: (acc: R, item: Readonly<T>) => R, initial: R): Promise<R> {
		let acc = initial;
		for (const item of (await this.load()).values()) acc = fn(acc, item);
		return acc;
	}

	/**
	 * Change the collection. `fn` receives the live map; throw before changing anything to
	 * abort. The file is written before the returned promise resolves.
	 */
	mutate<R>(fn: (items: Map<string, T>) => R | Promise<R>): Promise<R> {
		return this.lock.run(async () => {
			const map = await this.load();
			const result = await fn(map);
			await this.flush(map);
			return result;
		});
	}

	put(item: T): Promise<void> {
		return this.mutate((items) => {
			items.set(item.id, structuredClone(item));
		});
	}

	/** Merge `patch` into a record. Resolves to the new record, or undefined when missing. */
	update(id: string, patch: Partial<T>): Promise<T | undefined> {
		return this.mutate((items) => {
			const current = items.get(id);
			if (!current) return undefined;
			const next = { ...current, ...structuredClone(patch), id };
			items.set(id, next);
			return structuredClone(next);
		});
	}

	delete(id: string): Promise<boolean> {
		return this.mutate((items) => items.delete(id));
	}
}
