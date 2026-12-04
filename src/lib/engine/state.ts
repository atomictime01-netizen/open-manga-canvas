import { DEFAULT_SETTINGS, HISTORY_LIMIT, PAGE_HEIGHT, PAGE_WIDTH } from './constants';
import { Emitter } from './events';
import { worldBounds } from './geometry';
import { type Layer, cloneLayer, createRoot, deserializeLayer, newUuid, serializeLayer } from './layers';
import { assignPositions, recomputeNeighbours } from './panels';
import {
	SCHEMA_VERSION,
	type Character,
	type ComicConfiguration,
	type EditorSettings,
	type GeneratedStory,
	type GenerationReceipt,
	type PageDoc,
	type PanelLayerData,
	type Rect,
	type ViewTransform,
	type WorkspaceDoc,
	type WorkspaceType
} from './types';

/** An undoable change. `execute` is also used for redo. */
export interface Command {
	readonly label: string;
	execute(state: EditorState): void;
	undo(state: EditorState): void;
}

export class History {
	undoStack: Command[] = [];
	redoStack: Command[] = [];

	push(cmd: Command): void {
		this.undoStack.push(cmd);
		if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
		this.redoStack.length = 0;
	}
	clear(): void {
		this.undoStack.length = 0;
		this.redoStack.length = 0;
	}
}

export interface PageState {
	uuid: string;
	view: ViewTransform;
	root: Layer;
	generationReceipt?: GenerationReceipt;
	generatedStory?: GeneratedStory;
	thumbnailUrl?: string;
	galleryPublishUrl?: string;
	galleryPublishUpdatedAt?: string;
	/** Runtime only. */
	history: History;
	/** Runtime only: the thumbnail needs re-rendering. */
	thumbDirty: boolean;
}

const defaultView = (): ViewTransform => ({ x: 0, y: 0, zoom: 1 });
const cleanView = (v: Partial<ViewTransform> | undefined): ViewTransform => ({
	x: Number.isFinite(v?.x) ? (v!.x as number) : 0,
	y: Number.isFinite(v?.y) ? (v!.y as number) : 0,
	zoom: Number.isFinite(v?.zoom) && (v!.zoom as number) > 0 ? (v!.zoom as number) : 1
});

function newPage(root?: Layer): PageState {
	return {
		uuid: newUuid(),
		view: defaultView(),
		root: root ?? createRoot(),
		history: new History(),
		thumbDirty: true
	};
}

/** A new, empty workspace document. */
export function emptyWorkspace(type: WorkspaceType): WorkspaceDoc {
	const root = serializeLayer(createRoot());
	if (type === 'INFINITE') {
		return { schemaVersion: SCHEMA_VERSION, type, viewTransform: defaultView(), rootLayer: root, pages: [] };
	}
	return {
		schemaVersion: SCHEMA_VERSION,
		type: 'COMIC',
		viewTransform: defaultView(),
		rootLayer: root,
		pages: [{ uuid: newUuid(), viewTransform: defaultView(), rootLayer: root }],
		comicConfiguration: { width: PAGE_WIDTH, height: PAGE_HEIGHT, readingOrder: 'LEFT_TO_RIGHT' },
		lastPage: 0,
		characters: []
	};
}

/**
 * The document being edited, the selection, settings and undo history.
 * Comics keep one undo history per page; the infinite canvas has a single one.
 */
export class EditorState {
	type: WorkspaceType = 'COMIC';
	pages: PageState[] = [];
	pageIndex = 0;
	config: ComicConfiguration = { width: PAGE_WIDTH, height: PAGE_HEIGHT, readingOrder: 'LEFT_TO_RIGHT' };
	characters: Character[] = [];
	storyReferenceLimit?: number;
	comicPresetId?: string;

	selectedId: string | null = null;
	/** Marquee from the Select tool, in world units. */
	marquee: Rect | null = null;
	settings: EditorSettings = { ...DEFAULT_SETTINGS };
	/** True when there are changes that have not been saved. */
	dirty = false;
	/** Bumped on every change; lets savers and thumbnailers know something moved. */
	revision = 0;

	readonly emitter: Emitter;

