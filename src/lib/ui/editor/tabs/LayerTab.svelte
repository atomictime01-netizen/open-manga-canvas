<script lang="ts">
	/** The Layer tab: a header for the selected layer, then the options panel for its type. */
	import MousePointerClick from 'lucide-svelte/icons/mouse-pointer-click';
	import type { Layer } from '../../../engine/layers';
	import type { ImageLayerData, PanelLayerData, PoseLayerData, SketchLayerData, TextLayerData } from '../../../engine/types';
	import ImagePanel from '../layer/ImagePanel.svelte';
	import LayerHeader from '../layer/LayerHeader.svelte';
	import PanelPanel from '../layer/PanelPanel.svelte';
	import PosePanel from '../layer/PosePanel.svelte';
	import SketchPanel from '../layer/SketchPanel.svelte';
	import TextPanel from '../layer/TextPanel.svelte';
	import { getEditorSession } from '../session.svelte';

	const session = getEditorSession();
	const layer = $derived(session.selected);
	const type = $derived(layer?.type ?? null);
</script>

{#if !layer}
	<div class="flex flex-col items-center gap-3 px-6 py-12 text-center">
		<span class="flex h-11 w-11 items-center justify-center rounded-full bg-surface-2 text-muted">
			<MousePointerClick size={20} aria-hidden="true" />
		</span>
		<p class="text-sm font-semibold text-fg">Nothing is selected</p>
		<p class="max-w-[16rem] text-xs leading-relaxed text-muted">
			Click a panel, picture or text on the canvas, or pick one in the layer list, to see its options here.
		</p>
	</div>
{:else}
	{#key layer.id}
		<LayerHeader {layer} />
		{#if type === 'TEXT'}
			<TextPanel layer={layer as Layer<TextLayerData>} />
		{:else if type === 'IMAGE'}
			<ImagePanel layer={layer as Layer<ImageLayerData>} />
		{:else if type === 'PANEL'}
			<PanelPanel layer={layer as Layer<PanelLayerData>} />
		{:else if type === 'POSE'}
			<PosePanel layer={layer as Layer<PoseLayerData>} />
		{:else if type === 'SKETCH'}
			<SketchPanel layer={layer as Layer<SketchLayerData>} />
		{:else}
			<p class="px-4 py-4 text-xs leading-relaxed text-muted">
				A group only holds other layers. Select one of the layers inside it to change it.
			</p>
		{/if}
	{/key}
{/if}
