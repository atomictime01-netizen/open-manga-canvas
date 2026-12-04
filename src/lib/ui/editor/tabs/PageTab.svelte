<script lang="ts">
	/**
	 * Story to page (spec 10): write what happens on the page, pick a style and the cast, and the
	 * page's panels are filled with pictures and speech bubbles.
	 */
	import { untrack } from 'svelte';
	import Pencil from 'lucide-svelte/icons/pencil';
	import Sparkles from 'lucide-svelte/icons/sparkles';
	import UserPlus from 'lucide-svelte/icons/user-plus';
	import X from 'lucide-svelte/icons/x';
	import { api } from '../../../api/client';
	import { generateStoryPage, type StoryOptions } from '../../../engine/actions/story';
	import { newUuid } from '../../../engine/layers';
	import type { Character, ReadingOrder } from '../../../engine/types';
	import { getEditorSession } from '../session.svelte';
	import CharacterEditor from '../shell/CharacterEditor.svelte';
	import ImageThumb from '../shell/ImageThumb.svelte';
	import Switch from '../shell/Switch.svelte';
	import { storyPanels } from '../shell/actions.svelte';
	import { STORY_LANGUAGES, storyDrafts, storyPrefs, storyRuns } from '../shell/story.svelte';
	import { errorMessage, formatCredits } from '../shell/util';

	const session = getEditorSession();
	const editor = session.editor;
	const uid = $props.id();

	const MAX_CHARACTERS = 16;

	/* ----- the page ----- */

	const pageUuid = $derived(session.read(() => editor.state.page.uuid));
	const panelCount = $derived(session.read(() => storyPanels(session).length));
	const panelsHaveContent = $derived(session.read(() => storyPanels(session).some((p) => p.clippedLayers.length > 0)));
	const readingOrder = $derived(session.read(() => editor.state.config.readingOrder));
	const busy = $derived(storyRuns.pages.includes(pageUuid));

	/* ----- story text: one draft per page ----- */

	let story = $state('');

	$effect.pre(() => {
		const id = pageUuid;
		story = untrack(() => storyDrafts.get(id) ?? editor.state.page.generatedStory?.story ?? '');
	});

	function onStoryInput(): void {
		storyDrafts.set(pageUuid, story);
	}

	/* ----- style preset and model ----- */

	const presetId = $derived(session.read(() => editor.state.comicPresetId ?? ''));
	const preset = $derived(session.presets.find((p) => p.id === presetId) ?? null);
	/** The preset's model when it is in the catalogue, otherwise the model chosen in the Prompt tab. */
	const model = $derived((preset ? session.modelInfo(preset.model) : undefined) ?? session.modelInfo(session.prompt.model));
	const canLetter = $derived(model?.family === 'gpt' || model?.family === 'nano-banana');

	function choosePreset(id: string): void {
		editor.state.comicPresetId = id || undefined;
		editor.state.changed();
	}

	/* ----- characters ----- */

	// Plain copies, rebuilt on every engine change.
	const cast = $derived(session.read(() => editor.state.characters.map((c) => ({ ...c, imageIds: [...(c.imageIds ?? [])] }))));
	const libraryChoices = $derived(session.libraryCharacters.filter((l) => !cast.some((c) => c.id === l.id)));

	let editing = $state<{ character: Character | null } | null>(null);

	function addFromLibrary(select: HTMLSelectElement): void {
		const pick = session.libraryCharacters.find((c) => c.id === select.value);
		select.value = '';
		if (!pick || editor.state.characters.length >= MAX_CHARACTERS) return;
		editor.state.characters.push({ id: pick.id, name: pick.name, description: pick.description, imageIds: [...(pick.imageIds ?? [])] });
		editor.state.changed();
	}

	async function saveCharacter(draft: { name: string; description: string; imageIds: string[] }, keepInLibrary: boolean): Promise<void> {
		const target = editing?.character ?? null;
		if (target) {
			const existing = editor.state.characters.find((c) => c.id === target.id);
			if (existing) Object.assign(existing, draft);
		} else {
			let id = newUuid();
			if (keepInLibrary) {
				try {
					const stored = await api.characters.create(draft);
					id = stored.id;
					session.libraryCharacters = [...session.libraryCharacters, stored];
				} catch (err) {
					session.toast('error', errorMessage(err, 'The character was added to this comic, but could not be saved to your library.'));
				}
			}
			editor.state.characters.push({ id, ...draft });
		}
		editor.state.changed();
		editing = null;
	}

	function removeCharacter(character: Character): void {
		const remove = () => {
			const i = editor.state.characters.findIndex((c) => c.id === character.id);
			if (i === -1) return;
			editor.state.characters.splice(i, 1);
			editor.state.changed();
		};
		if (session.libraryCharacters.some((c) => c.id === character.id)) {
			remove();
			return;
		}
		session.confirm({
			title: `Remove ${character.name}?`,
			message: 'This character only exists in this comic. Removing it also discards its description and reference pictures.',
			confirmLabel: 'Remove character',
			danger: true,
			onConfirm: remove
		});
	}

	function setReadingOrder(order: ReadingOrder): void {
		editor.setReadingOrder(order);
	}

	/* ----- the script of the last generation ----- */

	const script = $derived(
		session.read(() => {
			const generated = editor.state.page.generatedStory;
			if (!generated?.panels?.length) return null;
			return generated.panels.map((p, i) => ({
				number: i + 1,
				description: p.description ?? '',
				prompt: p.prompt ?? '',
				dialogue: [...(p.dialogue ?? [])]
			}));
		})
	);

	/* ----- generate ----- */

	const pictures = $derived(storyPrefs.wholePage ? 1 : panelCount);
	const cost = $derived(model ? session.manager.estimateCost('txt2img', { model: model.id, count: 1 }) * pictures : 0);
	const canGenerate = $derived(!!model && !busy && story.trim().length > 0 && (panelCount > 0 || storyPrefs.wholePage));

	function generate(): void {
		if (!canGenerate) return;
		if (!panelsHaveContent) {
			void run();
			return;
		}
		session.confirm({
			title: 'Replace what is in the panels?',
			message: 'Generating the page removes the pictures and text that are in its panels now and fills them again from the story.',
			confirmLabel: 'Replace and generate',
			danger: true,
			onConfirm: () => void run()
		});
	}

	async function run(): Promise<void> {
		if (!model) return;
		const page = pageUuid;
		const sameModel = model.id === session.prompt.model;
		const options: StoryOptions = {
			story: story.trim(),
			model: model.id,
			preset: preset ? $state.snapshot(preset) : null,
			characters: editor.state.characters.map((c) => ({ ...c, imageIds: [...(c.imageIds ?? [])] })),
			referenceImageIds: [...session.prompt.referenceImageIds],
			writeDialogue: storyPrefs.writeDialogue,
			embedDialogue: storyPrefs.writeDialogue && storyPrefs.embedDialogue && canLetter,
			wholePage: storyPrefs.wholePage,
			language: storyPrefs.language || undefined,
			negativePrompt: preset?.negativePrompt || (sameModel ? session.prompt.negativePrompt : '') || undefined,
			steps: sameModel ? session.prompt.steps : undefined,
			guidance: sameModel ? session.prompt.guidance : undefined,
			qualityTags: session.prompt.qualityTags
		};
		storyRuns.pages.push(page);
		try {
			// Problems are reported by the generator itself, as notices.
			const result = await generateStoryPage(session.manager, options);
			if (result.ok) session.toast('success', `Page generated: ${result.panels} ${result.panels === 1 ? 'panel' : 'panels'} filled.`);
		} catch (err) {
			session.toast('error', errorMessage(err, 'The page could not be generated.'));
		} finally {
			storyRuns.pages = storyRuns.pages.filter((id) => id !== page);
		}
	}