	constructor(emitter: Emitter = new Emitter()) {
		this.emitter = emitter;
		this.pages = [newPage()];
	}

	/* ----- current page ----- */

	get page(): PageState {
		return this.pages[this.pageIndex];
	}
	get root(): Layer {
		return this.page.root;
	}
	get view(): ViewTransform {
		return this.page.view;
	}
	set view(v: ViewTransform) {
		this.page.view = v;
	}
	get history(): History {
		return this.page.history;
	}
	get isComic(): boolean {
		return this.type === 'COMIC';
	}

	/** The page rectangle for comics, or the bounds of all content on an infinite canvas. */
	contentBounds(): Rect {
		if (this.isComic) return { x: 0, y: 0, width: this.config.width, height: this.config.height };
		const layers = this.root.children;
		if (!layers.length) return { x: 0, y: 0, width: 1024, height: 1024 };
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		for (const l of layers) {
			const b = worldBounds(l);
			minX = Math.min(minX, b.x);
			minY = Math.min(minY, b.y);
			maxX = Math.max(maxX, b.x + b.width);
			maxY = Math.max(maxY, b.y + b.height);
		}
		return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
	}

	/* ----- lookups ----- */

	find(id: string | null | undefined): Layer | null {
		if (!id) return null;
		return this.root.find(id);
	}
	get selected(): Layer | null {
		return this.find(this.selectedId);
	}
	/** Every layer on the current page except the root. */
	layers(): Layer[] {
		const out: Layer[] = [];
		for (const l of this.root.walk()) if (l !== this.root) out.push(l);
		return out;
	}
	panels(root: Layer = this.root): Layer<PanelLayerData>[] {
		const out: Layer<PanelLayerData>[] = [];
		for (const l of root.walk()) if (l.isPanel()) out.push(l);
		return out;
	}

	/* ----- selection ----- */

	select(id: string | null): void {
		if (id === this.selectedId) return;
		const prev = this.selectedId;
		this.selectedId = id && this.find(id) ? id : null;
		if (prev) this.emitter.emit('UNSELECTED_LAYER', { id: prev });
		if (!this.selectedId) this.emitter.emit('HIDE_LAYER_OPTIONS');
	}

	/* ----- commands ----- */

	execute(cmd: Command): void {
		cmd.execute(this);
		this.history.push(cmd);
		this.changed();
	}

	/** Records a command whose effect has already been applied (for example at the end of a drag). */
	record(cmd: Command): void {
		this.history.push(cmd);
		this.changed();
	}

	undo(): boolean {
		const cmd = this.history.undoStack.pop();
		if (!cmd) return false;
		cmd.undo(this);
		this.history.redoStack.push(cmd);
		this.changed();
		return true;
	}

	redo(): boolean {
		const cmd = this.history.redoStack.pop();
		if (!cmd) return false;
		cmd.execute(this);
		this.history.undoStack.push(cmd);
		this.changed();
		return true;
	}

	get canUndo(): boolean {
		return this.history.undoStack.length > 0;
	}
	get canRedo(): boolean {
		return this.history.redoStack.length > 0;
	}

	/** Call after any change to the document that is not a command (settings in the sidebar, page edits). */
	changed(): void {
		this.dirty = true;
		this.revision++;
		this.page.thumbDirty = true;
		if (this.selectedId && !this.find(this.selectedId)) {
			this.selectedId = null;
			this.emitter.emit('HIDE_LAYER_OPTIONS');
		}
		this.emitter.emit('HISTORY_CHANGED');
		this.emitter.emit('LAYERS_CHANGED');
		this.emitter.emit('DOCUMENT_CHANGED');
	}

	/** Rebuilds neighbour lists for the current page from geometry. */
	refreshNeighbours(): void {
		recomputeNeighbours(this.panels());
	}

	/** Renumbers reading order on the current page. */
	renumberPanels(includeExcluded = false): void {
		assignPositions(this.panels(), this.config.readingOrder, includeExcluded);
	}

	/* ----- pages ----- */

