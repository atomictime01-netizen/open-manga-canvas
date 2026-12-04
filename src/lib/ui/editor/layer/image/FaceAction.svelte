<script lang="ts">
	/** Redraws one face at higher detail. */
	import ScanFace from 'lucide-svelte/icons/scan-face';
	import type { Layer } from '../../../../engine/layers';
	import type { ImageLayerData } from '../../../../engine/types';
	import Slider from '../../controls/Slider.svelte';
	import { getEditorSession } from '../../session.svelte';
	import FaceGrid from '../FaceGrid.svelte';
	import { LayerTask, costOf, faceEntries, facesKnown, findFaces, isLayerBusy } from '../tasks.svelte';
	import ActionShell from './ActionShell.svelte';

	let { layer, onback }: { layer: Layer<ImageLayerData>; onback: () => void } = $props();

	const session = getEditorSession();
	const task = new LayerTask(session);
	const finder = new LayerTask(session);
	const busy = $derived(task.pending || isLayerBusy(session, layer));

	let picked = $state(0);
	let prompt = $state('');
	let strength = $state(0.4);

	const faces = $derived(session.read(() => faceEntries([layer])));
	const scanned = $derived(session.read(() => facesKnown(layer)));
	const index = $derived(Math.min(picked, Math.max(0, faces.length - 1)));
	const cost = $derived(costOf(session, 'face', { model: session.read(() => layer.data.params?.model) }));

	function run(): void {
		void task.run(() => session.manager.enhanceFace(layer.id, index, prompt.trim(), strength));
	}
</script>

<ActionShell
	title="Enhance face"
	intro="Redraws one face with more detail and places the result over it as its own layer."
	{cost}
	runLabel="Enhance face"
	{busy}
	canRun={faces.length > 0}
	blocked={scanned ? 'No face was found in this picture.' : 'Find the faces in this picture first.'}
	onrun={run}
	oncancel={() => session.manager.cancel(layer.id)}
	{onback}
>
	{#if faces.length > 0}
		<div class="flex flex-col gap-1.5">
			<span class="text-xs font-medium text-muted">Which face</span>
			<FaceGrid {faces} selected={{ layerId: layer.id, index }} disabled={busy} onpick={(entry) => (picked = entry.index)} />
		</div>
	{:else if scanned}
		<p class="rounded-lg border border-line bg-surface-2 p-2.5 text-xs text-muted">No face was found in this picture.</p>
	{:else}
		<button
			type="button"
			class="btn btn-quiet btn-sm self-start"
			disabled={finder.pending}
			onclick={() => void finder.run(() => findFaces(session, layer))}
		>
			<ScanFace size={14} aria-hidden="true" />
			{finder.pending ? 'Looking for faces' : 'Find faces'}
		</button>
	{/if}

	<div>
		<label for="face-prompt" class="label">Describe the face (optional)</label>
		<textarea
			id="face-prompt"
			class="field min-h-16 resize-y"
			rows="2"
			placeholder="For example: calm smile, green eyes, short dark hair"
			bind:value={prompt}
		></textarea>
	</div>

	<Slider label="Change strength" min={0.05} max={1} step={0.01} value={strength} oninput={(v) => (strength = v)} />
</ActionShell>
