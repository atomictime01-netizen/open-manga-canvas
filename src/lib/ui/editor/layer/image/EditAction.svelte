<script lang="ts">
	/** Changes the picture by following a written instruction. */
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

	const editModels = session.models.models.filter((m) => m.canEdit);
	const isEditModel = (id: string | undefined): id is string => !!id && editModels.some((m) => m.id === id);

	let instruction = $state(untrack(() => layer.data.lastEditPrompt ?? ''));
	let model = $state(
		untrack(() => {
			if (isEditModel(layer.data.lastEditModel)) return layer.data.lastEditModel;
			if (isEditModel(session.models.defaultEditModel)) return session.models.defaultEditModel;
			return editModels[0]?.id ?? '';
		})
	);

	const info = $derived(editModels.find((m) => m.id === model));
	const cost = $derived(costOf(session, 'edit', { model, count: 1 }));
	const blocked = $derived(
		editModels.length === 0 ? 'No model that can follow instructions is available.' : instruction.trim() ? '' : 'Write what to change first.'
	);

	function run(): void {
		void task.run(() => session.manager.edit(layer.id, instruction.trim(), model));
	}
</script>

<ActionShell
	title="Edit with an instruction"
	intro="Say what to change in plain words. The result joins this layer's variations, so the original stays one step away."
	{cost}
	runLabel="Apply edit"
	{busy}
	canRun={!blocked}
	{blocked}
	onrun={run}
	oncancel={() => session.manager.cancel(layer.id)}
	{onback}
>
	<div>
		<label for="edit-instruction" class="label">Instruction</label>
		<textarea
			id="edit-instruction"
			class="field min-h-24 resize-y"
			rows="4"
			placeholder="For example: make it night, add falling snow, keep the character the same"
			bind:value={instruction}
		></textarea>
	</div>
	<div>
		<label for="edit-model" class="label">Model</label>
		<select id="edit-model" class="field" bind:value={model} disabled={editModels.length === 0}>
			{#each editModels as m (m.id)}
				<option value={m.id}>{m.name}</option>
			{/each}
		</select>
		{#if info?.description}<p class="mt-1 text-[11px] leading-snug text-faint">{info.description}</p>{/if}
	</div>
</ActionShell>
