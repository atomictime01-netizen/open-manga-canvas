<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import Copy from 'lucide-svelte/icons/copy';
	import Pencil from 'lucide-svelte/icons/pencil';
	import Plus from 'lucide-svelte/icons/plus';
	import Trash2 from 'lucide-svelte/icons/trash-2';
	import { ROUTES, type ComicPreset, type ModelInfo, type ModelsResponse } from '#lib/api/contract.ts';
	import type { LoraRef } from '#lib/engine/types.ts';
	import ConfirmDialog from '#lib/ui/site/ConfirmDialog.svelte';
	import Dialog from '#lib/ui/site/Dialog.svelte';
	import { errorMessage, send } from '#lib/ui/site/http.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const presets = $derived<ComicPreset[]>(data.presets ?? []);
	const mine = $derived(presets.filter((preset) => !preset.builtIn));
	const builtIn = $derived(presets.filter((preset) => preset.builtIn));

	/* ---------- model catalogue (for the select and for display names) ---------- */

	let models = $state<ModelInfo[]>([]);
	let defaultModel = $state('');
	let modelsFailed = $state(false);

	$effect(() => {
		let cancelled = false;
		send<ModelsResponse>(ROUTES.models)
			.then((reply) => {
				if (cancelled) return;
				models = reply?.models ?? [];
				defaultModel = reply?.defaultModel ?? models[0]?.id ?? '';
			})
			.catch(() => {
				if (!cancelled) modelsFailed = true;
			});
		return () => {
			cancelled = true;
		};
	});

	const modelName = (id: string): string => models.find((model) => model.id === id)?.name ?? id;

	/* ---------- create and edit ---------- */

	let editorOpen = $state(false);
	let editingId = $state<string | null>(null);
	let name = $state('');
	let basePrompt = $state('');
	let tags = $state('');
	let negativePrompt = $state('');
	let model = $state('');
	/** LoRAs are set in the editor; this page keeps whatever the preset already has. */
	let loras = $state<LoraRef[]>([]);
	let saving = $state(false);
	let formError = $state('');

	/** The select needs an option for the current value even when the catalogue does not list it. */
	const modelListed = $derived(models.some((entry) => entry.id === model));

	function openCreate(from?: ComicPreset) {
		editingId = null;
		name = from ? `${from.name} (copy)` : '';
		basePrompt = from?.basePrompt ?? '';
		tags = from?.tags ?? '';
		negativePrompt = from?.negativePrompt ?? '';
		model = from?.model ?? defaultModel;
		loras = from ? from.loras.map((lora) => ({ ...lora })) : [];
		formError = '';
		editorOpen = true;
	}

	function openEdit(preset: ComicPreset) {
		editingId = preset.id;
		name = preset.name;
		basePrompt = preset.basePrompt;
		tags = preset.tags;
		negativePrompt = preset.negativePrompt;
		model = preset.model;
		loras = preset.loras.map((lora) => ({ ...lora }));
		formError = '';
		editorOpen = true;
	}

	async function save() {
		if (saving) return;
		const trimmed = name.trim();
		const modelId = model.trim();
		if (!trimmed) {
			formError = 'Give the preset a name.';
			return;
		}
		if (!modelId) {
			formError = 'Choose a model.';
			return;
		}
		saving = true;
		formError = '';
		const body = {
			name: trimmed,
			basePrompt: basePrompt.trim(),
			tags: tags.trim(),
			negativePrompt: negativePrompt.trim(),
			model: modelId,
			loras: loras.map((lora) => ({ ...lora }))
		};
		try {
			if (editingId) await send(ROUTES.comicPreset(editingId), { method: 'PUT', body });
			else await send(ROUTES.comicPresets, { method: 'POST', body });
			await invalidateAll();
			editorOpen = false;
		} catch (error) {
			formError = errorMessage(error, 'Could not save the preset.');
		} finally {
			saving = false;
		}
	}

	/* ---------- delete ---------- */

	let deleteTarget = $state<ComicPreset | null>(null);
	let deleteOpen = $state(false);
	let deleteBusy = $state(false);
	let deleteError = $state('');

	function startDelete(preset: ComicPreset) {
		deleteTarget = preset;
		deleteError = '';
		deleteOpen = true;
	}

	async function confirmDelete() {
		const target = deleteTarget;
		if (!target || deleteBusy) return;
		deleteBusy = true;
		deleteError = '';
		try {
			await send(ROUTES.comicPreset(target.id), { method: 'DELETE' });
			await invalidateAll();
			deleteOpen = false;
		} catch (error) {
			deleteError = errorMessage(error, 'Could not delete the preset.');
		} finally {
			deleteBusy = false;
		}
	}
