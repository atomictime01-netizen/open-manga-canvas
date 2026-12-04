<script lang="ts">
	/** Face thumbnails of one or more image layers. Clicking one reports the image layer and face index. */
	import ImageThumb from './ImageThumb.svelte';
	import { faceCrop, type FaceEntry } from './tasks.svelte';

	let {
		faces,
		selected = null,
		disabled = false,
		onpick
	}: {
		faces: FaceEntry[];
		/** The chosen face, as image layer id plus face index. */
		selected?: { layerId: string; index: number } | null;
		disabled?: boolean;
		onpick: (entry: FaceEntry) => void;
	} = $props();
</script>

<div class="grid grid-cols-4 gap-2">
	{#each faces as entry, n (`${entry.image.id}:${entry.imageId}:${entry.index}`)}
		{@const active = selected?.layerId === entry.image.id && selected.index === entry.index}
		<button
			type="button"
			class="cursor-pointer rounded-lg border-2 p-0.5 transition-colors disabled:cursor-not-allowed disabled:opacity-50 {active
				? 'border-brand-hover bg-brand-soft'
				: 'border-transparent hover:border-line-strong'}"
			aria-pressed={active}
			aria-label="Face {n + 1}"
			title="Face {n + 1}"
			{disabled}
			onclick={() => onpick(entry)}
		>
			<ImageThumb imageId={entry.imageId} crop={faceCrop(entry.face)} space={entry.image.originalSize} label="Face {n + 1}" />
		</button>
	{/each}
</div>
