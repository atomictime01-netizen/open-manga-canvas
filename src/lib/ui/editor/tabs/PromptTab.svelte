<script lang="ts">
	/**
	 * Text-to-image settings. Every field writes to `session.prompt`, which all "generate" buttons in
	 * the editor share.
	 */
	import { onMount } from 'svelte';
	import BookmarkPlus from 'lucide-svelte/icons/bookmark-plus';
	import KeyRound from 'lucide-svelte/icons/key-round';
	import Plus from 'lucide-svelte/icons/plus';
	import Sparkles from 'lucide-svelte/icons/sparkles';
	import Trash2 from 'lucide-svelte/icons/trash-2';
	import X from 'lucide-svelte/icons/x';
	import { api } from '../../../api/client';
	import type { ModelFamily, ModelInfo, SavedPrompt } from '../../../api/contract';
	import { providerName } from '../../../api/providers';
	import { GENERATION_SIZES } from '../../../engine/constants';
	import { getEditorSession } from '../session.svelte';
	import ImageThumb from '../shell/ImageThumb.svelte';
	import Switch from '../shell/Switch.svelte';
	import { autoGenerationSize, generateFromPrompt, targetPanel } from '../shell/actions.svelte';
	import { getShellUi } from '../shell/ui.svelte';
	import { IMAGE_ACCEPT, clampNumber, errorMessage, formatCredits, imageFiles, layerLabel } from '../shell/util';

	const session = getEditorSession();
	const ui = getShellUi();
	const uid = $props.id();

	const FAMILY_LABELS: Record<ModelFamily, string> = {
		sdxl: 'Illustration models',
		flux: 'Flux models',
		gpt: 'GPT Image models',
		'nano-banana': 'Nano Banana models'
	};
	const MAX_SEED = 2_147_483_647;

	/* ----- model ----- */

	const model = $derived(session.modelInfo(session.prompt.model));
	const groups = $derived.by(() => {
		const byFamily = new Map<ModelFamily, ModelInfo[]>();
		for (const m of session.models.models) byFamily.set(m.family, [...(byFamily.get(m.family) ?? []), m]);
		return [...byFamily.entries()].map(([family, models]) => ({ family, label: FAMILY_LABELS[family] ?? family, models }));
	});
	/** Step count and guidance only mean something to diffusion models. */
	const tunable = $derived(model?.family === 'sdxl' || model?.family === 'flux');

	function chooseModel(id: string): void {
		const next = session.modelInfo(id);
		if (next) session.applyModelDefaults(next);
	}

	/* ----- LoRAs ----- */

	const loraChoices = $derived(model?.supportsLoras ? session.models.loras.filter((l) => l.family === model.family) : []);
	const loraAvailable = $derived(loraChoices.filter((l) => !session.prompt.loras.some((s) => s.id === l.id)));

	function loraName(id: string): string {
		return session.models.loras.find((l) => l.id === id)?.name ?? id;
	}
	function loraHint(id: string): string {
		const words = session.models.loras.find((l) => l.id === id)?.triggerWords ?? [];
		return words.length ? `Trigger words: ${words.join(', ')}` : '';
	}
	function addLora(select: HTMLSelectElement): void {
		const id = select.value;
		select.value = '';
		if (id && !session.prompt.loras.some((l) => l.id === id)) session.prompt.loras.push({ id, weight: 0.8 });
	}
	function setLoraWeight(index: number, raw: string): void {
		const value = Number(raw);
		if (Number.isFinite(value)) session.prompt.loras[index].weight = clampNumber(Math.round(value * 100) / 100, 0, 2);
	}

	/* ----- reference images ----- */

	const refLimit = $derived(model?.referenceLimit ?? 0);
	let refInput = $state<HTMLInputElement | null>(null);
	let uploading = $state(0);

	async function addReferences(input: HTMLInputElement): Promise<void> {
		const files = imageFiles(input.files);
		input.value = '';
		const room = refLimit - session.prompt.referenceImageIds.length;
		if (files.length > room) session.toast('info', `This model takes up to ${refLimit} reference ${refLimit === 1 ? 'image' : 'images'}.`);
		for (const file of files.slice(0, Math.max(0, room))) {
			uploading++;
			try {
				const stored = await session.images.upload(file);
				if (session.prompt.referenceImageIds.length < refLimit && !session.prompt.referenceImageIds.includes(stored.id)) {
					session.prompt.referenceImageIds.push(stored.id);
				}
			} catch (err) {
				session.toast('error', errorMessage(err, 'That image could not be uploaded.'));
			} finally {
				uploading--;
			}
		}
	}

	function removeReference(id: string): void {
		session.prompt.referenceImageIds = session.prompt.referenceImageIds.filter((x) => x !== id);
	}

	/* ----- size, count, seed ----- */

	const auto = $derived(session.read(() => autoGenerationSize(session)));
	const sizeValue = $derived(session.prompt.width && session.prompt.height ? `${session.prompt.width}x${session.prompt.height}` : 'auto');

	function chooseSize(value: string): void {
		const match = /^(\d+)x(\d+)$/.exec(value);
		session.prompt.width = match ? Number(match[1]) : undefined;
		session.prompt.height = match ? Number(match[2]) : undefined;
	}
	function ratioLabel(width: number, height: number): string {
		if (width === height) return 'square';
		return width > height ? 'wide' : 'tall';
	}

	const randomSeed = $derived(session.prompt.seed < 0);
	function setRandomSeed(random: boolean): void {
		session.prompt.seed = random ? -1 : Math.floor(Math.random() * MAX_SEED);
	}
	function setSeed(raw: string): void {
		const value = Math.floor(Number(raw));
		if (Number.isFinite(value)) session.prompt.seed = clampNumber(value, 0, MAX_SEED);
	}

	/* ----- saved prompts ----- */

	let saved = $state<SavedPrompt[]>([]);
	let savedState = $state<'loading' | 'ready' | 'error'>('loading');
	let naming = $state(false);
	let newName = $state('');
	let savingPrompt = $state(false);

	async function loadSaved(): Promise<void> {
		savedState = 'loading';
		try {
			saved = await api.prompts.list();
			savedState = 'ready';
		} catch {
			savedState = 'error';
		}
	}

	function startNaming(): void {
		newName = session.prompt.prompt.trim().split(/\s+/).slice(0, 5).join(' ').slice(0, 60);
		naming = true;
	}

	async function savePrompt(e: SubmitEvent): Promise<void> {
		e.preventDefault();
		const name = newName.trim();
		if (!name || savingPrompt) return;
		savingPrompt = true;
		try {
			const created = await api.prompts.create({
				name,
				prompt: session.prompt.prompt,
				negativePrompt: session.prompt.negativePrompt
			});
			saved = [created, ...saved];
			naming = false;
			newName = '';
		} catch (err) {
			session.toast('error', errorMessage(err, 'The prompt could not be saved.'));
		} finally {
			savingPrompt = false;
		}
	}

	function useSaved(item: SavedPrompt): void {
		session.prompt.prompt = item.prompt;
		if (model?.supportsNegativePrompt) session.prompt.negativePrompt = item.negativePrompt ?? '';
	}

	async function deleteSaved(item: SavedPrompt): Promise<void> {
		const before = saved;
		saved = saved.filter((s) => s.id !== item.id);
		try {
			await api.prompts.delete(item.id);
		} catch (err) {
			saved = before;
			session.toast('error', errorMessage(err, 'The saved prompt could not be deleted.'));
		}
	}

	/* ----- generate ----- */

	let promptField = $state<HTMLTextAreaElement | null>(null);
	let starting = $state(false);

	const cost = $derived(session.manager.estimateCost('txt2img', { model: session.prompt.model, count: session.prompt.count }));
	const targetName = $derived(
		session.read(() => {
			const panel = targetPanel(session);
			return panel ? layerLabel(panel) : null;
		})
	);
	const canGenerate = $derived(!!model && session.prompt.prompt.trim().length > 0);

	/* ----- who draws ----- */

	const route = $derived(session.routeFor('txt2img'));
	const ownKey = $derived(!!route && !('error' in route) && route.billing === 'user');
	const drawer = $derived.by(() => {
		if (!route) return null;
		if ('error' in route) return { text: route.error, tone: 'text-danger', action: 'API keys' };
		if (route.provider === 'placeholder') return { text: 'Placeholder pictures. Add an API key to generate real images.', tone: 'text-warn', action: 'Add key' };
		const name = providerName(route.provider);
		if (route.billing === 'user') return { text: `Drawn by ${name} with your key. ${name} bills you directly.`, tone: 'text-muted', action: 'Change' };
		return { text: `Drawn by ${name} on this server's account.`, tone: 'text-muted', action: 'Use my key' };
	});

	async function generate(): Promise<void> {
		if (starting) return;
		if (!session.prompt.prompt.trim()) {
			session.rightTab = 'prompt';
			ui.revealRight();
			session.toast('info', 'Write a prompt first.');
			requestAnimationFrame(() => promptField?.focus());
			return;
		}
		// Several generations may run side by side, so the button is only held for a moment (against
		// double clicks), not until the picture arrives.
		starting = true;
		setTimeout(() => (starting = false), 600);
		void generateFromPrompt(session);
	}

	function onPromptKey(e: KeyboardEvent): void {
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
			e.preventDefault();
			void generate();
		}
	}

	onMount(() => {
		void loadSaved();
		return session.editor.on('SHORTCUT', (payload) => {
			if (payload?.name === 'generate') void generate();
		});
	});
