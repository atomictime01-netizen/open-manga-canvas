/** Actions that more than one shell component offers. */
import type { Layer } from '../../../engine/layers';
import { LAYOUT_PRESETS, pickGenerationSize } from '../../../engine/panels';
import type { PanelLayerData, Size } from '../../../engine/types';
import type { EditorSession } from '../session.svelte';

export function layoutName(id: number | null): string {
	return LAYOUT_PRESETS.find((p) => p.id === id)?.name ?? 'Layout';
}

/** Applies a layout to the current page, asking first when that would replace something (spec 4.5). */
export function applyLayout(session: EditorSession, presetId: number): void {
	const editor = session.editor;
	if (!editor.pageHasContent()) {
		editor.applyPreset(presetId);
		return;
	}
	session.confirm({
		title: 'Replace the panels on this page?',
		message:
			'The current panels and everything inside them will be removed and replaced with the new layout. Layers that sit outside a panel stay. This also clears the undo history of this page.',
		confirmLabel: 'Replace panels',
		danger: true,
		onConfirm: () => editor.applyPreset(presetId)
	});
}

export function cancelLayoutPreview(session: EditorSession): void {
	if (session.editor.previewPresetId !== null) session.editor.previewPreset(null);
}

/** The panel a new image should go into: the selected panel, or the panel the selected layer is clipped into. */
export function targetPanel(session: EditorSession): Layer<PanelLayerData> | null {
	let layer: Layer | null = session.editor.state.selected;
	while (layer) {
		if (layer.isPanel()) return layer;
		layer = layer.container;
	}
	return null;
}

/** The size "auto" resolves to for the current selection. */
export function autoGenerationSize(session: EditorSession): { size: Size; fromPanel: boolean } {
	const panel = targetPanel(session);
	if (panel) return { size: pickGenerationSize(panel.width, panel.height), fromPanel: true };
	return { size: pickGenerationSize(1, 1), fromPanel: false };
}

/** Panels that take part in the story, in reading order. */
export function storyPanels(session: EditorSession): Layer<PanelLayerData>[] {
	return session.editor.state
		.panels()
		.filter((p) => p.data.position !== -1)
		.sort((a, b) => a.data.position - b.data.position);
}

/** Starts a text-to-image generation with the prompt panel's settings. */
export async function generateFromPrompt(session: EditorSession): Promise<string | null> {
	// The manager itself tells the user when the prompt or the model is missing.
	const panel = targetPanel(session);
	// A plain copy: the manager must not hold on to the reactive object.
	const params = $state.snapshot(session.prompt);
	try {
		return await session.manager.generate(params, { panelId: panel?.id ?? null });
	} catch (err) {
		session.toast('error', err instanceof Error && err.message ? err.message : 'The image could not be generated.');
		return null;
	}
}
