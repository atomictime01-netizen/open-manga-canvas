<script lang="ts">
	/** Cuts the background away, or swaps it for a described one. */
	import type { Layer } from '../../../../engine/layers';
	import type { ImageLayerData } from '../../../../engine/types';
	import Segmented from '../../controls/Segmented.svelte';
	import type { Option } from '../../controls/types';
	import { getEditorSession } from '../../session.svelte';
	import { LayerTask, costOf, isLayerBusy } from '../tasks.svelte';
	import ActionShell from './ActionShell.svelte';

	let { layer, onback }: { layer: Layer<ImageLayerData>; onback: () => void } = $props();

	type Mode = 'remove' | 'replace';

	const session = getEditorSession();
	const task = new LayerTask(session);
	const busy = $derived(task.pending || isLayerBusy(session, layer));

	const MODES: Option<Mode>[] = [
		{ value: 'remove', label: 'Remove' },
		{ value: 'replace', label: 'Replace' }
	];
	let mode = $state<Mode>('remove');
	let prompt = $state('');

	const cost = $derived(costOf(session, 'background', { mode }));
	const ready = $derived(mode === 'remove' || prompt.trim().length > 0);

	function run(): void {
		void task.run(() => session.manager.background(layer.id, mode, mode === 'replace' ? prompt.trim() : undefined));
	}
</script>

<ActionShell
	title="Change background"
	intro={mode === 'remove'
		? 'Keeps the subject and makes everything behind it transparent.'
		: 'Keeps the subject and paints a new scene behind it.'}
	{cost}
	runLabel={mode === 'remove' ? 'Remove background' : 'Replace background'}
	{busy}
	canRun={ready}
	blocked="Describe the new background first."
	onrun={run}
	oncancel={() => session.manager.cancel(layer.id)}
	{onback}
>
	<Segmented label="What to do with the background" options={MODES} value={mode} onchange={(v) => (mode = v)} />
	{#if mode === 'replace'}
		<div>
			<label for="background-prompt" class="label">New background</label>
			<textarea
				id="background-prompt"
				class="field min-h-20 resize-y"
				rows="3"
				placeholder="For example: rainy city street at night, neon signs"
				bind:value={prompt}
			></textarea>
		</div>
	{/if}
</ActionShell>