	setPage(index: number): void {
		if (index < 0 || index >= this.pages.length || index === this.pageIndex) return;
		this.select(null);
		this.marquee = null;
		const from = this.pageIndex;
		this.pageIndex = index;
		this.emitter.emit('CHANGED_PAGE', { from, to: index });
		this.emitter.emit('HISTORY_CHANGED');
		this.emitter.emit('LAYERS_CHANGED');
		this.emitter.emit('VIEW_CHANGED');
	}

	/** Adds an empty page after `afterIndex` (default: at the end) and switches to it. */
	addPage(afterIndex: number = this.pages.length - 1): PageState {
		const page = newPage();
		page.view = { ...this.view };
		const at = Math.max(0, Math.min(afterIndex + 1, this.pages.length));
		this.pages.splice(at, 0, page);
		this.dirty = true;
		this.revision++;
		this.emitter.emit('ADDED_PAGE', { index: at });
		this.emitter.emit('PAGES_CHANGED');
		this.setPage(at);
		this.emitter.emit('DOCUMENT_CHANGED');
		return page;
	}

	duplicatePage(index: number = this.pageIndex): PageState | null {
		const src = this.pages[index];
		if (!src) return null;
		const page = newPage(cloneLayer(src.root, false));
		page.view = { ...src.view };
		page.generatedStory = src.generatedStory ? JSON.parse(JSON.stringify(src.generatedStory)) : undefined;
		this.pages.splice(index + 1, 0, page);
		this.dirty = true;
		this.revision++;
		this.emitter.emit('ADDED_PAGE', { index: index + 1, duplicate: true });
		this.emitter.emit('PAGES_CHANGED');
		this.setPage(index + 1);
		this.emitter.emit('DOCUMENT_CHANGED');
		return page;
	}

	removePage(index: number = this.pageIndex): boolean {
		if (this.pages.length <= 1 || !this.pages[index]) return false;
		this.select(null);
		this.pages.splice(index, 1);
		if (this.pageIndex > index || this.pageIndex >= this.pages.length) this.pageIndex = Math.max(0, this.pageIndex - 1);
		this.dirty = true;
		this.revision++;
		this.emitter.emit('REMOVED_PAGE', { index });
		this.emitter.emit('PAGES_CHANGED');
		this.emitter.emit('CHANGED_PAGE', { from: index, to: this.pageIndex });
		this.emitter.emit('HISTORY_CHANGED');
		this.emitter.emit('LAYERS_CHANGED');
		this.emitter.emit('VIEW_CHANGED');
		this.emitter.emit('DOCUMENT_CHANGED');
		return true;
	}

	movePage(from: number, to: number): void {
		if (from === to || !this.pages[from] || to < 0 || to >= this.pages.length) return;
		const current = this.page;
		const [p] = this.pages.splice(from, 1);
		this.pages.splice(to, 0, p);
		this.pageIndex = this.pages.indexOf(current);
		this.dirty = true;
		this.revision++;
		this.emitter.emit('PAGES_CHANGED');
		this.emitter.emit('DOCUMENT_CHANGED');
	}

	/* ----- load / save ----- */

	static fromDoc(doc: WorkspaceDoc, emitter?: Emitter): EditorState {
		const s = new EditorState(emitter);
		s.load(doc);
		return s;
	}

