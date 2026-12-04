<script lang="ts">
	/** The three actions that need no settings of their own: upscale, erase and estimate pose. */
	import type { Layer } from '../../../../engine/layers';
	import type { ImageLayerData } from '../../../../engine/types';
	import { getEditorSession } from '../../session.svelte';
	import { LayerTask, costOf, isLayerBusy } from '../tasks.svelte';
	import ActionShell from './ActionShell.svelte';
	import MaskTools from './MaskTools.svelte';

	let {
		layer,
		kind,
		onback
	}: {
		layer: Layer<ImageLayerData>;
		kind: 'upscale' | 'erase' | 'pose';
		onback: () => void;
	} = $props();

	const session = getEditorSession();
	const task = new LayerTask(session);
	const busy = $derived(task.pending || isLayerBusy(session, layer));

	const size = $derived(
		session.read(() => `${Math.round(layer.originalSize.width)} × ${Math.round(layer.originalSize.height)}`)
	);
	const marked = $derived(
		session.read(
			() =>
				(layer.data.maskParams?.mask.length ?? 0) > 0 ||
				!!layer.data.maskParams?.maskImage ||
				session.editor.marqueeInImagePixels(layer) !== null
		)
	);
	const cost = $derived(kind === 'pose' ? 0 : costOf(session, kind, {}));

	function run(): void {
		void task.run(() => {
			if (kind === 'upscale') return session.manager.upscale(layer.id);
			if (kind === 'erase') return session.manager.erase(layer.id);
			return session.manager.estimatePoseFor(layer.id);
		});
	}
</script>

{#if kind === 'upscale'}
	<ActionShell
		title="Upscale"
		intro="Makes a sharper, larger copy of this picture and adds it as a new layer."
		{cost}
		runLabel="Upscale"
		{busy}
		onrun={run}
		oncancel={() => session.manager.cancel(layer.id)}
		{onback}
	>
		<p class="rounded-lg border border-line bg-surface-2 p-2.5 text-xs text-muted">Current size: {size} pixels</p>
	</ActionShell>
{:else if kind === 'erase'}
	<ActionShell
		title="Erase"
		intro="Paint over something you want gone, or drag a box around it. The marked area is filled in to match its surroundings."
		{cost}
		runLabel="Erase marked area"
		{busy}
		canRun={marked}
		blocked="Mark the area on the canvas first."
		onrun={run}
		oncancel={() => session.manager.cancel(layer.id)}
		{onback}
	>
		<MaskTools {layer} allowBox />
	</ActionShell>
{:else}
	<ActionShell
		title="Estimate pose"
		intro="Reads the figure in this picture and adds a pose layer with its skeleton. You can drag the joints and generate a new picture from the pose."
		{cost}
		runLabel="Estimate pose"
		{busy}
		onrun={run}
		oncancel={() => session.manager.cancel(layer.id)}
		{onback}
	/>
{/if}
