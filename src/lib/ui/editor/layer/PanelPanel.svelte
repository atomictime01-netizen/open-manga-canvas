<script lang="ts">
	/** Options for a comic panel: fill it with a picture or text, describe it for the story, and shape it. */
	import Columns2 from 'lucide-svelte/icons/columns-2';
	import ImageIcon from 'lucide-svelte/icons/image';
	import Images from 'lucide-svelte/icons/images';
	import LoaderCircle from 'lucide-svelte/icons/loader-circle';
	import Rows2 from 'lucide-svelte/icons/rows-2';
	import Sparkles from 'lucide-svelte/icons/sparkles';
	import Type from 'lucide-svelte/icons/type';
	import Upload from 'lucide-svelte/icons/upload';
	import type { GalleryImage } from '../../../api/contract';
	import { worldCenter } from '../../../engine/geometry';
	import type { Layer } from '../../../engine/layers';
	import type { PanelLayerData } from '../../../engine/types';
	import NumberField from '../controls/NumberField.svelte';
	import Section from '../controls/Section.svelte';
	import Toggle from '../controls/Toggle.svelte';
	import { getEditorSession } from '../session.svelte';
	import GalleryDialog from './GalleryDialog.svelte';
	import { LayerTask, costOf } from './tasks.svelte';

	let { layer }: { layer: Layer<PanelLayerData> } = $props();

	const session = getEditorSession();
	const editor = session.editor;
	const task = new LayerTask(session);
	const importer = new LayerTask(session);

	const d = $derived(session.read(() => ({ ...layer.data })));
	const locked = $derived(session.read(() => layer.locked));
	const picture = $derived(session.read(() => layer.clippedLayers.find((l) => l.type === 'IMAGE') ?? null));
	const storyCount = $derived(session.read(() => editor.state.panels().filter((p) => p.data.position !== -1).length));
	const inStory = $derived(d.position !== -1);

	const hasPrompt = $derived(session.prompt.prompt.trim().length > 0);
	const cost = $derived(costOf(session, 'txt2img', { model: session.prompt.model, count: session.prompt.count }));

	let fileInput = $state<HTMLInputElement | null>(null);
	let galleryOpen = $state(false);
	let openShape = $state(true);

	function generate(): void {
		void task.run(() => session.manager.generate($state.snapshot(session.prompt), { panelId: layer.id }));
	}

	function onFiles(e: Event & { currentTarget: HTMLInputElement }): void {
		const file = e.currentTarget.files?.[0];
		e.currentTarget.value = '';
		if (file) void importer.run(() => editor.importImage(file, layer.id));
	}

	function addFromGallery(image: GalleryImage): void {
		editor.addImage({ id: image.id, width: image.width, height: image.height }, { panelId: layer.id, name: 'Gallery image' });
	}

	function setInStory(on: boolean): void {
		editor.setPanelPosition(layer.id, on ? storyCount + 1 : -1);
	}
</script>

<Section title="Fill this panel">
	<div class="flex flex-col gap-1.5">
		<button type="button" class="btn btn-primary w-full" disabled={!hasPrompt || task.pending} onclick={generate}>
			{#if task.pending}
				<LoaderCircle size={16} class="animate-spin" aria-hidden="true" />
				Generating
			{:else}
				<Sparkles size={16} aria-hidden="true" />
				Generate image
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

	<div class="grid grid-cols-2 gap-2">
		<button type="button" class="btn btn-quiet btn-sm" disabled={importer.pending} onclick={() => fileInput?.click()}>
			<Upload size={14} aria-hidden="true" />
			{importer.pending ? 'Importing' : 'Import image'}
		</button>
		<button type="button" class="btn btn-quiet btn-sm" onclick={() => (galleryOpen = true)}>
			<Images size={14} aria-hidden="true" />
			From gallery
		</button>
		<button type="button" class="btn btn-quiet btn-sm" onclick={() => editor.addText(worldCenter(layer), {}, layer.id)}>
			<Type size={14} aria-hidden="true" />
			Add text
		</button>
		<button
			type="button"
			class="btn btn-quiet btn-sm"
			disabled={!picture}
			title={picture ? 'Select the picture inside this panel' : 'This panel has no picture yet'}
			onclick={() => picture && editor.select(picture.id)}
		>
			<ImageIcon size={14} aria-hidden="true" />
			Edit the image
		</button>
	</div>
	<input
		bind:this={fileInput}
		type="file"
		accept="image/png,image/jpeg,image/webp"
		class="sr-only"
		tabindex="-1"
		aria-label="Choose an image file to put in this panel"
		onchange={onFiles}
	/>
</Section>

<Section title="Story">
	<div>
		<label for="panel-description" class="label">What happens in this panel</label>
		<textarea
			id="panel-description"
			class="field min-h-20 resize-y"
			rows="3"
			maxlength="2000"
			placeholder="For example: she opens the door and finds the room empty"
			value={d.description}
			oninput={(e) => editor.updateLayerData(layer.id, { description: e.currentTarget.value }, 'Edit panel description')}
		></textarea>
		<p class="mt-1 text-[11px] leading-snug text-faint">Story generation on the Page tab follows this note.</p>
	</div>

	<Toggle
		label="Part of the story"
		hint="Turn off for panels that story generation should skip."
		checked={inStory}
		onchange={setInStory}
	/>
	{#if inStory}
		<NumberField
			label="Reading order"
			min={1}
			max={Math.max(99, storyCount)}
			step={1}
			value={d.position}
			oninput={(v) => editor.setPanelPosition(layer.id, v)}
		/>
	{/if}
</Section>

<Section title="Shape" bind:open={openShape}>
	<Toggle
		label="Border and white fill"
		checked={d.border}
		onchange={(on) => {
			if (on !== d.border) editor.togglePanelBorder(layer.id);
		}}
	/>

	<div class="flex flex-col gap-1.5">
		<span class="text-xs font-medium text-muted">Split in two</span>
		<div class="grid grid-cols-2 gap-2">
			<button type="button" class="btn btn-quiet btn-sm" onclick={() => editor.splitPanel('LEFT_RIGHT', layer.id)}>
				<Columns2 size={14} aria-hidden="true" />
				Left / right
			</button>
			<button type="button" class="btn btn-quiet btn-sm" onclick={() => editor.splitPanel('TOP_BOTTOM', layer.id)}>
				<Rows2 size={14} aria-hidden="true" />
				Top / bottom
			</button>
		</div>
	</div>

	<Toggle
		label="Ignore neighbours when resizing"
		hint="Dragging an edge moves only this panel, not the ones beside it."
		checked={d.ignoreNeighbors}
		onchange={(on) => editor.updateLayerData(layer.id, { ignoreNeighbors: on }, 'Change panel resizing')}
	/>

	<Toggle
		label="Lock panel"
		hint="A locked panel cannot be moved or reshaped."
		checked={locked}
		onchange={(on) => editor.setLocked(layer.id, on)}
	/>
</Section>

{#if galleryOpen}
	<GalleryDialog onpick={addFromGallery} onclose={() => (galleryOpen = false)} />
{/if}
