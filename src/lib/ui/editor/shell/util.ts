/** Small helpers shared by the editor shell components. */
import type { SaveStatus } from '../../../api/save';
import type { Layer } from '../../../engine/layers';
import type { LayerType } from '../../../engine/types';

/**
 * True when the engine's own key handler skips this event (focus is in a field, on a button or
 * link, or inside a dialog or menu). Shell components use it so that a key is handled exactly
 * once: by the engine when it listens, by the shell when the engine does not.
 */
export function engineSkipsKey(target: EventTarget | null): boolean {
	const el = target as HTMLElement | null;
	if (!el || !el.tagName) return false;
	if (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(el.tagName)) return true;
	if (el.isContentEditable) return true;
	return !!el.closest?.('[role="dialog"], [role="menu"], [data-no-shortcuts]');
}

/** True when the key was typed into a text field or happened inside a dialog or menu. */
export function isTypingOrModal(target: EventTarget | null): boolean {
	const el = target as HTMLElement | null;
	if (!el || !el.tagName) return false;
	if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return true;
	if (el.isContentEditable) return true;
	return !!el.closest?.('[role="dialog"], [role="menu"]');
}

/** Keeps keyboard focus where it is when a button is pressed with the pointer. */
export function keepFocus(e: MouseEvent): void {
	e.preventDefault();
}

const TYPE_LABELS: Record<LayerType, string> = {
	GROUP: 'Group',
	IMAGE: 'Image',
	POSE: 'Pose',
	PANEL: 'Panel',
	TEXT: 'Text',
	SKETCH: 'Sketch'
};

export function layerTypeLabel(type: LayerType): string {
	return TYPE_LABELS[type] ?? 'Layer';
}

/** The name to show for a layer: its own name, else its text, else its type. */
export function layerLabel(layer: Layer): string {
	const name = layer.name?.trim();
	if (name) return name;
	if (layer.isText()) {
		const text = layer.data.text.replace(/\s+/g, ' ').trim();
		if (text) return text.length > 28 ? `${text.slice(0, 28)}…` : text;
	}
	return layerTypeLabel(layer.type);
}

export function saveStatusLabel(status: SaveStatus, detail = ''): string {
	switch (status) {
		case 'saved':
			return 'All changes saved';
		case 'dirty':
			return 'Unsaved changes';
		case 'saving':
			return 'Saving…';
		case 'conflict':
			return 'A newer copy exists';
		case 'offline':
			return 'Offline. Kept on this device';
		case 'error':
			return detail || 'Could not save';
	}
}

/** Short form for tight places. */
export function saveStatusShort(status: SaveStatus): string {
	switch (status) {
		case 'saved':
			return 'Saved';
		case 'dirty':
			return 'Unsaved';
		case 'saving':
			return 'Saving…';
		case 'conflict':
			return 'Conflict';
		case 'offline':
			return 'Offline';
		case 'error':
			return 'Not saved';
	}
}

/** A file-system friendly version of a workspace name. */
export function fileStem(name: string): string {
	const stem = name
		.trim()
		.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
		.replace(/\s+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 60);
	return stem || 'openmangacanvas';
}

export function clampNumber(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

export function formatCredits(value: number): string {
	if (!Number.isFinite(value)) return '0';
	return Math.round(value * 100) / 100 === Math.round(value)
		? Math.round(value).toLocaleString('en-US')
		: value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function errorMessage(err: unknown, fallback: string): string {
	return err instanceof Error && err.message ? err.message : fallback;
}

/** Image files from a drop or paste. */
export function imageFiles(list: FileList | DataTransferItemList | null | undefined): File[] {
	if (!list) return [];
	const out: File[] = [];
	for (let i = 0; i < list.length; i++) {
		const entry = list[i] as File | DataTransferItem;
		const file = entry instanceof File ? entry : entry.kind === 'file' ? entry.getAsFile() : null;
		if (file && file.type.startsWith('image/')) out.push(file);
	}
	return out;
}

export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp';
