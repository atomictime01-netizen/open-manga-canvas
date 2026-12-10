/**
 * The user's own API keys, kept in this browser only.
 *
 * "Remember on this device" stores them in localStorage; otherwise they live in sessionStorage
 * and are gone when the tab closes. They are sent to the OpenMangaCanvas server with generation
 * and story requests (BYOK_HEADER), which passes them on to the chosen service for that one
 * request and never stores them.
 */
import { BYOK_HEADER, encodeByok, type BringYourOwnKeys, type ProviderChoice, type ServiceId } from './providers';

const STORAGE_KEY = 'omc.byok.v1';

export interface StoredKeys extends BringYourOwnKeys {
	/** Keep the keys after the tab closes. */
	remember: boolean;
}

export const EMPTY_KEYS: StoredKeys = { provider: 'auto', keys: {}, remember: false };

type Listener = (value: StoredKeys) => void;
const listeners = new Set<Listener>();
let cache: StoredKeys | null = null;

function storage(kind: 'local' | 'session'): Storage | null {
	try {
		return typeof window === 'undefined' ? null : kind === 'local' ? window.localStorage : window.sessionStorage;
	} catch {
		return null;
	}
}

function parse(raw: string | null): StoredKeys | null {
	if (!raw) return null;
	try {
		const value = JSON.parse(raw) as Partial<StoredKeys>;
		const keys: StoredKeys['keys'] = {};
		for (const [id, key] of Object.entries(value.keys ?? {})) {
			if (typeof key === 'string' && key.trim()) keys[id as ServiceId] = key.trim();
		}
		const provider = (typeof value.provider === 'string' ? value.provider : 'auto') as ProviderChoice;
		return { provider, keys, remember: !!value.remember };
	} catch {
		return null;
	}
}

export function loadKeys(): StoredKeys {
	if (cache) return cache;
	cache = parse(storage('session')?.getItem(STORAGE_KEY) ?? null) ?? parse(storage('local')?.getItem(STORAGE_KEY) ?? null) ?? { ...EMPTY_KEYS };
	return cache;
}

export function saveKeys(value: StoredKeys): void {
	const clean: StoredKeys = { provider: value.provider, remember: value.remember, keys: {} };
	for (const [id, key] of Object.entries(value.keys)) if (key?.trim()) clean.keys[id as ServiceId] = key.trim();
	cache = clean;
	const json = JSON.stringify(clean);
	try {
		// Keep exactly one copy: in localStorage when remembered, in sessionStorage otherwise.
		if (clean.remember) {
			storage('local')?.setItem(STORAGE_KEY, json);
			storage('session')?.removeItem(STORAGE_KEY);
		} else {
			storage('session')?.setItem(STORAGE_KEY, json);
			storage('local')?.removeItem(STORAGE_KEY);
		}
	} catch {
		// Private mode or full storage: the keys still work until the page reloads.
	}
	for (const listener of listeners) listener(clean);
}

export function clearKeys(): void {
	try {
		storage('local')?.removeItem(STORAGE_KEY);
		storage('session')?.removeItem(STORAGE_KEY);
	} catch {
		// Nothing stored.
	}
	cache = { ...EMPTY_KEYS };
	for (const listener of listeners) listener(cache);
}

export function onKeysChange(listener: Listener): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function hasAnyKey(value: StoredKeys = loadKeys()): boolean {
	return Object.values(value.keys).some(Boolean);
}

/** The header to add to a generation or story request, or none when the user has no keys. */
export function keyHeaders(): Record<string, string> {
	const value = loadKeys();
	if (!hasAnyKey(value)) return {};
	return { [BYOK_HEADER]: encodeByok({ provider: value.provider, keys: value.keys }) };
}

/** Show a key as "r8_A…9xQ" so the user can tell keys apart without exposing them. */
export function maskKey(key: string): string {
	if (key.length <= 10) return '•'.repeat(key.length);
	return `${key.slice(0, 4)}…${key.slice(-3)}`;
}
