<script lang="ts">
	/** Options for a pose layer: generate a picture that follows the skeleton, or put the figure back to standing. */
	import LoaderCircle from 'lucide-svelte/icons/loader-circle';
	import RotateCcw from 'lucide-svelte/icons/rotate-ccw';
	import Sparkles from 'lucide-svelte/icons/sparkles';
	import { defaultPoseBody, type Layer } from '../../../engine/layers';
	import type { PoseLayerData } from '../../../engine/types';
	import Section from '../controls/Section.svelte';
	import Toggle from '../controls/Toggle.svelte';
	import { getEditorSession } from '../session.svelte';
	import { LayerTask, costOf } from './tasks.svelte';

	let { layer }: { layer: Layer<PoseLayerData> } = $props();

	const session = getEditorSession();
	const editor = session.editor;
	const task = new LayerTask(session);

	const fullBody = $derived(session.read(() => layer.data.forceFullBody));
	const hasPrompt = $derived(session.prompt.prompt.trim().length > 0);
	const cost = $derived(costOf(session, 'pose2img', { model: session.prompt.model, count: session.prompt.count }));

	function generate(): void {
		void task.run(() => session.manager.fromPose(layer.id, $state.snapshot(session.prompt)));
	}

	function resetPose(): void {
		editor.updateLayerData(layer.id, { body: defaultPoseBody(layer.width, layer.height) }, 'Reset pose');
	}
</script>

<Section title="Pose">
	<p class="text-xs leading-relaxed text-muted">
		Drag the joints on the canvas to pose the figure. Drag the box to move it, or its corners to resize it.
	</p>

	<div class="flex flex-col gap-1.5">
		<button type="button" class="btn btn-primary w-full" disabled={!hasPrompt || task.pending} onclick={generate}>
			{#if task.pending}
				<LoaderCircle size={16} class="animate-spin" aria-hidden="true" />
				Generating
			{:else}
				<Sparkles size={16} aria-hidden="true" />
				Generate from pose
			{/if}
		</button>
		<p class="text-[11px] leading-snug text-faint">
			{#if !hasPrompt}
				Write a prompt on the Prompt tab first.
			{:else if cost !== null}
				Uses the Prompt tab's settings. About {cost} {cost === 1 ? 'credit' : 'credits'}.
			{:else}
				Uses the Prompt tab's settings.
			{/if}
		</p>
	</div>

	<Toggle
		label="Force full body"
		hint="Asks for the whole figure, head to feet, even if the prompt says otherwise."
		checked={fullBody}
		onchange={(on) => editor.updateLayerData(layer.id, { forceFullBody: on }, 'Change pose framing')}
	/>

	<button type="button" class="btn btn-ghost btn-sm self-start" onclick={resetPose}>
		<RotateCcw size={14} aria-hidden="true" />
		Reset pose
	</button>
</Section>