</script>

<div class="flex min-h-full flex-col">
	<div class="flex flex-1 flex-col gap-5 p-4">
		{#if panelCount === 0 && !storyPrefs.wholePage}
			<div class="rounded-lg border border-line-strong bg-surface-2 p-3">
				<p class="text-sm text-fg">This page has no panels yet.</p>
				<p class="mt-1 text-xs leading-relaxed text-muted">The story is split across the panels of the page, so pick a layout first.</p>
				<button type="button" class="btn btn-light btn-sm mt-3" onclick={() => (session.rightTab = 'layouts')}>Choose a layout</button>
			</div>
		{/if}

		<div>
			<div class="mb-1 flex items-baseline justify-between">
				<label class="text-xs font-medium text-muted" for="{uid}-story">Story for page {session.pageIndex + 1}</label>
				<span class="text-xs text-faint tabular-nums">
					{storyPrefs.wholePage ? 'one picture' : `${panelCount} ${panelCount === 1 ? 'panel' : 'panels'}`}
				</span>
			</div>
			<textarea
				id="{uid}-story"
				class="field min-h-36 resize-y leading-relaxed"
				rows="7"
				placeholder="What happens on this page? Write it like a short scene: who is there, what they do and say, how it ends."
				bind:value={story}
				oninput={onStoryInput}
			></textarea>
			{#if cast.length}
				<p class="mt-1 text-xs text-faint">Use your characters' names so the right faces show up.</p>
			{/if}
		</div>

		<div>
			<label class="label" for="{uid}-preset">Art style</label>
			<select id="{uid}-preset" class="field" value={presetId} onchange={(e) => choosePreset(e.currentTarget.value)}>
				<option value="">No preset: use the Prompt tab's model</option>
				{#each session.presets as p (p.id)}
					<option value={p.id}>{p.name}{p.builtIn ? '' : ' (yours)'}</option>
				{/each}
			</select>
			<p class="mt-1.5 text-xs text-faint">
				{#if model}
					Drawn with {model.name}{preset && preset.tags ? `. Style: ${preset.tags}` : ''}
				{:else}
					No image model is available right now.
				{/if}
			</p>
		</div>

		<section aria-labelledby="{uid}-cast">
			<div class="mb-2 flex items-center justify-between">
				<h3 id="{uid}-cast" class="section-title">Characters <span class="font-normal text-faint tabular-nums">{cast.length}</span></h3>
				<button
					type="button"
					class="btn btn-quiet btn-sm"
					disabled={cast.length >= MAX_CHARACTERS}
					onclick={() => (editing = { character: null })}
				>
					<UserPlus size={14} />
					New
				</button>
			</div>

			{#if cast.length}
				<ul class="mb-2 flex flex-col gap-1.5">
					{#each cast as character (character.id)}
						<li class="flex items-center gap-2.5 rounded-lg border border-line bg-surface-2 p-2">
							{#if character.imageIds[0]}
								<ImageThumb id={character.imageIds[0]} label="Picture of {character.name}" class="h-10 w-10" />
							{:else}
								<span
									class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-3 text-sm font-semibold text-muted"
									aria-hidden="true"
								>
									{character.name.slice(0, 1).toUpperCase()}
								</span>
							{/if}
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm font-medium text-fg">{character.name}</p>
								<p class="truncate text-xs text-faint">
									{character.description || 'No description yet'}
								</p>
							</div>
							<button
								type="button"
								class="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-surface-3 hover:text-fg"
								aria-label="Edit {character.name}"
								title="Edit"
								onclick={() => (editing = { character })}
							>
								<Pencil size={13} />
							</button>
							<button
								type="button"
								class="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-surface-3 hover:text-danger"
								aria-label="Remove {character.name} from this comic"
								title="Remove from this comic"
								onclick={() => removeCharacter(character)}
							>
								<X size={14} />
							</button>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="mb-2 text-xs leading-relaxed text-faint">
					Add the people in your story so they look the same in every panel.
				</p>
			{/if}

			{#if libraryChoices.length && cast.length < MAX_CHARACTERS}
				<select class="field" aria-label="Add a character from your library" value="" onchange={(e) => addFromLibrary(e.currentTarget)}>
					<option value="">Add from your library…</option>
					{#each libraryChoices as c (c.id)}
						<option value={c.id}>{c.name}</option>
					{/each}
				</select>
			{/if}
		</section>

		<fieldset>
			<legend class="label">Reading direction</legend>
			<div class="grid grid-cols-2 overflow-hidden rounded-lg border border-line">
				{#each [{ id: 'LEFT_TO_RIGHT', label: 'Left to right' }, { id: 'RIGHT_TO_LEFT', label: 'Right to left' }] as const as option (option.id)}
					<label
						class="flex cursor-pointer items-center justify-center border-l border-line px-2 py-2 text-xs transition-colors first:border-l-0 has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-brand-hover
							{readingOrder === option.id ? 'bg-brand-soft font-semibold text-brand-text' : 'bg-surface-2 text-muted hover:bg-surface-3 hover:text-fg'}"
					>
						<input
							type="radio"
							class="sr-only"
							name="{uid}-order"
							value={option.id}
							checked={readingOrder === option.id}
							onchange={() => setReadingOrder(option.id)}
						/>
						{option.label}
					</label>
				{/each}
			</div>
			<p class="mt-1.5 text-xs text-faint">Sets the order panels are numbered and filled. Right to left is the manga way.</p>
		</fieldset>

		<div class="flex flex-col">
			<Switch
				checked={storyPrefs.writeDialogue}
				label="Write dialogue"
				hint="Adds what the characters say as speech bubbles."
				onchange={(v) => (storyPrefs.writeDialogue = v)}
			/>
			<Switch
				checked={storyPrefs.writeDialogue && storyPrefs.embedDialogue && canLetter}
				label="Draw dialogue into the image"
				hint={canLetter
					? 'The model letters the bubbles itself. They cannot be edited afterwards.'
					: 'Needs a model that can draw lettering. This one cannot.'}
				disabled={!storyPrefs.writeDialogue || !canLetter}
				onchange={(v) => (storyPrefs.embedDialogue = v)}
			/>
			<Switch
				checked={storyPrefs.wholePage}
				label="Whole page as one image"
				hint="Replaces the layout with a single full-page picture."
				onchange={(v) => (storyPrefs.wholePage = v)}
			/>
		</div>

		{#if storyPrefs.writeDialogue}
			<div>
				<label class="label" for="{uid}-language">Dialogue language</label>
				<select id="{uid}-language" class="field" bind:value={storyPrefs.language}>
					<option value="">Same as the story</option>
					{#each STORY_LANGUAGES as language (language)}
						<option value={language}>{language}</option>
					{/each}
				</select>
			</div>
		{/if}

		{#if script}
			<section aria-labelledby="{uid}-script">
				<h3 id="{uid}-script" class="section-title mb-2">Panel script</h3>
				<ol class="flex flex-col gap-1.5">
					{#each script as panel (panel.number)}
						<li>
							<details class="rounded-lg border border-line">
								<summary class="flex cursor-pointer items-baseline gap-2 rounded-lg px-3 py-2 text-xs select-none hover:bg-surface-2">
									<span class="shrink-0 font-semibold text-fg tabular-nums">{panel.number}</span>
									<span class="min-w-0 truncate text-muted">{panel.description || panel.prompt}</span>
								</summary>
								<dl class="space-y-2 border-t border-line px-3 py-2 text-xs">
									{#if panel.description}
										<div>
											<dt class="text-faint">What happens</dt>
											<dd class="mt-0.5 leading-relaxed text-fg">{panel.description}</dd>
										</div>
									{/if}
									{#if panel.prompt}
										<div>
											<dt class="text-faint">Image prompt</dt>
											<dd class="mt-0.5 leading-relaxed break-words text-muted">{panel.prompt}</dd>
										</div>
									{/if}
									{#if panel.dialogue.length}
										<div>
											<dt class="text-faint">Dialogue</dt>
											<dd class="mt-0.5">
												<ul class="space-y-0.5 text-fg">
													{#each panel.dialogue as line, i (i)}
														<li>“{line}”</li>
													{/each}
												</ul>
											</dd>
										</div>
									{/if}
								</dl>
							</details>
						</li>
					{/each}
				</ol>
			</section>
		{/if}
	</div>

	<div class="sticky bottom-0 border-t border-line bg-surface p-4">
		<div class="mb-2 flex items-baseline justify-between gap-3 text-xs text-muted">
			<span class="min-w-0 truncate">
				{#if model}{pictures} × {formatCredits(model.cost)} for the pictures{/if}
			</span>
			<span class="shrink-0 tabular-nums">
				About <span class="font-semibold text-fg">{formatCredits(cost)}</span>
				{cost === 1 ? 'credit' : 'credits'}
			</span>
		</div>
		<button type="button" class="btn btn-primary w-full" disabled={!canGenerate} onclick={generate}>
			<Sparkles size={16} />
			{busy ? 'Generating the page…' : 'Generate page'}
		</button>
		<p class="mt-2 text-xs text-faint">
			{#if session.credits < cost}
				<span class="text-warn">You have {formatCredits(session.credits)} credits left.</span>
				<a href="/dashboard/billing" target="_blank" rel="noopener" class="rounded text-warn underline underline-offset-2 hover:text-fg">Get more</a>
			{:else}
				Writing the script may add a small charge on top.
			{/if}
		</p>
	</div>
</div>

{#if editing}
	<CharacterEditor character={editing.character} onsave={saveCharacter} onclose={() => (editing = null)} />
{/if}
