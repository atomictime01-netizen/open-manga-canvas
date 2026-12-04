<script lang="ts">
	/** Options for an image layer: job status, placement in a panel, then actions, parameters and effects. */
	import CircleAlert from 'lucide-svelte/icons/circle-alert';
	import Maximize from 'lucide-svelte/icons/maximize';
	import SquareArrowOutUpRight from 'lucide-svelte/icons/square-arrow-out-up-right';
	import SquareArrowDown from 'lucide-svelte/icons/square-arrow-down';
	import { TransformCommand } from '../../../engine/commands';
	import { coverFit, worldCenter } from '../../../engine/geometry';
	import { cloneTransform, type Layer } from '../../../engine/layers';
	import type { ImageLayerData, Transform } from '../../../engine/types';
	import Segmented from '../controls/Segmented.svelte';
	import type { Option } from '../controls/types';
	import { getEditorSession } from '../session.svelte';
	import ActionsTab from './image/ActionsTab.svelte';
	import EffectsTab from './image/EffectsTab.svelte';
	import ParametersTab from './image/ParametersTab.svelte';
	import { isLayerBusy } from './tasks.svelte';

	let { layer }: { layer: Layer<ImageLayerData> } = $props();

	type InnerTab = 'actions' | 'parameters' | 'effects';

	const session = getEditorSession();
	const editor = session.editor;

	const TABS: Option<InnerTab>[] = [
		{ value: 'actions', label: 'Actions' },
		{ value: 'parameters', label: 'Parameters' },
		{ value: 'effects', label: 'Effects' }
	];
	let tab = $state<InnerTab>('actions');

	const busy = $derived(isLayerBusy(session, layer));
	const runtime = $derived(session.read(() => (layer.runtime ? { ...layer.runtime } : null)));
	const percent = $derived(Math.round(Math.min(1, Math.max(0, runtime?.progress ?? 0)) * 100));

	const hostType = $derived(session.read(() => (layer.clipped ? (layer.container?.type ?? null) : null)));
	const panelBelow = $derived(session.read(() => (layer.clipped ? null : editor.panelAt(worldCenter(layer)))));

	function fitToPanel(): void {
		const panel = layer.clipped ? layer.container : null;
		if (!panel || panel.type !== 'PANEL') return;
		const fit = coverFit(panel, layer.originalSize.width || layer.width || 1, layer.originalSize.height || layer.height || 1);
		const before = cloneTransform(layer.transform);
		const after: Transform = { x: fit.x, y: fit.y, size: { width: fit.width, height: fit.height }, rotation: 0 };
		editor.state.execute(new TransformCommand(layer.id, before, after));
		editor.aimPinnedTails();
		editor.invalidate();
	}

	function placeInPanel(): void {
		if (panelBelow) editor.clipInto(layer.id, panelBelow.id);
	}
</script>

{#if busy || runtime?.status === 'generating'}
	<div class="flex flex-col gap-2 border-b border-line px-4 py-3" role="status">
		<div class="flex items-center justify-between gap-2">
			<span class="min-w-0 truncate text-xs font-medium text-fg">
				{runtime?.label ?? 'Working'}
				{#if runtime?.queuePosition}
					<span class="text-muted">· position {runtime.queuePosition} in the queue</span>
				{/if}
			</span>
			<button type="button" class="btn btn-ghost btn-sm" onclick={() => session.manager.cancel(layer.id)}>Cancel</button>
		</div>
		<div class="h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
			<div class="h-full rounded-full bg-brand transition-[width]" style:width="{Math.max(4, percent)}%"></div>
		</div>
		<span class="sr-only">{percent} percent done</span>
	</div>
{:else if runtime?.status === 'error' && runtime.error}
	<div class="flex items-start gap-2 border-b border-line bg-danger-soft px-4 py-3 text-xs text-danger" role="alert">
		<CircleAlert size={14} class="mt-0.5 shrink-0" aria-hidden="true" />
		<span class="leading-relaxed">{runtime.error}</span>
	</div>
{/if}

{#if hostType !== null || panelBelow}
	<div class="flex flex-wrap gap-2 border-b border-line px-4 py-3">
		{#if hostType === 'PANEL'}
			<button type="button" class="btn btn-quiet btn-sm" title="Scale and centre the picture so it covers the panel" onclick={fitToPanel}>
				<Maximize size={14} aria-hidden="true" />
				Fit to panel
			</button>
		{/if}
		{#if hostType !== null}
			<button type="button" class="btn btn-ghost btn-sm" title="Take the picture out so it is no longer cut to that shape" onclick={() => editor.unclip(layer.id)}>
				<SquareArrowOutUpRight size={14} aria-hidden="true" />
				{hostType === 'PANEL' ? 'Release from panel' : 'Release from picture'}
			</button>
		{:else if panelBelow}
			<button type="button" class="btn btn-quiet btn-sm" title="Put the picture inside the panel under it" onclick={placeInPanel}>
				<SquareArrowDown size={14} aria-hidden="true" />
				Place in panel underneath
			</button>
		{/if}
	</div>
{/if}

<div class="border-b border-line px-4 py-2.5">
	<Segmented label="Image options" options={TABS} value={tab} onchange={(v) => (tab = v)} />
</div>

{#if tab === 'actions'}
	<ActionsTab {layer} />
{:else if tab === 'parameters'}
	<ParametersTab {layer} />
{:else}
	<EffectsTab {layer} />
{/if}