	load(doc: WorkspaceDoc): void {
		// Anything that is not exactly COMIC loads as an infinite canvas.
		this.type = doc?.type === 'COMIC' ? 'COMIC' : 'INFINITE';
		this.selectedId = null;
		this.marquee = null;
		this.characters = Array.isArray(doc?.characters) ? JSON.parse(JSON.stringify(doc.characters)) : [];
		this.storyReferenceLimit =
			Number.isSafeInteger(doc?.storyReferenceLimit) && (doc.storyReferenceLimit as number) >= 1
				? doc.storyReferenceLimit
				: undefined;
		this.comicPresetId = typeof doc?.comicPresetId === 'string' ? doc.comicPresetId : undefined;

		const fixRoot = (root: Layer): Layer => {
			root.id = 'root';
			return root;
		};

		if (this.type === 'COMIC') {
			const c = doc.comicConfiguration;
			this.config = {
				width: Number.isFinite(c?.width) && c!.width > 0 ? c!.width : PAGE_WIDTH,
				height: Number.isFinite(c?.height) && c!.height > 0 ? c!.height : PAGE_HEIGHT,
				readingOrder: c?.readingOrder === 'RIGHT_TO_LEFT' ? 'RIGHT_TO_LEFT' : 'LEFT_TO_RIGHT'
			};
			const pageDocs: PageDoc[] = Array.isArray(doc.pages) && doc.pages.length
				? doc.pages
				: [{ uuid: newUuid(), viewTransform: doc.viewTransform, rootLayer: doc.rootLayer }];
			this.pages = pageDocs.map((p) => ({
				uuid: typeof p.uuid === 'string' && p.uuid ? p.uuid : newUuid(),
				view: cleanView(p.viewTransform),
				root: fixRoot(deserializeLayer(p.rootLayer)),
				generationReceipt: p.generationReceipt,
				generatedStory: p.generatedStory,
				thumbnailUrl: p.thumbnailUrl,
				galleryPublishUrl: p.galleryPublishUrl,
				galleryPublishUpdatedAt: p.galleryPublishUpdatedAt,
				history: new History(),
				thumbDirty: !p.thumbnailUrl
			}));
			const last = Number.isInteger(doc.lastPage) ? (doc.lastPage as number) : 0;
			this.pageIndex = Math.max(0, Math.min(last, this.pages.length - 1));
		} else {
			const page = newPage(fixRoot(deserializeLayer(doc?.rootLayer)));
			page.view = cleanView(doc?.viewTransform);
			this.pages = [page];
			this.pageIndex = 0;
		}
		for (const p of this.pages) recomputeNeighbours(this.panels(p.root));
		this.dirty = false;
		this.revision++;
		this.emitter.emit('PAGES_CHANGED');
		this.emitter.emit('CHANGED_PAGE', { from: -1, to: this.pageIndex });
		this.emitter.emit('HISTORY_CHANGED');
		this.emitter.emit('LAYERS_CHANGED');
		this.emitter.emit('VIEW_CHANGED');
	}

	toDoc(): WorkspaceDoc {
		const current = this.page;
		if (this.type !== 'COMIC') {
			return {
				schemaVersion: SCHEMA_VERSION,
				type: 'INFINITE',
				viewTransform: { ...current.view },
				rootLayer: serializeLayer(current.root),
				pages: []
			};
		}
		const doc: WorkspaceDoc = {
			schemaVersion: SCHEMA_VERSION,
			type: 'COMIC',
			viewTransform: { ...current.view },
			rootLayer: serializeLayer(current.root),
			pages: this.pages.map((p) => {
				const out: PageDoc = { uuid: p.uuid, viewTransform: { ...p.view }, rootLayer: serializeLayer(p.root) };
				if (p.generationReceipt) out.generationReceipt = p.generationReceipt;
				if (p.generatedStory) out.generatedStory = p.generatedStory;
				if (p.thumbnailUrl) out.thumbnailUrl = p.thumbnailUrl;
				if (p.galleryPublishUrl) out.galleryPublishUrl = p.galleryPublishUrl;
				if (p.galleryPublishUpdatedAt) out.galleryPublishUpdatedAt = p.galleryPublishUpdatedAt;
				return out;
			}),
			comicConfiguration: { ...this.config },
			lastPage: this.pageIndex,
			characters: JSON.parse(JSON.stringify(this.characters))
		};
		if (this.storyReferenceLimit !== undefined) doc.storyReferenceLimit = this.storyReferenceLimit;
		if (this.comicPresetId !== undefined) doc.comicPresetId = this.comicPresetId;
		return doc;
	}

	/** Every image id referenced anywhere in the document (optionally one page only). */
	imageIds(pageIndex?: number): Set<string> {
		const ids = new Set<string>();
		const pages = pageIndex === undefined ? this.pages : [this.pages[pageIndex]];
		for (const p of pages) {
			if (!p) continue;
			for (const l of p.root.walk()) if (l.isImage()) for (const id of l.data.variations) ids.add(id);
		}
		for (const c of this.characters) for (const id of c.imageIds) ids.add(id);
		return ids;
	}
}