</script>

<div class="flex min-h-full flex-col">
	<div class="flex flex-1 flex-col gap-4 p-4">
		<div>
			<label class="label" for="{uid}-prompt">Prompt</label>
			<textarea
				bind:this={promptField}
				id="{uid}-prompt"
				class="field min-h-28 resize-y leading-relaxed"
				rows="5"
				placeholder="Describe the picture: who is in it, what they are doing, where, and the mood."
				bind:value={session.prompt.prompt}
				onkeydown={onPromptKey}
			></textarea>
		</div>

		{#if model?.supportsNegativePrompt}
			<div>
				<label class="label" for="{uid}-negative">Leave out</label>
				<textarea
					id="{uid}-negative"
					class="field resize-y"
					rows="2"
					placeholder="Things the picture should not contain"
					bind:value={session.prompt.negativePrompt}
				></textarea>
			</div>
		{/if}

		<div>
			<label class="label" for="{uid}-model">Model</label>
			<select id="{uid}-model" class="field" value={session.prompt.model} onchange={(e) => chooseModel(e.currentTarget.value)}>
				{#each groups as group (group.family)}
					<optgroup label={group.label}>
						{#each group.models as m (m.id)}
							<option value={m.id}>{m.name} · {formatCredits(m.cost)} cr</option>
						{/each}
					</optgroup>
				{/each}
			</select>
			{#if model}
				<p class="mt-1.5 text-xs leading-relaxed text-faint">
					{model.description}
					{#if model.slow}<span class="text-muted">Takes longer than most.</span>{/if}
				</p>
			{:else}
				<p class="mt-1.5 text-xs text-danger">No image model is available right now.</p>
			{/if}
		</div>

		{#if refLimit > 0}
			<div>
				<div class="mb-1 flex items-baseline justify-between">
					<span class="text-xs font-medium text-muted" id="{uid}-refs">Reference images</span>
					<span class="text-xs text-faint tabular-nums">{session.prompt.referenceImageIds.length} / {refLimit}</span>
				</div>
				<ul class="flex flex-wrap gap-2" aria-labelledby="{uid}-refs">
					{#each session.prompt.referenceImageIds as id, i (id)}
						<li class="relative">
							<ImageThumb {id} label="Reference image {i + 1}" />
							<button
								type="button"
								class="absolute -top-1.5 -right-1.5 inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border border-line-strong bg-surface-2 text-muted hover:bg-surface-3 hover:text-fg"
								aria-label="Remove reference image {i + 1}"
								title="Remove"
								onclick={() => removeReference(id)}
							>
								<X size={11} />
							</button>
						</li>
					{/each}
					{#if session.prompt.referenceImageIds.length < refLimit}
						<li>
							<button
								type="button"
								class="flex h-14 w-14 cursor-pointer items-center justify-center rounded-lg border border-dashed border-line-strong text-muted transition-colors hover:bg-surface-3 hover:text-fg disabled:cursor-wait disabled:opacity-50"
								aria-label="Add a reference image"
								title="Upload a reference image"
								disabled={uploading > 0}
								onclick={() => refInput?.click()}
							>
								<Plus size={18} class={uploading > 0 ? 'animate-pulse' : ''} />
							</button>
						</li>
					{/if}
				</ul>
				<input bind:this={refInput} type="file" accept={IMAGE_ACCEPT} multiple hidden onchange={(e) => addReferences(e.currentTarget)} />
				<p class="mt-1.5 text-xs text-faint">Pictures the model should follow for a character, an outfit or a style.</p>
			</div>
		{/if}

		{#if model?.supportsLoras && loraChoices.length}
			<div>
				<label class="label" for="{uid}-lora">Style add-ons (LoRA)</label>
				{#if session.prompt.loras.length}
					<ul class="mb-2 flex flex-col gap-1.5">
						{#each session.prompt.loras as lora, i (lora.id)}
							<li class="chip is-active w-full justify-between rounded-lg py-1 pr-1" title={loraHint(lora.id)}>
								<span class="min-w-0 truncate">{loraName(lora.id)}</span>
								<span class="flex shrink-0 items-center gap-1">
									<input
										type="number"
										class="w-14 rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-right text-xs text-fg tabular-nums focus:border-brand-hover focus:outline-none"
										aria-label="Weight of {loraName(lora.id)}"
										min="0"
										max="2"
										step="0.05"
										value={lora.weight}
										onchange={(e) => setLoraWeight(i, e.currentTarget.value)}
									/>
									<button
										type="button"
										class="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md hover:bg-surface-3 hover:text-fg"
										aria-label="Remove {loraName(lora.id)}"
										title="Remove"
										onclick={() => session.prompt.loras.splice(i, 1)}
									>
										<X size={12} />
									</button>
								</span>
							</li>
						{/each}
					</ul>
				{/if}
				<select id="{uid}-lora" class="field" value="" disabled={!loraAvailable.length} onchange={(e) => addLora(e.currentTarget)}>
					<option value="">{loraAvailable.length ? 'Add a style add-on…' : 'All add-ons are in use'}</option>
					{#each loraAvailable as l (l.id)}
						<option value={l.id}>{l.name}</option>
					{/each}
				</select>
			</div>
		{/if}

		<div class="grid grid-cols-[1fr_auto] gap-3">
			<div class="min-w-0">
				<label class="label" for="{uid}-size">Size</label>
				<select id="{uid}-size" class="field" value={sizeValue} onchange={(e) => chooseSize(e.currentTarget.value)}>
					<option value="auto">Auto · {auto.size.width} × {auto.size.height}</option>
					{#each GENERATION_SIZES as s (`${s.width}x${s.height}`)}
						<option value="{s.width}x{s.height}">{s.width} × {s.height} · {ratioLabel(s.width, s.height)}</option>
					{/each}
				</select>
			</div>
			<fieldset>
				<legend class="label">Images</legend>
				<div class="flex overflow-hidden rounded-lg border border-line">
					{#each [1, 2, 3, 4] as n (n)}
						<label
							class="flex h-[38px] w-9 cursor-pointer items-center justify-center border-l border-line text-sm transition-colors first:border-l-0 has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-brand-hover
								{session.prompt.count === n ? 'bg-brand-soft font-semibold text-brand-text' : 'bg-surface-2 text-muted hover:bg-surface-3 hover:text-fg'}"
						>
							<input type="radio" class="sr-only" name="{uid}-count" value={n} bind:group={session.prompt.count} />
							{n}
						</label>
					{/each}
				</div>
			</fieldset>
		</div>
		{#if sizeValue === 'auto'}
			<p class="-mt-2 text-xs text-faint">
				{auto.fromPanel ? 'Auto picks the size closest to the shape of the selected panel.' : 'Auto makes a square picture. Select a panel to match its shape.'}
			</p>
		{/if}

		<details class="group rounded-lg border border-line">
			<summary class="cursor-pointer rounded-lg px-3 py-2 text-xs font-medium text-muted select-none hover:text-fg pointer-coarse:py-3 pointer-coarse:text-sm">Fine-tuning</summary>
			<div class="flex flex-col gap-3 border-t border-line p-3">
				{#if tunable}
					<div>
						<label class="label flex justify-between" for="{uid}-steps">
							<span>Steps</span><span class="text-fg tabular-nums">{session.prompt.steps}</span>
						</label>
						<input id="{uid}-steps" type="range" class="w-full" min="1" max="60" step="1" bind:value={session.prompt.steps} />
					</div>
					<div>
						<label class="label flex justify-between" for="{uid}-guidance">
							<span>Prompt strength</span><span class="text-fg tabular-nums">{session.prompt.guidance}</span>
						</label>
						<input id="{uid}-guidance" type="range" class="w-full" min="0" max="20" step="0.5" bind:value={session.prompt.guidance} />
					</div>
				{/if}

				<div>
					<label class="label" for="{uid}-seed">Seed</label>
					<div class="flex items-center gap-2">
						<input
							id="{uid}-seed"
							type="number"
							class="field tabular-nums"
							min="0"
							max={MAX_SEED}
							step="1"
							disabled={randomSeed}
							placeholder="Random"
							value={randomSeed ? '' : session.prompt.seed}
							onchange={(e) => setSeed(e.currentTarget.value)}
						/>
						<label class="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-muted pointer-coarse:min-h-10 pointer-coarse:gap-2">
							<input type="checkbox" checked={randomSeed} onchange={(e) => setRandomSeed(e.currentTarget.checked)} />
							Random
						</label>
					</div>
					<p class="mt-1 text-xs text-faint">The same seed with the same settings gives the same picture.</p>
				</div>

				<Switch
					checked={session.prompt.qualityTags}
					label="Add quality tags"
					hint="Appends the wording this model responds to best."
					onchange={(v) => (session.prompt.qualityTags = v)}
				/>
			</div>
		</details>

		<details class="rounded-lg border border-line">
			<summary class="cursor-pointer rounded-lg px-3 py-2 text-xs font-medium text-muted select-none hover:text-fg pointer-coarse:py-3 pointer-coarse:text-sm">
				Saved prompts{#if savedState === 'ready' && saved.length}<span class="ml-1 text-faint tabular-nums">{saved.length}</span>{/if}
			</summary>
			<div class="border-t border-line p-3">
				{#if savedState === 'loading'}
					<p class="text-xs text-faint">Loading…</p>
				{:else if savedState === 'error'}
					<p class="text-xs text-muted">
						Your saved prompts could not be loaded.
						<button type="button" class="cursor-pointer rounded text-brand-text underline-offset-2 hover:underline" onclick={loadSaved}>Try again</button>
					</p>
				{:else}
					{#if saved.length}
						<ul class="mb-3 flex flex-col gap-1">
							{#each saved as item (item.id)}
								<li class="flex items-center gap-1 rounded-md hover:bg-surface-2">
									<button
										type="button"
										class="min-w-0 flex-1 cursor-pointer rounded-md px-2 py-1.5 text-left"
										title={item.prompt}
										onclick={() => useSaved(item)}
									>
										<span class="block truncate text-xs font-medium text-fg">{item.name}</span>
										<span class="block truncate text-xs text-faint">{item.prompt}</span>
									</button>
									<button
										type="button"
										class="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-faint hover:bg-surface-3 hover:text-danger"
										aria-label="Delete saved prompt {item.name}"
										title="Delete"
										onclick={() => deleteSaved(item)}
									>
										<Trash2 size={13} />
									</button>
								</li>
							{/each}
						</ul>
					{:else}
						<p class="mb-3 text-xs text-faint">Nothing saved yet. Keep prompts you want to reuse here.</p>
					{/if}

					{#if naming}
						<form class="flex gap-2" onsubmit={savePrompt}>
							<input
								type="text"
								class="field"
								aria-label="Name for this prompt"
								placeholder="Name"
								maxlength="60"
								bind:value={newName}
								{@attach (node) => node.focus()}
							/>
							<button type="submit" class="btn btn-quiet btn-sm shrink-0" disabled={!newName.trim() || savingPrompt}>Save</button>
							<button type="button" class="btn-icon shrink-0" aria-label="Cancel" title="Cancel" onclick={() => (naming = false)}>
								<X size={16} />
							</button>
						</form>
					{:else}
						<button type="button" class="btn btn-ghost btn-sm w-full" disabled={!session.prompt.prompt.trim()} onclick={startNaming}>
							<BookmarkPlus size={14} />
							Save the current prompt
						</button>
					{/if}
				{/if}
			</div>
		</details>
	</div>

	<div class="sticky bottom-0 border-t border-line bg-surface p-4">
		<div class="mb-2 flex items-baseline justify-between gap-3 text-xs">
			<span class="min-w-0 truncate text-muted">
				{targetName ? `Goes into ${targetName}` : 'Adds a new layer'}
			</span>
			<span class="shrink-0 text-muted tabular-nums">
				{#if ownKey}
					<span class="font-semibold text-fg">0</span> credits
				{:else}
					About <span class="font-semibold text-fg">{formatCredits(cost)}</span>
					{cost === 1 ? 'credit' : 'credits'}
				{/if}
			</span>
		</div>
		<button type="button" class="btn btn-primary w-full" disabled={!canGenerate || starting} title="Generate (G, or Ctrl+Enter in the prompt)" onclick={generate}>
			<Sparkles size={16} />
			Generate
		</button>
		{#if drawer}
			<p class="mt-2 flex items-center gap-1.5 text-xs {drawer.tone}">
				<KeyRound size={13} class="shrink-0" />
				<span class="min-w-0 flex-1">{drawer.text}</span>
				<button type="button" class="shrink-0 rounded underline underline-offset-2 hover:text-fg" onclick={() => (session.dialog = 'keys')}>
					{drawer.action}
				</button>
			</p>
		{/if}
		{#if model && !ownKey && session.credits < cost}
			<p class="mt-2 text-xs text-warn">
				You have {formatCredits(session.credits)} credits left.
				<a href="/dashboard/billing" target="_blank" rel="noopener" class="rounded underline underline-offset-2 hover:text-fg">Get more</a>
			</p>
		{/if}
	</div>
</div>
