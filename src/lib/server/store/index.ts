/**
 * The local file store.
 *
 * Layout under the data folder (`.data/` by default, OMC_DATA_DIR to move it):
 *
 *   users.json  sessions.json  login_codes.json  workspaces.json  images.json
 *   ledger.json  jobs.json  characters.json  presets.json  prompts.json
 *   workspaces/<id>.json     one document per workspace
 *   images/<id>.<ext>        image bytes
 *   secret.key               signing secret, created on first use when OMC_SECRET is unset
 *
 * Only the repository modules next to this folder touch the store: auth.ts (users, sessions,
 * login codes), workspaces.ts, images.ts, credits.ts, jobs.ts and library.ts. Routes call
 * those modules and never see a collection. To move to Postgres and object storage, keep the
 * exported functions of those modules and replace their bodies. Table mapping:
 *
 *   users.json        -> users            (plan lives here until there is a subscriptions table)
 *   sessions.json     -> sessions         (id is a SHA-256 of the cookie value)
 *   login_codes.json  -> login_codes
 *   workspaces.json   -> workspaces       (document JSON column = workspaces/<id>.json,
 *                                          updated_at, thumbnail image id)
 *   images.json       -> images           (owner, storage key, generation parameters);
 *                                          images/<id>.<ext> -> object storage
 *   ledger.json       -> credit_ledger
 *   jobs.json         -> generation_jobs
 *   characters.json   -> characters
 *   presets.json      -> comic_presets
 *   prompts.json      -> saved_prompts
 *   (models.ts)       -> loras            (the LoRA list is a constant for now)
 *
 * `Collection.mutate` stands in for a transaction: it runs one change at a time per collection.
 */
import path from 'node:path';
import type { Character, LoraRef, WorkspaceDoc, WorkspaceType } from '../../engine/types';
import type { GeneratedImage, JobStatus, SessionUser } from '../../api/contract';
import { dataDir } from '../env';
import { Collection, readFileOrNull, removeFile, writeFileAtomic } from './files';

export interface UserRecord extends SessionUser {
	createdAt: string;
}

export interface SessionRecord {
	/** SHA-256 of the cookie value, so the file does not hold usable session ids. */
	id: string;
	userId: string;
	createdAt: string;
	expiresAt: string;
}

export interface LoginCodeRecord {
	/** The normalised email address. */
	id: string;
	codeHash: string | null;
	expiresAt: string;
	attempts: number;
	/** Times (ms) at which codes were requested, for rate limiting. */
	requests: number[];
}

export interface WorkspaceMeta {
	id: string;
	ownerId: string;
	name: string;
	type: WorkspaceType;
	createdAt: string;
	updatedAt: string;
	thumbnailImageId: string | null;
	pageCount: number;
	/** The `clientId` of the last save, when the client sent one. */
	savedBy?: string;
}

export type ImageKind = 'upload' | 'generated' | 'thumbnail';

export interface ImageRecord {
	id: string;
	ownerId: string;
	kind: ImageKind;
	mime: string;
	ext: string;
	width: number;
	height: number;
	bytes: number;
	createdAt: string;
	prompt: string | null;
	model: string | null;
	seed: number | null;
	workspaceId: string | null;
	jobId: string | null;
}

export interface LedgerRecord {
	id: string;
	userId: string;
	at: string;
	/** Negative for a charge, positive for a grant, purchase or refund. */
	amount: number;
	kind: 'grant' | 'debit' | 'refund' | 'purchase';
	description: string;
	status: 'pending' | 'settled' | 'refunded';
	/** For a refund row: the debit it reverses. */
	refId?: string;
}

export interface JobRecord {
	/** Same value as the ledger row that paid for the job. */
	id: string;
	userId: string;
	op: string;
	model: string;
	prompt: string;
	workspaceId: string | null;
	cost: number;
	status: JobStatus;
	createdAt: string;
	updatedAt: string;
	images?: GeneratedImage[];
	error?: string;
	code?: string;
	refunded?: boolean;
}

export interface CharacterRecord extends Character {
	ownerId: string;
	createdAt: string;
}

