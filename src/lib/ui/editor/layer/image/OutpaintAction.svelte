<script lang="ts">
	/** Extends the picture so it fills the whole panel it sits in. */
	import { untrack } from 'svelte';
	import type { Layer } from '../../../../engine/layers';
	import type { ImageLayerData } from '../../../../engine/types';
	import { getEditorSession } from '../../session.svelte';
	import { LayerTask, costOf, isLayerBusy } from '../tasks.svelte';
	import ActionShell from './ActionShell.svelte';

	let { layer, onback }: { layer: Layer<ImageLayerData>; onback: () => void } = $props();

	const session = getEditorSession();
	const task = new LayerTask(session);
	const busy = $derived(task.pending || isLayerBusy(session, layer));

	// Start from the prompt this picture was made with, so the new parts match it.
	let prompt = $state(
		untrack(() => {
			const id = layer.imageId;
			return ((id && layer.data.variationParams[id]) || layer.data.params)?.prompt || session.prompt.prompt;
		})
	);

	const inPanel = $derived(session.read(() => layer.clipped && layer.container?.type === 'PANEL'));
	const cost = $derived(costOf(session, 'outpaint', { model: session.prompt.model, count: 1 }));

	function run(): void {
		void task.run(() => session.manager.outpaintToPanel(layer.id, { ...$state.snapshot(session.prompt), prompt: prompt.trim() }));
	}
</script>

<ActionShell
	title="Outpaint to panel"
	intro="Paints the empty bands between this picture and the panel's edges, so the panel is filled without stretching or cropping the picture."
	{cost}
	runLabel="Fill the panel"
	{busy}
	canRun={inPanel}
	blocked="This picture is not inside a panel."
	onrun={run}
	oncancel={() => session.manager.cancel(layer.id)}
	{onback}
>
	<div>
		<label for="outpaint-prompt" class="label">Scene description</label>
		<textarea
			id="outpaint-prompt"
			class="field min-h-20 resize-y"
			rows="3"
			placeholder="Describe the whole scene, including what lies beyond the current edges"
			bind:value={prompt}
		></textarea>
		<p class="mt-1 text-[11px] leading-snug text-faint">Move or shrink the picture inside the panel first to choose which sides get extended.</p>
	</div>
</ActionShell>
