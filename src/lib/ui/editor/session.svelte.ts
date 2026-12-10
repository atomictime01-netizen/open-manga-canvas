/**
 * One editor session: the engine objects plus reactive mirrors of the engine state that Svelte
 * components can read. The engine itself is plain TypeScript and not reactive, so components read
 * engine values through `session.read(...)` or the getters below, which re-run whenever the engine
 * reports a change.
 *
 * Usage in a component:
 *   const session = getEditorSession();
 *   const layer = $derived(session.selected);                    // re-evaluates on every engine change
 *   const zoomPct = $derived(Math.round(session.zoom * 100));
 *   const layers = $derived(session.read(() => session.editor.state.root.children));
 */
import { getContext, setContext } from 'svelte';
import type {
	ComicPreset,
	CreditsResponse,
	ModelInfo,
	ModelsResponse,
	WorkspaceRecord
} from '../../api/contract';
import { loadKeys, type StoredKeys } from '../../api/byok';
import { api } from '../../api/client';
import { ROUTES } from '../../api/contract';
import { routeFor, type ProviderStatusResponse, type Route, type Workflow } from '../../api/providers';
import { WorkspaceSaver, type SaveStatus } from '../../api/save';
import { Editor } from '../../engine/Editor';
import { GenerationManager, type JobInfo, type PromptParams } from '../../engine/actions';
import type { Notice } from '../../engine/events';
import { ImageRepo } from '../../engine/image';
import type { Layer } from '../../engine/layers';
import type { Character, Rect, Tool } from '../../engine/types';
import { getFaceDetector } from '../../ml/face';

export type RightTab = 'prompt' | 'page' | 'layouts' | 'layer';
export type EditorDialog = null | 'export' | 'conflict' | 'help' | 'settings' | 'confirm' | 'keys';

export interface Toast extends Notice {
	id: number;
}

export interface ConfirmRequest {
	title: string;
	message: string;
	confirmLabel: string;
	danger?: boolean;
	onConfirm: () => void;
}

export interface EditorSessionInit {
	workspace: WorkspaceRecord;
	credits: number;
	models: ModelsResponse;
	presets: ComicPreset[];
	/** The user's saved character library (the document keeps its own copy of the ones in use). */
	characters: Character[];
}

const KEY = Symbol('openmangacanvas-editor-session');

export class EditorSession {
	readonly workspaceId: string;
	readonly images: ImageRepo;
	readonly editor: Editor;
	readonly manager: GenerationManager;
	readonly saver: WorkspaceSaver;
	readonly models: ModelsResponse;

	/** Bumps on every engine change. Reading it makes a derived value follow the engine. */
	version = $state(0);
	/** Bumps when the view pans or zooms (floating menus re-place themselves on this). */
	viewVersion = $state(0);

	selectedId = $state<string | null>(null);
	tool = $state<Tool>('MOVE');
	zoom = $state(1);
	pageIndex = $state(0);
	pageCount = $state(1);
	canUndo = $state(false);
	canRedo = $state(false);
	brushSize = $state(20);
	marquee = $state<Rect | null>(null);
	previewPresetId = $state<number | null>(null);

	name = $state('');
	saveStatus = $state<SaveStatus>('saved');
	saveDetail = $state('');
	credits = $state(0);
	jobs = $state<JobInfo[]>([]);

	rightTab = $state<RightTab>('prompt');
	dialog = $state<EditorDialog>(null);
	confirmRequest = $state<ConfirmRequest | null>(null);
	contextMenu = $state<{ id: string; x: number; y: number } | null>(null);
	toasts = $state<Toast[]>([]);
	/** Set when the user should type into the text box of the selected text layer. */
	focusTextRequest = $state(0);

	/** What the server can draw with, and the user's own keys (from this browser). */
	providerStatus = $state<ProviderStatusResponse | null>(null);
	keys = $state<StoredKeys>(loadKeys());

	presets = $state<ComicPreset[]>([]);
	libraryCharacters = $state<Character[]>([]);

	/** The prompt panel's settings, shared by every "generate" button. */
	prompt = $state<PromptParams>({
		model: '',
		prompt: '',
		negativePrompt: '',
		steps: 28,
		guidance: 6,
		seed: -1,
		count: 1,
		loras: [],
		referenceImageIds: [],
		qualityTags: true
	});

	private unsubs: (() => void)[] = [];
	private toastId = 0;

	constructor(init: EditorSessionInit) {
		this.workspaceId = init.workspace.id;
		this.models = init.models;
		this.name = init.workspace.name;
		this.credits = init.credits;
		this.presets = init.presets;
		this.libraryCharacters = init.characters;

		this.images = new ImageRepo();
		this.editor = new Editor({ images: this.images, faces: getFaceDetector() });
		this.editor.load(init.workspace.document);

		const model = this.modelInfo(init.models.defaultModel) ?? init.models.models[0];
		if (model) this.applyModelDefaults(model);

		this.manager = new GenerationManager(this.editor, {
			workspaceId: this.workspaceId,
			models: init.models,
			onCreditsChanged: () => void this.refreshCredits()
		});
		this.saver = new WorkspaceSaver(this.editor, {
			workspaceId: this.workspaceId,
			updatedAt: init.workspace.updatedAt,
			name: init.workspace.name,
			onStatus: (status, detail) => {
				this.saveStatus = status;
				this.saveDetail = detail ?? '';
				if (status === 'conflict') this.dialog = 'conflict';
			}
		});
		this.sync();
		void this.loadProviderStatus();
	}