export interface PresetRecord {
	id: string;
	ownerId: string;
	name: string;
	basePrompt: string;
	tags: string;
	negativePrompt: string;
	model: string;
	loras: LoraRef[];
	createdAt: string;
}

export interface PromptRecord {
	id: string;
	ownerId: string;
	name: string;
	prompt: string;
	negativePrompt: string;
	createdAt: string;
}

export interface Store {
	readonly dir: string;
	readonly users: Collection<UserRecord>;
	readonly sessions: Collection<SessionRecord>;
	readonly loginCodes: Collection<LoginCodeRecord>;
	readonly workspaces: Collection<WorkspaceMeta>;
	readonly images: Collection<ImageRecord>;
	readonly ledger: Collection<LedgerRecord>;
	readonly jobs: Collection<JobRecord>;
	readonly characters: Collection<CharacterRecord>;
	readonly presets: Collection<PresetRecord>;
	readonly prompts: Collection<PromptRecord>;
	readDocument(id: string): Promise<WorkspaceDoc | null>;
	writeDocument(id: string, doc: WorkspaceDoc): Promise<void>;
	deleteDocument(id: string): Promise<void>;
	readImageBytes(image: Pick<ImageRecord, 'id' | 'ext'>): Promise<Buffer | null>;
	writeImageBytes(image: Pick<ImageRecord, 'id' | 'ext'>, bytes: Uint8Array): Promise<void>;
	deleteImageBytes(image: Pick<ImageRecord, 'id' | 'ext'>): Promise<void>;
}

/** Ids become file names, so only plain id characters are allowed. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;

export function isSafeId(id: unknown): id is string {
	return typeof id === 'string' && SAFE_ID.test(id);
}

function createStore(dir: string): Store {
	const collection = <T extends { id: string }>(name: string) =>
		new Collection<T>(path.join(dir, `${name}.json`));
	const docFile = (id: string) => {
		if (!isSafeId(id)) throw new Error('Unsafe workspace id');
		return path.join(dir, 'workspaces', `${id}.json`);
	};
	const imageFile = (image: Pick<ImageRecord, 'id' | 'ext'>) => {
		if (!isSafeId(image.id) || !/^[a-z0-9]{1,5}$/.test(image.ext)) throw new Error('Unsafe image id');
		return path.join(dir, 'images', `${image.id}.${image.ext}`);
	};

	return {
		dir,
		users: collection('users'),
		sessions: collection('sessions'),
		loginCodes: collection('login_codes'),
		workspaces: collection('workspaces'),
		images: collection('images'),
		ledger: collection('ledger'),
		jobs: collection('jobs'),
		characters: collection('characters'),
		presets: collection('presets'),
		prompts: collection('prompts'),
		async readDocument(id) {
			const raw = await readFileOrNull(docFile(id));
			return raw ? (JSON.parse(raw.toString('utf8')) as WorkspaceDoc) : null;
		},
		writeDocument: (id, doc) => writeFileAtomic(docFile(id), JSON.stringify(doc)),
		deleteDocument: (id) => removeFile(docFile(id)),
		readImageBytes: (image) => readFileOrNull(imageFile(image)),
		writeImageBytes: (image, bytes) => writeFileAtomic(imageFile(image), bytes),
		deleteImageBytes: (image) => removeFile(imageFile(image))
	};
}

let current: Store | null = null;

/** The store for the configured data folder. A new folder (as in tests) gets a new store. */
export function getStore(): Store {
	const dir = dataDir();
	if (!current || current.dir !== dir) current = createStore(dir);
	return current;
}

export function newId(): string {
	return crypto.randomUUID();
}

/**
 * An ISO time that is later than `previous`, even when the clock has not moved since then.
 * Used for `updatedAt`, which clients compare to detect a newer copy.
 */
export function nextTimestamp(previous?: string | null): string {
	const now = Date.now();
	const before = previous ? Date.parse(previous) : NaN;
	return new Date(Number.isFinite(before) && before >= now ? before + 1 : now).toISOString();
}
