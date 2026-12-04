<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import ImagePlus from 'lucide-svelte/icons/image-plus';
	import Pencil from 'lucide-svelte/icons/pencil';
	import Plus from 'lucide-svelte/icons/plus';
	import Trash2 from 'lucide-svelte/icons/trash-2';
	import X from 'lucide-svelte/icons/x';
	import { ROUTES, SIGNED_URL_BATCH, type SignedUrlsResponse, type UploadImageResponse } from '#lib/api/contract.ts';
	import type { Character } from '#lib/engine/types.ts';
	import ConfirmDialog from '#lib/ui/site/ConfirmDialog.svelte';
	import Dialog from '#lib/ui/site/Dialog.svelte';
	import { errorMessage, send } from '#lib/ui/site/http.ts';
	import type { PageProps } from './$types';

	const MAX_IMAGES = 4;
	const ACCEPT = 'image/png,image/jpeg,image/webp';

	let { data }: PageProps = $props();

	const characters = $derived<Character[]>(data.characters ?? []);

	/* ---------- reference image URLs ---------- */

	let urls = $state<Record<string, string>>({});
	/** Ids already asked for, so the effect below never asks twice. Not reactive on purpose. */
	const requested = new Set<string>();

	async function fetchUrls(ids: string[]) {
		for (let i = 0; i < ids.length; i += SIGNED_URL_BATCH) {
			const batch = ids.slice(i, i + SIGNED_URL_BATCH);
			try {
				const reply = await send<SignedUrlsResponse>(`${ROUTES.image}?ids=${batch.map(encodeURIComponent).join(',')}`);
				urls = { ...urls, ...(reply?.urls ?? {}) };
			} catch {
				// Leave the placeholders in place; a later change will ask again.
				for (const id of batch) requested.delete(id);
			}
		}
	}

	$effect(() => {
		const missing: string[] = [];
		for (const character of characters) {
			for (const id of character.imageIds) {
				if (!requested.has(id)) {
					requested.add(id);
					missing.push(id);
				}
			}
		}
		if (missing.length) void fetchUrls(missing);
	});

	/* ---------- create and edit ---------- */

	let editorOpen = $state(false);
	let editingId = $state<string | null>(null);
	let name = $state('');
	let description = $state('');
	let imageIds = $state<string[]>([]);
	let saving = $state(false);
	let uploading = $state(0);
	let formError = $state('');
	let fileInput = $state<HTMLInputElement>();

	const canAddImage = $derived(imageIds.length + uploading < MAX_IMAGES);

	function openCreate() {
		editingId = null;
		name = '';
		description = '';
		imageIds = [];
		formError = '';
		editorOpen = true;
	}

	function openEdit(character: Character) {
		editingId = character.id;
		name = character.name;
		description = character.description;
		imageIds = [...character.imageIds];
		formError = '';
		editorOpen = true;
	}

	async function onFiles(event: Event & { currentTarget: HTMLInputElement }) {
		const input = event.currentTarget;
		const files = Array.from(input.files ?? []);
		input.value = '';
		if (!files.length) return;

		const room = MAX_IMAGES - imageIds.length - uploading;
		const accepted = files.slice(0, Math.max(0, room));
		formError = files.length > accepted.length ? `A character can have up to ${MAX_IMAGES} reference images.` : '';

		for (const file of accepted) {
			uploading += 1;
			try {
				const form = new FormData();
				form.append('file', file);
				const reply = await send<UploadImageResponse>(ROUTES.image, { form });
				// Show the local file straight away instead of waiting for a signed URL.
				requested.add(reply.id);
				urls = { ...urls, [reply.id]: URL.createObjectURL(file) };
				imageIds = [...imageIds, reply.id];
			} catch (error) {
				formError = errorMessage(error, `Could not upload "${file.name}".`);
			} finally {
				uploading -= 1;
			}
		}
	}

	function removeImage(id: string) {
		imageIds = imageIds.filter((existing) => existing !== id);
	}

	async function save() {
		if (saving) return;
		const trimmed = name.trim();
		if (!trimmed) {
			formError = 'Give the character a name.';
			return;
		}
		if (uploading > 0) {
			formError = 'Wait for the images to finish uploading.';
			return;
		}
		saving = true;
		formError = '';
		const body = { name: trimmed, description: description.trim(), imageIds: [...imageIds] };
		try {
			if (editingId) await send(ROUTES.character(editingId), { method: 'PUT', body });
			else await send(ROUTES.characters, { method: 'POST', body });
			await invalidateAll();
			editorOpen = false;
		} catch (error) {
			formError = errorMessage(error, 'Could not save the character.');
		} finally {
			saving = false;
		}
	}

	/* ---------- delete ---------- */

	let deleteTarget = $state<Character | null>(null);
	let deleteOpen = $state(false);
	let deleteBusy = $state(false);
	let deleteError = $state('');

	function startDelete(character: Character) {
		deleteTarget = character;
		deleteError = '';
		deleteOpen = true;
	}

	async function confirmDelete() {
		const target = deleteTarget;
		if (!target || deleteBusy) return;
		deleteBusy = true;
		deleteError = '';
		try {
			await send(ROUTES.character(target.id), { method: 'DELETE' });
			await invalidateAll();
			deleteOpen = false;
		} catch (error) {
			deleteError = errorMessage(error, 'Could not delete the character.');
		} finally {
			deleteBusy = false;
		}
	}