	async loadProviderStatus(): Promise<void> {
		try {
			this.providerStatus = await api.providerStatus();
		} catch {
			// Older server without the route: the editor works as before.
		}
	}

	/** The API keys dialog saved: pick up the new keys. */
	keysChanged(): void {
		this.keys = loadKeys();
	}

	/** Who will draw a workflow with the current keys, or null before the server has answered. */
	routeFor(workflow: Workflow): Route | { error: string } | null {
		if (!this.providerStatus) return null;
		return routeFor(workflow, { provider: this.keys.provider, keys: this.keys.keys }, this.providerStatus);
	}

	get isComic(): boolean {
		return this.editor.state.isComic;
	}

	/** Runs `fn` so that the caller re-evaluates whenever the engine changes. */
	read<T>(fn: () => T): T {
		void this.version;
		return fn();
	}

	/** The selected layer. Reactive. */
	get selected(): Layer | null {
		void this.version;
		void this.selectedId;
		return this.editor.state.selected;
	}

	modelInfo(id: string): ModelInfo | undefined {
		return this.models.models.find((m) => m.id === id);
	}

	/** Switches the prompt panel to a model and takes that model's default steps and guidance. */
	applyModelDefaults(model: ModelInfo): void {
		this.prompt.model = model.id;
		this.prompt.steps = model.defaultSteps;
		this.prompt.guidance = model.defaultGuidance;
		if (!model.supportsLoras) this.prompt.loras = [];
		if (!model.supportsNegativePrompt) this.prompt.negativePrompt = '';
		if (this.prompt.referenceImageIds.length > model.referenceLimit) {
			this.prompt.referenceImageIds = this.prompt.referenceImageIds.slice(0, model.referenceLimit);
		}
	}

	/** Starts the engine on a canvas and wires engine events to the reactive mirrors. */
	mount(canvas: HTMLCanvasElement): void {
		const e = this.editor;
		e.attach(canvas);
		const on = (event: Parameters<Editor['on']>[0], fn: (payload?: any) => void) => this.unsubs.push(e.on(event, fn));

		on('*', () => this.sync());
		on('VIEW_CHANGED', () => {
			this.zoom = e.zoom;
			this.viewVersion++;
		});
		// Tab switching is driven by engine events (spec section 7).
		on('SHOW_LAYER_OPTIONS', () => (this.rightTab = 'layer'));
		on('CLICKED_NOTHING', () => {
			this.contextMenu = null;
			if (this.rightTab === 'layer') this.rightTab = 'prompt';
		});
		on('HIDE_LAYER_OPTIONS', () => {
			if (this.rightTab === 'layer') this.rightTab = 'prompt';
		});
		on('ADDED_PAGE', () => (this.rightTab = 'layouts'));
		on('ACCEPTED_PANEL_PRESET', () => (this.rightTab = 'page'));
		on('SHOW_LAYER_CONTEXT_MENU', (p) => (this.contextMenu = p));
		on('EDIT_LAYER', (p) => {
			if (p?.focusText) {
				this.rightTab = 'layer';
				this.focusTextRequest++;
			}
		});
		on('NOTICE', (n: Notice) => this.toast(n.kind, n.message));
		on('GENERATION_CHANGED', () => (this.jobs = [...this.manager.jobs]));
		on('SHORTCUT', (p) => {
			if (p?.name === 'save') void this.saver.saveNow();
		});
		this.saver.start();
		this.sync();
		// Work that never reached the server (a crash or a closed tab) is kept on this device.
		void this.saver.restoreDraft().then((restored) => {
			if (restored) this.toast('info', 'Unsaved changes from your last visit were restored.');
		});
	}

	destroy(): void {
		for (const u of this.unsubs.splice(0)) u();
		this.saver.stop();
		this.editor.destroy();
	}

	private sync(): void {
		const s = this.editor.state;
		this.version++;
		this.selectedId = s.selectedId;
		this.tool = this.editor.tool;
		this.zoom = this.editor.zoom;
		this.pageIndex = s.pageIndex;
		this.pageCount = s.pages.length;
		this.canUndo = s.canUndo;
		this.canRedo = s.canRedo;
		this.brushSize = s.settings.brushSize;
		this.marquee = s.marquee;
		this.previewPresetId = this.editor.previewPresetId;
	}

	toast(kind: Notice['kind'], message: string, ms = kind === 'error' ? 7000 : 3500): void {
		const id = ++this.toastId;
		this.toasts = [...this.toasts, { id, kind, message }];
		setTimeout(() => this.dismissToast(id), ms);
	}
	dismissToast(id: number): void {
		this.toasts = this.toasts.filter((t) => t.id !== id);
	}

	/** Asks the user to confirm something destructive. */
	confirm(request: ConfirmRequest): void {
		this.confirmRequest = request;
		this.dialog = 'confirm';
	}

	async refreshCredits(): Promise<void> {
		try {
			const res = await fetch(ROUTES.credits);
			if (!res.ok) return;
			const body = (await res.json()) as CreditsResponse;
			this.credits = body.balance;
		} catch {
			// Offline: keep the last known balance.
		}
	}
}

export function setEditorSession(session: EditorSession): EditorSession {
	setContext(KEY, session);
	return session;
}

export function getEditorSession(): EditorSession {
	const s = getContext<EditorSession | undefined>(KEY);
	if (!s) throw new Error('Editor session is not set. Wrap the component in the editor page.');
	return s;
}
