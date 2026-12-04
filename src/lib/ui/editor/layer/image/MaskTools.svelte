<script lang="ts">
	/** Tools for marking the part of an image an action should change: brush, eraser and (optionally) a box. */
	import Brush from 'lucide-svelte/icons/brush';
	import Eraser from 'lucide-svelte/icons/eraser';
	import SquareDashedMousePointer from 'lucide-svelte/icons/square-dashed-mouse-pointer';
	import type { Layer } from '../../../../engine/layers';
	import type { ImageLayerData, Tool } from '../../../../engine/types';
	import Segmented from '../../controls/Segmented.svelte';
	import Slider from '../../controls/Slider.svelte';
	import type { Option } from '../../controls/types';
	import { getEditorSession } from '../../session.svelte';

	let {
		layer,
		allowBox = false
	}: {
		layer: Layer<ImageLayerData>;
		/** Also offer the Select tool, for actions that accept a dragged box. */
		allowBox?: boolean;
	} = $props();

	const session = getEditorSession();
	const editor = session.editor;

	const tools = $derived<Option<Tool>[]>([
		{ value: 'BRUSH', label: 'Brush', icon: Brush, title: 'Paint over the area' },
		{ value: 'ERASER', label: 'Eraser', icon: Eraser, title: 'Rub out painted marks' },
		...(allowBox
			? [{ value: 'SELECT' as Tool, label: 'Box', icon: SquareDashedMousePointer, title: 'Drag a box around the area' }]
			: [])
	]);

	const dabs = $derived(session.read(() => layer.data.maskParams?.mask.length ?? 0));
	const painted = $derived(session.read(() => dabs > 0 || !!layer.data.maskParams?.maskImage));
	const boxed = $derived(allowBox && session.marquee !== null && session.read(() => editor.marqueeInImagePixels(layer) !== null));
</script>

<div class="flex flex-col gap-3 rounded-lg border border-line bg-surface-2 p-2.5">
	<Segmented label="Marking tool" options={tools} value={session.tool} onchange={(tool) => editor.setTool(tool)} />

	{#if session.tool !== 'SELECT'}
		<Slider label="Brush size" min={1} max={100} step={1} value={session.brushSize} oninput={(v) => editor.setBrushSize(v)} />
	{/if}

	<div class="flex flex-wrap items-center justify-between gap-2">
		<span class="text-[11px] leading-snug text-muted">
			{#if painted && boxed}
				Painted area and a box are set.
			{:else if painted}
				Painted area is set.
			{:else if boxed}
				A box is set.
			{:else}
				Nothing is marked yet.
			{/if}
		</span>
		<div class="flex items-center gap-1.5">
			{#if painted}
				<button type="button" class="btn btn-ghost btn-sm" onclick={() => editor.clearMask(layer.id)}>Clear paint</button>
			{/if}
			{#if boxed}
				<button type="button" class="btn btn-ghost btn-sm" onclick={() => editor.clearMarquee()}>Clear box</button>
			{/if}
		</div>
	</div>
</div>
