<script lang="ts">
	/** Redraws the picture from the Prompt tab's settings, keeping more or less of the original. */
	import type { Layer } from '../../../../engine/layers';
	import type { ImageLayerData } from '../../../../engine/types';
	import Slider from '../../controls/Slider.svelte';
	import Toggle from '../../controls/Toggle.svelte';
	import { getEditorSession } from '../../session.svelte';
	import { LayerTask, costOf, isLayerBusy } from '../tasks.svelte';
	import ActionShell from './ActionShell.svelte';

	let { layer, onback }: { layer: Layer<ImageLayerData>; onback: () => void } = $props();

	const session = getEditorSession();
	const task = new LayerTask(session);
	const busy = $derived(task.pending || isLayerBusy(session, layer));

	let strength = $state(0.6);
	let asNewLayer = $state(false);

	const hasPrompt = $derived(session.prompt.prompt.trim().length > 0);
	const modelName = $derived(session.modelInfo(session.prompt.model)?.name ?? session.prompt.model);
	const cost = $derived(costOf(session, 'img2img', { model: session.prompt.model, count: session.prompt.count }));

	function run(): void {
		void task.run(() => session.manager.imageToImage(layer.id, $state.snapshot(session.prompt), strength, asNewLayer));
	}
</script>

<ActionShell
	title="Image to image"
	intro="Redraws this picture following the prompt and model set on the Prompt tab."
	{cost}
	runLabel="Redraw"
	{busy}
	canRun={hasPrompt}
	blocked="Write a prompt on the Prompt tab first."
	onrun={run}
	oncancel={() => session.manager.cancel(layer.id)}
	{onback}
>
	<div class="rounded-lg border border-line bg-surface-2 p-2.5">
		<div class="flex items-center justify-between gap-2">
			<span class="text-xs font-medium text-muted">Prompt in use</span>
			<button type="button" class="btn btn-ghost btn-sm" onclick={() => (session.rightTab = 'prompt')}>Edit prompt</button>
		</div>
		<p class="mt-1.5 line-clamp-4 text-xs leading-relaxed {hasPrompt ? 'text-fg' : 'text-faint'}">
			{hasPrompt ? session.prompt.prompt : 'The prompt is empty.'}
		</p>
		<p class="mt-1.5 text-[11px] text-faint">Model: {modelName || 'none chosen'}</p>
	</div>

	<Slider label="Change strength" min={0.05} max={1} step={0.01} value={strength} oninput={(v) => (strength = v)} />
	<p class="-mt-1 text-[11px] leading-snug text-faint">Low values stay close to the picture. High values follow the prompt more freely.</p>

	<Toggle
		label="Add as a new layer"
		hint="Keeps this layer untouched. Otherwise the result joins its variations."
		checked={asNewLayer}
		onchange={(v) => (asNewLayer = v)}
	/>
</ActionShell>