</script>

<svelte:head>
	<title>Style presets · OpenMangaCanvas</title>
</svelte:head>

{#snippet presetCard(preset: ComicPreset)}
	<li class="flex flex-col rounded-2xl border border-line bg-surface p-5">
		<div class="flex items-start justify-between gap-3">
			<h3 class="min-w-0 text-base font-semibold break-words text-fg">{preset.name}</h3>
			{#if preset.builtIn}
				<span class="chip shrink-0">Built in</span>
			{/if}
		</div>

		<dl class="mt-4 grid gap-3 text-sm">
			<div>
				<dt class="text-xs font-medium text-faint">Base prompt</dt>
				<dd class="mt-0.5 line-clamp-3 leading-relaxed text-fg">{preset.basePrompt || 'None'}</dd>
			</div>
			{#if preset.tags}
				<div>
					<dt class="text-xs font-medium text-faint">Tags</dt>
					<dd class="mt-0.5 line-clamp-2 leading-relaxed text-muted">{preset.tags}</dd>
				</div>
			{/if}
			{#if preset.negativePrompt}
				<div>
					<dt class="text-xs font-medium text-faint">Avoid</dt>
					<dd class="mt-0.5 line-clamp-2 leading-relaxed text-muted">{preset.negativePrompt}</dd>
				</div>
			{/if}
		</dl>

		<div class="mt-auto flex flex-wrap items-center justify-between gap-2 pt-5">
			<p class="min-w-0 truncate text-xs text-faint">
				Model: <span class="text-muted">{modelName(preset.model)}</span>
			</p>
			<div class="flex gap-1">
				{#if preset.builtIn}
					<button type="button" class="btn btn-quiet btn-sm" onclick={() => openCreate(preset)}>
						<Copy size={13} aria-hidden="true" />
						Copy to mine<span class="sr-only">: {preset.name}</span>
					</button>
				{:else}
					<button type="button" class="btn btn-quiet btn-sm" onclick={() => openEdit(preset)}>
						<Pencil size={13} aria-hidden="true" />
						Edit<span class="sr-only"> {preset.name}</span>
					</button>
					<button
						type="button"
						class="btn-icon h-8 w-8 hover:text-danger"
						aria-label="Delete {preset.name}"
						onclick={() => startDelete(preset)}
					>
						<Trash2 size={15} aria-hidden="true" />
					</button>
				{/if}
			</div>
		</div>
	</li>
{/snippet}

<div class="flex flex-wrap items-end justify-between gap-4">
	<div>
		<h1 class="headline text-3xl text-fg sm:text-4xl">Style presets</h1>
		<p class="mt-2 max-w-xl text-sm text-muted">
			A preset is a look you can reuse: a base prompt, tags, things to avoid and a model. Apply one to a
			comic so every panel starts from the same style.
		</p>
	</div>
	<button type="button" class="btn btn-primary" onclick={() => openCreate()}>
		<Plus size={16} aria-hidden="true" />
		New preset
	</button>
</div>

<section class="mt-10" aria-labelledby="mine-title">
	<h2 id="mine-title" class="section-title flex items-center gap-3">
		Your presets
		<span class="h-px flex-1 bg-line" aria-hidden="true"></span>
	</h2>
	{#if mine.length}
		<ul class="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
			{#each mine as preset (preset.id)}
				{@render presetCard(preset)}
			{/each}
		</ul>
	{:else}
		<div class="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-dashed border-line-strong p-6">
			<div>
				<p class="text-base font-semibold text-fg">You have not made a preset yet.</p>
				<p class="mt-1 max-w-md text-sm leading-relaxed text-muted">
					Write one from scratch, or copy a built-in preset below and change it.
				</p>
			</div>
			<button type="button" class="btn btn-ghost" onclick={() => openCreate()}>
				<Plus size={16} aria-hidden="true" />
				New preset
			</button>
		</div>
	{/if}
</section>

{#if builtIn.length}
	<section class="mt-12" aria-labelledby="builtin-title">
		<h2 id="builtin-title" class="section-title flex items-center gap-3">
			Built in
			<span class="h-px flex-1 bg-line" aria-hidden="true"></span>
		</h2>
		<p class="mt-3 text-sm text-muted">These come with OpenMangaCanvas and cannot be changed. Copy one to make your own version.</p>
		<ul class="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
			{#each builtIn as preset (preset.id)}
				{@render presetCard(preset)}
			{/each}
		</ul>
	</section>
{/if}

<Dialog bind:open={editorOpen} title={editingId ? 'Edit preset' : 'New preset'} size="lg">
	<form
		id="preset-form"
		class="grid gap-5"
		onsubmit={(event) => {
			event.preventDefault();
			void save();
		}}
	>
		<div class="grid gap-5 sm:grid-cols-2">
			<div>
				<label class="label" for="preset-name">Name</label>
				<input id="preset-name" class="field" type="text" maxlength="80" autocomplete="off" bind:value={name} required />
			</div>
			<div>
				<label class="label" for="preset-model">Model</label>
				{#if models.length}
					<select id="preset-model" class="field" bind:value={model} required>
						{#if !model}
							<option value="" disabled>Choose a model</option>
						{:else if !modelListed}
							<option value={model}>{model} (not in the current list)</option>
						{/if}
						{#each models as entry (entry.id)}
							<option value={entry.id}>{entry.name}</option>
						{/each}
					</select>
				{:else}
					<input
						id="preset-model"
						class="field"
						type="text"
						maxlength="80"
						autocomplete="off"
						placeholder="Model id"
						bind:value={model}
						required
						aria-describedby={modelsFailed ? 'preset-model-help' : undefined}
					/>
					{#if modelsFailed}
						<p id="preset-model-help" class="mt-1.5 text-xs text-faint">
							The model list could not be loaded, so type the model id.
						</p>
					{/if}
				{/if}
			</div>
		</div>

		<div>
			<label class="label" for="preset-base">Base prompt</label>
			<textarea
				id="preset-base"
				class="field min-h-24 resize-y leading-relaxed"
				maxlength="2000"
				placeholder="The overall look, in a sentence or two."
				bind:value={basePrompt}
			></textarea>
		</div>
		<div>
			<label class="label" for="preset-tags">Tags</label>
			<textarea
				id="preset-tags"
				class="field min-h-16 resize-y leading-relaxed"
				maxlength="1000"
				placeholder="Comma-separated: line style, shading, colour, camera."
				bind:value={tags}
			></textarea>
		</div>
		<div>
			<label class="label" for="preset-negative">Negative prompt</label>
			<textarea
				id="preset-negative"
				class="field min-h-16 resize-y leading-relaxed"
				maxlength="1000"
				placeholder="What the art should avoid."
				bind:value={negativePrompt}
				aria-describedby="preset-negative-help"
			></textarea>
			<p id="preset-negative-help" class="mt-1.5 text-xs text-faint">Only some models use a negative prompt.</p>
		</div>

		{#if formError}
			<p class="text-sm text-danger" role="alert">{formError}</p>
		{/if}
	</form>
	{#snippet footer()}
		<button type="button" class="btn btn-ghost" onclick={() => (editorOpen = false)} disabled={saving}>Cancel</button>
		<button type="submit" form="preset-form" class="btn btn-primary" disabled={saving}>
			{saving ? 'Saving…' : editingId ? 'Save changes' : 'Create preset'}
		</button>
	{/snippet}
</Dialog>

<ConfirmDialog
	bind:open={deleteOpen}
	title="Delete this preset?"
	message={deleteTarget ? `"${deleteTarget.name}" will be removed from your presets. This cannot be undone.` : ''}
	confirmLabel="Delete preset"
	danger
	busy={deleteBusy}
	error={deleteError}
	onconfirm={confirmDelete}
/>
