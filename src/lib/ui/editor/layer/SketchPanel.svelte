<script lang="ts">
	/** Options for a sketch layer: the pen, clearing the drawing, and turning it into a picture. */
	import Brush from 'lucide-svelte/icons/brush';
	import Eraser from 'lucide-svelte/icons/eraser';
	import LoaderCircle from 'lucide-svelte/icons/loader-circle';
	import MousePointer2 from 'lucide-svelte/icons/mouse-pointer-2';
	import Sparkles from 'lucide-svelte/icons/sparkles';
	import Trash2 from 'lucide-svelte/icons/trash-2';
	import type { Layer } from '../../../engine/layers';
	import type { SketchLayerData, Tool } from '../../../engine/types';
	import ColorField from '../controls/ColorField.svelte';
	import Section from '../controls/Section.svelte';
	import Segmented from '../controls/Segmented.svelte';
	import Slider from '../controls/Slider.svelte';
	import type { Option } from '../controls/types';
	import { getEditorSession } from '../session.svelte';
	import { LayerTask, costOf } from './tasks.svelte';

	let { layer }: { layer: Layer<SketchLayerData> } = $props();

	const session = getEditorSession();
	const editor = session.editor;
	const task = new LayerTask(session);

	const TOOLS: Option<Tool>[] = [
		{ value: 'MOVE', label: 'Move', icon: MousePointer2, title: 'Move and resize the sketch' },
		{ value: 'BRUSH', label: 'Brush', icon: Brush, title: 'Draw on the sketch' },
		{ value: 'ERASER', label: 'Eraser', icon: Eraser, title: 'Rub out strokes' }
	];

	const brushColor = $derived(session.read(() => editor.state.settings.brushColor));
	const hasStrokes = $derived(session.read(() => layer.data.brushes.some((b) => b.strokes.length > 0)));
	const hasPrompt = $derived(session.prompt.prompt.trim().length > 0);
	const cost = $derived(costOf(session, 'sketch2img', { model: session.prompt.model, count: session.prompt.count }));
	const blocked = $derived(!hasStrokes ? 'Draw something first.' : !hasPrompt ? 'Write a prompt on the Prompt tab first.' : '');

	function generate(): void {
		void task.run(() => session.manager.fromSketch(layer.id, $state.snapshot(session.prompt)));
	}
</script>

<Section title="Drawing">
	<Segmented label="Tool" options={TOOLS} value={session.tool} onchange={(tool) => editor.setTool(tool)} />
	<Slider label="Brush size" min={1} max={100} step={1} value={session.brushSize} oninput={(v) => editor.setBrushSize(v)} />
	<ColorField label="Brush colour" value={brushColor} oninput={(v) => editor.updateSettings({ brushColor: v })} />
	<button
		type="button"
		class="btn btn-danger btn-sm self-start"
		disabled={!hasStrokes}
		onclick={() => editor.updateLayerData(layer.id, { brushes: [] }, 'Clear sketch')}
	>
		<Trash2 size={14} aria-hidden="true" />
		Clear sketch
	</button>
</Section>

<Section title="Turn into a picture">
	<p class="text-xs leading-relaxed text-muted">The picture follows the lines of your drawing and the prompt on the Prompt tab.</p>
	<div class="flex flex-col gap-1.5">
		<button type="button" class="btn btn-primary w-full" disabled={!!blocked || task.pending} onclick={generate}>
			{#if task.pending}
				<LoaderCircle size={16} class="animate-spin" aria-hidden="true" />
				Generating
			{:else}
				<Sparkles size={16} aria-hidden="true" />
				Generate from sketch
			{/if}
		</button>
		<p class="text-[11px] leading-snug text-faint">
			{#if blocked}
				{blocked}
			{:else if cost !== null}
				About {cost} {cost === 1 ? 'credit' : 'credits'}.
			{/if}
		</p>
	</div>
</Section>
