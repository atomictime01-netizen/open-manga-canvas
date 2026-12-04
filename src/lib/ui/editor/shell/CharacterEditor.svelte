<script lang="ts">
	/** Dialog for creating or editing one character of the comic: name, description, reference pictures. */
	import { untrack } from 'svelte';
	import Plus from 'lucide-svelte/icons/plus';
	import X from 'lucide-svelte/icons/x';
	import type { Character } from '../../../engine/types';
	import { getEditorSession } from '../session.svelte';
	import ImageThumb from './ImageThumb.svelte';
	import Modal from './Modal.svelte';
	import { IMAGE_ACCEPT, errorMessage, imageFiles } from './util';

	interface Props {
		/** The character being edited, or null for a new one. */
		character: Character | null;
		onsave: (draft: { name: string; description: string; imageIds: string[] }, keepInLibrary: boolean) => void | Promise<void>;
		onclose: () => void;
	}

	let { character, onsave, onclose }: Props = $props();

	const session = getEditorSession();
	const uid = $props.id();
	const MAX_IMAGES = 6;

	// The dialog edits a copy; nothing changes until Save.
	const initial = untrack(() => ({
		name: character?.name ?? '',
		description: character?.description ?? '',
		imageIds: [...(character?.imageIds ?? [])],
		isNew: character === null
	}));
	let name = $state(initial.name);
	let description = $state(initial.description);
	let imageIds = $state<string[]>(initial.imageIds);
	let keepInLibrary = $state(initial.isNew);

	let fileInput = $state<HTMLInputElement | null>(null);
	let uploading = $state(0);
	let saving = $state(false);

	async function addImages(input: HTMLInputElement): Promise<void> {
		const files = imageFiles(input.files).slice(0, Math.max(0, MAX_IMAGES - imageIds.length));
		input.value = '';
		for (const file of files) {
			uploading++;
			try {
				const stored = await session.images.upload(file);
				if (imageIds.length < MAX_IMAGES && !imageIds.includes(stored.id)) imageIds.push(stored.id);
			} catch (err) {
				session.toast('error', errorMessage(err, 'That image could not be uploaded.'));
			} finally {
				uploading--;
			}
		}
	}

	async function submit(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		const trimmed = name.trim();
		if (!trimmed || saving || uploading > 0) return;
		saving = true;
		try {
			await onsave({ name: trimmed.slice(0, 80), description: description.trim().slice(0, 2000), imageIds: [...imageIds] }, keepInLibrary);
		} finally {
			saving = false;
		}
	}
</script>

<Modal title={character ? 'Edit character' : 'New character'} {onclose} width="max-w-md" dismissable={!saving}>
	<form id="{uid}-form" class="space-y-4" onsubmit={submit}>
		<div>
			<label class="label" for="{uid}-name">Name</label>
			<input id="{uid}-name" type="text" class="field" maxlength="80" autocomplete="off" required data-autofocus bind:value={name} />
		</div>
		<div>
			<label class="label" for="{uid}-desc">Looks and personality</label>
			<textarea
				id="{uid}-desc"
				class="field resize-y"
				rows="4"
				maxlength="2000"
				placeholder="Age, build, hair, eyes, usual outfit, and how they carry themselves."
				bind:value={description}
			></textarea>
			<p class="mt-1 text-xs text-faint">The story writer uses this to keep the character the same from panel to panel.</p>
		</div>
		<div>
			<div class="mb-1 flex items-baseline justify-between">
				<span class="text-xs font-medium text-muted" id="{uid}-pics">Reference pictures</span>
				<span class="text-xs text-faint tabular-nums">{imageIds.length} / {MAX_IMAGES}</span>
			</div>
			<ul class="flex flex-wrap gap-2" aria-labelledby="{uid}-pics">
				{#each imageIds as id, i (id)}
					<li class="relative">
						<ImageThumb {id} label="Reference picture {i + 1}" class="h-16 w-16" />
						<button
							type="button"
							class="absolute -top-1.5 -right-1.5 inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border border-line-strong bg-surface-2 text-muted hover:bg-surface-3 hover:text-fg"
							aria-label="Remove reference picture {i + 1}"
							title="Remove"
							onclick={() => imageIds.splice(i, 1)}
						>
							<X size={11} />
						</button>
					</li>
				{/each}
				{#if imageIds.length < MAX_IMAGES}
					<li>
						<button
							type="button"
							class="flex h-16 w-16 cursor-pointer items-center justify-center rounded-lg border border-dashed border-line-strong text-muted transition-colors hover:bg-surface-3 hover:text-fg disabled:cursor-wait disabled:opacity-50"
							aria-label="Add a reference picture"
							title="Upload a picture"
							disabled={uploading > 0}
							onclick={() => fileInput?.click()}
						>
							<Plus size={18} class={uploading > 0 ? 'animate-pulse' : ''} />
						</button>
					</li>
				{/if}
			</ul>
			<input bind:this={fileInput} type="file" accept={IMAGE_ACCEPT} multiple hidden onchange={(e) => addImages(e.currentTarget)} />
		</div>
		{#if character === null}
			<label class="flex cursor-pointer items-center gap-2 text-sm text-fg">
				<input type="checkbox" bind:checked={keepInLibrary} />
				Also keep in my character library
			</label>
		{/if}
	</form>

	{#snippet footer()}
		<button type="button" class="btn btn-ghost btn-sm" disabled={saving} onclick={onclose}>Cancel</button>
		<button type="submit" form="{uid}-form" class="btn btn-primary btn-sm" disabled={!name.trim() || saving || uploading > 0}>
			{saving ? 'Saving…' : character ? 'Save changes' : 'Add character'}
		</button>
	{/snippet}
</Modal>
