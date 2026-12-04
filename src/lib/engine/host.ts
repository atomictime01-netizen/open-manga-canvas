/**
 * Interfaces the engine depends on but does not implement. Keeping them here lets the engine,
 * the renderer, the image store and the generation actions be written and tested apart.
 */
import type { EditorEvent, Notice } from './events';
import type { Layer } from './layers';
import type { EditorState } from './state';
import type { FaceBox, Rect, Tool, Vec } from './types';

/** Anything drawImage accepts that also knows its pixel size. */
export type Bitmap = (ImageBitmap | HTMLImageElement | HTMLCanvasElement | OffscreenCanvas) & {
	width: number;
	height: number;
};

/** Read-and-cache access to image pixels by id. Implemented by ImageRepo (src/lib/engine/image/repo.ts). */
export interface ImageSource {
	/** The decoded image if it is in memory. Otherwise null, and a background load is started. */
	peek(id: string): Bitmap | null;
	/** Resolves once the image is decoded. Rejects when it cannot be fetched. */
	load(id: string): Promise<Bitmap>;
	/** 'idle' = never asked for. */
	status(id: string): 'idle' | 'loading' | 'ready' | 'error';
	/** Registers pixels under an id without a server round trip (previews, local imports). */
	put(id: string, bitmap: Bitmap): void;
	/** The original encoded bytes (PNG, JPEG or WebP). */
	blob(id: string): Promise<Blob>;
	/** Uploads pixels and returns the stored image's id and size. */
	upload(source: Blob): Promise<{ id: string; width: number; height: number }>;
	/** Drops decoded pixels for ids that are no longer needed. */
	release(ids: Iterable<string>): void;
	/** Called whenever an image finishes loading, so the canvas can repaint. */
	onLoad(listener: (id: string) => void): () => void;
}

/** Face detection, used for face-aware framing and for aiming bubble tails. */
export interface FaceDetector {
	detect(bitmap: Bitmap): Promise<FaceBox[]>;
}

/** What the renderer needs to know about the editor's transient state. */
export interface RenderOptions {
	images: ImageSource;
	/** Draw selection chrome, pose skeletons, panel numbers and status overlays. False for export. */
	showUi: boolean;
	selectedId: string | null;
	/** Screen pixels per world unit. Chrome sizes are divided by this so they stay constant on screen. */
	zoom: number;
	/** Skip drawing clipped layers inside panels (used for PSD layer export). */
	skipClipped?: boolean;
	/** Draw only the body of this one layer, without its clipped layers. */
	bodyOnly?: boolean;
	tool?: Tool;
	/** Milliseconds, for animated overlays. */
	now?: number;
}

export interface SceneOptions extends RenderOptions {
	/** CSS pixel size of the canvas. */
	width: number;
	height: number;
	dpr: number;
	/** Marquee from the Select tool, world units. */
	marquee: Rect | null;
	/** Brush cursor in screen pixels, with its radius in screen pixels. */
	brushCursor: { at: Vec; radius: number; color: string } | null;
	/** A layout being previewed in place of the page content. */
	previewRoot?: Layer | null;
	/** Canvas background behind the page. */
	background: string;
}

/**
 * The part of the Editor that actions (generation, story, import) are allowed to use.
 * Implemented by Editor (src/lib/engine/Editor.ts).
 */
export interface EditorHost {
	readonly state: EditorState;
	readonly images: ImageSource;
	readonly faces: FaceDetector | null;
	emit(event: EditorEvent, payload?: unknown): void;
	notify(notice: Notice): void;
	/** Ask for a repaint on the next frame. */
	invalidate(): void;
	/** Re-aim every bubble whose tail is pinned to a face. */
	aimPinnedTails(): void;
}
