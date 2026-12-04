<script lang="ts">
	/** More takes of the same picture, optionally with a changed prompt. */
	import type { Layer } from '../../../../engine/layers';
	import type { ImageLayerData } from '../../../../engine/types';
	import Segmented from '../../controls/Segmented.svelte';
	import type { Option } from '../../controls/types';
	import { getEditorSession } from '../../session.svelte';
	import { LayerTask, costOf, isLayerBusy } from '../tasks.svelte';
	import ActionShell from './ActionShell.svelte';

	let { layer, onback }: { layer: Layer<ImageLayerData>; onback: () => void } = $props();

	const session = getEditorSession();
	const task = new LayerTask(session);
	const busy = $derived(task.pending || isLayerBusy(session, layer));

	const COUNTS: Option<number>[] = [1, 2, 3, 4].map((n) => ({ value: n, label: String(n) }));
	let count = $state(2);
	let tweak = $state('');

	const current = $derived(
		session.read(() => {
			const id = layer.imageId;
			return (id && layer.data.variationParams[id]) || layer.data.params;
		})
	);
	const cost = $derived(costOf(session, 'txt2img', { model: current?.model || session.prompt.model, count }));

	function run(): void {
		const prompt = tweak.trim();
		void task.run(() => session.manager.moreVariations(layer.id, prompt ? { count, prompt } : { count }));
	}
</script>

<ActionShell
	title="Make variations"
	intro="Adds new takes to this layer using the settings it was made with. Switch between takes with the arrow keys or on the Parameters tab."
	{cost}
	runLabel={count === 1 ? 'Make 1 variation' : `Make ${count} variations`}
	{busy}
	onrun={run}
	oncancel={() => session.manager.cancel(layer.id)}
	{onback}
>
	<Segmented label="How many" showLabel options={COUNTS} value={count} onchange={(v) => (count = v)} />
	<div>
		<label for="variations-tweak" class="label">Prompt change (optional)</label>
		<textarea
			id="variations-tweak"
			class="field min-h-20 resize-y"
			rows="3"
			placeholder={current?.prompt || 'Leave empty to reuse the prompt this picture was made with'}
			bind:value={tweak}
		></textarea>
		<p class="mt-1 text-[11px] leading-snug text-faint">Leave empty to keep the original prompt.</p>
	</div>
</ActionShell>