</script>

<svelte:head>
	<title>Characters · OpenMangaCanvas</title>
</svelte:head>

{#snippet silhouette()}
	<svg viewBox="0 0 48 48" class="h-full w-full" aria-hidden="true" focusable="false">
		<rect width="48" height="48" fill="#182026" />
		<circle cx="24" cy="19" r="8" fill="#3b4952" />
		<path d="M8 48 C8 35 16 30 24 30 C32 30 40 35 40 48 Z" fill="#3b4952" />
	</svg>
{/snippet}

<div class="flex flex-wrap items-end justify-between gap-4">
	<div>
		<h1 class="headline text-3xl text-fg sm:text-4xl">Characters</h1>
		<p class="mt-2 max-w-xl text-sm text-muted">
			Describe your cast once and add reference images. Pick them when you write a story, so every panel
			is drawn from the same description.
		</p>
	</div>
	<button type="button" class="btn btn-primary" onclick={openCreate}>
		<Plus size={16} aria-hidden="true" />
		New character
	</button>
</div>

{#if characters.length === 0}
	<section class="mt-10 rounded-2xl border border-line bg-surface p-6 sm:p-10" aria-labelledby="empty-title">
		<div class="grid items-center gap-8 md:grid-cols-[auto_1fr]">
			<div class="mx-auto flex gap-2" aria-hidden="true">
				<div class="h-24 w-20 overflow-hidden border-2 border-fg">{@render silhouette()}</div>
				<div class="mt-4 h-24 w-20 overflow-hidden border-2 border-brand-hover">{@render silhouette()}</div>
			</div>
			<div>
				<h2 id="empty-title" class="headline text-2xl text-fg sm:text-3xl">No characters yet.</h2>
				<p class="mt-3 max-w-md text-sm leading-relaxed text-muted">
					Start with your lead. Give them a name, a short description of how they look, and up to four
					reference images.
				</p>
				<button type="button" class="btn btn-primary mt-6" onclick={openCreate}>
					<Plus size={16} aria-hidden="true" />
					New character
				</button>
			</div>
		</div>
	</section>
{:else}
	<ul class="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
		{#each characters as character (character.id)}
			<li class="flex flex-col rounded-2xl border border-line bg-surface p-4">
				<div class="flex gap-4">
					<div class="h-24 w-20 shrink-0 overflow-hidden rounded-lg border border-line bg-surface-2">
						{#if character.imageIds[0] && urls[character.imageIds[0]]}
							<img src={urls[character.imageIds[0]]} alt="" loading="lazy" class="h-full w-full object-cover" />
						{:else}
							{@render silhouette()}
						{/if}
					</div>
					<div class="min-w-0 flex-1">
						<h2 class="truncate text-base font-semibold text-fg" title={character.name}>{character.name}</h2>
						<p class="mt-1 line-clamp-3 text-sm leading-relaxed text-muted">
							{character.description || 'No description yet.'}
						</p>
					</div>
				</div>

				{#if character.imageIds.length > 1}
					<ul class="mt-3 flex gap-2" aria-label="More reference images">
						{#each character.imageIds.slice(1, MAX_IMAGES) as id (id)}
							<li class="h-12 w-12 overflow-hidden rounded-md border border-line bg-surface-2">
								{#if urls[id]}
									<img src={urls[id]} alt="" loading="lazy" class="h-full w-full object-cover" />
								{/if}
							</li>
						{/each}
						{#if character.imageIds.length > MAX_IMAGES}
							<li class="flex h-12 items-center px-1 text-xs text-faint">+{character.imageIds.length - MAX_IMAGES}</li>
						{/if}
					</ul>
				{/if}

				<div class="mt-auto flex items-center justify-between gap-2 pt-4">
					<p class="text-xs text-faint">
						{character.imageIds.length}
						{character.imageIds.length === 1 ? 'reference image' : 'reference images'}
					</p>
					<div class="flex gap-1">
						<button type="button" class="btn btn-quiet btn-sm" onclick={() => openEdit(character)}>
							<Pencil size={13} aria-hidden="true" />
							Edit<span class="sr-only"> {character.name}</span>
						</button>
						<button
							type="button"
							class="btn-icon h-8 w-8 hover:text-danger"
							aria-label="Delete {character.name}"
							onclick={() => startDelete(character)}
						>
							<Trash2 size={15} aria-hidden="true" />
						</button>
					</div>
				</div>
			</li>
		{/each}
	</ul>
{/if}

<Dialog
	bind:open={editorOpen}
	title={editingId ? 'Edit character' : 'New character'}
	description="The description and images are sent along when a story is drawn."
>
	<form
		id="character-form"
		class="grid gap-5"
		onsubmit={(event) => {
			event.preventDefault();
			void save();
		}}
	>
		<div>
			<label class="label" for="character-name">Name</label>
			<input id="character-name" class="field" type="text" maxlength="80" autocomplete="off" bind:value={name} required />
		</div>
		<div>
			<label class="label" for="character-description">Description</label>
			<textarea
				id="character-description"
				class="field min-h-28 resize-y leading-relaxed"
				maxlength="2000"
				placeholder="Age, build, hair, clothes, anything that should stay the same from panel to panel."
				bind:value={description}
			></textarea>
		</div>

		<fieldset>
			<legend class="label">Reference images ({imageIds.length} of {MAX_IMAGES})</legend>
			<ul class="mt-1 grid grid-cols-4 gap-2">
				{#each imageIds as id, i (id)}
					<li class="relative aspect-[4/5] overflow-hidden rounded-lg border border-line bg-surface-2">
						{#if urls[id]}
							<img src={urls[id]} alt="Reference image {i + 1}" class="h-full w-full object-cover" />
						{:else}
							{@render silhouette()}
						{/if}
						<button
							type="button"
							class="absolute top-1 right-1 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-black/75 text-white hover:bg-brand"
							aria-label="Remove reference image {i + 1}"
							onclick={() => removeImage(id)}
						>
							<X size={13} aria-hidden="true" />
						</button>
					</li>
				{/each}
				{#if uploading > 0}
					<li class="flex aspect-[4/5] items-center justify-center rounded-lg border border-dashed border-line-strong text-xs text-muted" role="status">
						Uploading…
					</li>
				{/if}
				{#if canAddImage}
					<li>
						<button
							type="button"
							class="flex aspect-[4/5] w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-line-strong text-xs font-medium text-muted transition-colors hover:border-brand-hover hover:text-fg"
							onclick={() => fileInput?.click()}
						>
							<ImagePlus size={18} aria-hidden="true" />
							Add image
						</button>
					</li>
				{/if}
			</ul>
			<input bind:this={fileInput} type="file" accept={ACCEPT} multiple class="hidden" tabindex="-1" onchange={onFiles} />
			<p class="mt-2 text-xs text-faint">PNG, JPEG or WebP.</p>
		</fieldset>

		{#if formError}
			<p class="text-sm text-danger" role="alert">{formError}</p>
		{/if}
	</form>
	{#snippet footer()}
		<button type="button" class="btn btn-ghost" onclick={() => (editorOpen = false)} disabled={saving}>Cancel</button>
		<button type="submit" form="character-form" class="btn btn-primary" disabled={saving || uploading > 0}>
			{saving ? 'Saving…' : editingId ? 'Save changes' : 'Create character'}
		</button>
	{/snippet}
</Dialog>

<ConfirmDialog
	bind:open={deleteOpen}
	title="Delete this character?"
	message={deleteTarget
		? `"${deleteTarget.name}" will be removed from your library. Comics that already use them are not changed.`
		: ''}
	confirmLabel="Delete character"
	danger
	busy={deleteBusy}
	error={deleteError}
	onconfirm={confirmDelete}
/>
