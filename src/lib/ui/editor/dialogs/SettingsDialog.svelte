<script lang="ts">
	import { BUBBLE_STYLES } from '../../../engine/text/styles';
	import type { TextBackground } from '../../../engine/types';
	import { getEditorSession } from '../session.svelte';
	import Modal from '../shell/Modal.svelte';
	import Switch from '../shell/Switch.svelte';

	const session = getEditorSession();
	const uid = $props.id();

	const TEXT_STYLES: { id: TextBackground; label: string }[] = [
		{ id: 'SPEECH_BUBBLE', label: 'Speech bubble' },
		{ id: 'RECTANGLE', label: 'Caption box' },
		{ id: 'NONE', label: 'Plain text' }
	];

	// A fresh object on every engine change, so the controls below follow the settings.
	const settings = $derived(session.read(() => ({ ...session.editor.state.settings })));
	const coarse = $derived(session.read(() => session.editor.coarse));
</script>

<Modal title="Editor settings" onclose={() => (session.dialog = null)} width="max-w-md">
	<div class="space-y-5">
		<fieldset>
			<legend class="label">Canvas frame rate</legend>
			<div class="grid grid-cols-2 gap-2">
				{#each [30, 60] as fps (fps)}
					<label
						class="flex cursor-pointer items-center justify-center rounded-lg border px-2 py-2 text-sm font-semibold transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-hover
							{settings.fps === fps ? 'border-brand bg-brand-soft text-brand-text' : 'border-line bg-surface-2 text-muted hover:bg-surface-3 hover:text-fg'}"
					>
						<input
							type="radio"
							class="sr-only"
							name="{uid}-fps"
							value={fps}
							checked={settings.fps === fps}
							onchange={() => session.editor.updateSettings({ fps })}
						/>
						{fps} fps
					</label>
				{/each}
			</div>
			<p class="mt-2 text-xs text-faint">
				{coarse ? 'Touch devices start at 30 to save battery.' : '30 is easier on laptops and older machines.'}
			</p>
		</fieldset>

		<div class="space-y-1">
			<Switch
				checked={settings.snapping}
				label="Snap while moving"
				hint="Layers line up with the guides that appear as you drag."
				onchange={(snapping) => session.editor.updateSettings({ snapping })}
			/>
			<Switch
				checked={settings.lockNewPanels}
				label="Lock new panels"
				hint="New panels cannot be moved until you unlock them. Handy on a phone."
				onchange={(lockNewPanels) => session.editor.updateSettings({ lockNewPanels })}
			/>
		</div>

		<div>
			<label class="label" for="{uid}-text">New text starts as</label>
			<select
				id="{uid}-text"
				class="field"
				value={settings.textToolBackground}
				onchange={(e) => session.editor.updateSettings({ textToolBackground: e.currentTarget.value as TextBackground })}
			>
				{#each TEXT_STYLES as style (style.id)}
					<option value={style.id}>{style.label}</option>
				{/each}
			</select>
		</div>

		{#if settings.textToolBackground === 'SPEECH_BUBBLE'}
			<div>
				<label class="label" for="{uid}-bubble">Bubble shape</label>
				<select
					id="{uid}-bubble"
					class="field"
					value={settings.textToolBubbleStyle}
					onchange={(e) => session.editor.updateSettings({ textToolBubbleStyle: e.currentTarget.value })}
				>
					{#each BUBBLE_STYLES as style (style.id)}
						<option value={style.id}>{style.name}</option>
					{/each}
				</select>
			</div>
		{/if}

		<p class="text-xs text-faint">These settings apply to this editing session.</p>
	</div>
	{#snippet footer()}
		<button type="button" class="btn btn-primary btn-sm" data-autofocus onclick={() => (session.dialog = null)}>Done</button>
	{/snippet}
</Modal>
