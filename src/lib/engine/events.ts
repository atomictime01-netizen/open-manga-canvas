/** Events the engine emits for the UI. The engine never imports UI code. */
export type EditorEvent =
	| 'ADDED_LAYER'
	| 'REMOVED_LAYER'
	| 'CLICKED_ON_LAYER'
	| 'CLICKED_NOTHING'
	| 'UNSELECTED_LAYER'
	| 'EDIT_LAYER'
	| 'SHOW_LAYER_OPTIONS'
	| 'HIDE_LAYER_OPTIONS'
	| 'SHOW_LAYER_CONTEXT_MENU'
	| 'VIEW_CHANGED'
	| 'CHANGED_PAGE'
	| 'ADDED_PAGE'
	| 'REMOVED_PAGE'
	| 'PAGES_CHANGED'
	| 'CHANGED_LAYER_VARIATION'
	| 'BRUSH_SIZE_CHANGED'
	| 'ENDED_RESIZE_LAYER'
	| 'ACCEPTED_PANEL_PRESET'
	| 'PREVIEW_PANEL_PRESET'
	| 'TOOL_CHANGED'
	| 'HISTORY_CHANGED'
	| 'DOCUMENT_CHANGED'
	| 'LAYERS_CHANGED'
	| 'SELECTION_MARQUEE_CHANGED'
	| 'GENERATION_CHANGED'
	| 'CREDITS_CHANGED'
	| 'SHORTCUT'
	| 'SETTINGS_CHANGED'
	| 'NOTICE';

export type Listener = (payload?: any) => void;

export class Emitter {
	private map = new Map<string, Set<Listener>>();

	on(event: EditorEvent | '*', fn: Listener): () => void {
		let set = this.map.get(event);
		if (!set) {
			set = new Set();
			this.map.set(event, set);
		}
		set.add(fn);
		return () => set!.delete(fn);
	}

	emit(event: EditorEvent, payload?: unknown): void {
		this.map.get(event)?.forEach((fn) => {
			try {
				fn(payload);
			} catch (err) {
				console.error(`[editor] listener for ${event} failed`, err);
			}
		});
		this.map.get('*')?.forEach((fn) => {
			try {
				fn({ event, payload });
			} catch (err) {
				console.error('[editor] wildcard listener failed', err);
			}
		});
	}

	clear(): void {
		this.map.clear();
	}
}

export interface Notice {
	kind: 'info' | 'error' | 'success';
	message: string;
}
