<script lang="ts">
	/** Repaints a marked part of the picture from a prompt. */
	import type { Layer } from '../../../../engine/layers';
	import type { ImageLayerData } from '../../../../engine/types';
	import { getEditorSession } from '../../session.svelte';
	import { LayerTask, costOf, isLayerBusy } from '../tasks.svelte';
	import ActionShell from './ActionShell.svelte';
	import MaskTools from './MaskTools.svelte';

	let { layer, onback }: { layer: Layer<ImageLayerData>; onback: () => void } = $props();

	const session = getEditorSession();
	const task = new LayerTask(session);
	const busy = $derived(task.pending || isLayerBusy(session, layer));

	let prompt = $state('');

	const marked = $derived(
		session.read(
			() =>
				(layer.data.maskParams?.mask.length ?? 0) > 0 ||
				!!layer.data.maskParams?.maskImage ||
				session.editor.marqueeInImagePixels(layer) !== null
		)
	);
	const cost = $derived(costOf(session, 'inpaint', { model: session.prompt.model, count: 1 }));
	const blocked = $derived(
		!marked ? 'Mark the area on the canvas first.' : prompt.trim() ? '' : 'Describe what should appear there.'
	);

	function run(): void {
		void task.run(() => session.manager.inpaint(layer.id, { ...$state.snapshot(session.prompt), prompt: prompt.trim() }));
	}
</script>

<ActionShell
	title="Inpaint"
	intro="Mark the part to repaint: paint over it with the Brush tool, or drag a box around it with the Select tool. Then describe what should appear there."
	{cost}
	runLabel="Repaint marked area"
	{busy}
	canRun={!blocked}
	{blocked}
	onrun={run}
	oncancel={() => session.manager.cancel(layer.id)}
	{onback}
>
	<MaskTools {layer} allowBox />
	<div>
		<label for="inpaint-prompt" class="label">What should appear there</label>
		<textarea
			id="inpaint-prompt"
			class="field min-h-20 resize-y"
			rows="3"
			placeholder="For example: a red scarf around her neck"
			bind:value={prompt}
		></textarea>
		{#if session.prompt.prompt.trim()}
			<button type="button" class="btn btn-ghost btn-sm mt-1.5" onclick={() => (prompt = session.prompt.prompt)}>
				Use the Prompt tab's text
			</button>
		{/if}
	</div>
</ActionShell>
