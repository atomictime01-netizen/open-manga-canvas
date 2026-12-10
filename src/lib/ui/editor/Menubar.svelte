<script lang="ts">
	/** Top of the left sidebar: way back, workspace name, save state and document-level actions. */
	import { goto } from '$app/navigation';
	import ArrowLeft from 'lucide-svelte/icons/arrow-left';
	import Copy from 'lucide-svelte/icons/copy';
	import Download from 'lucide-svelte/icons/download';
	import ImagePlus from 'lucide-svelte/icons/image-plus';
	import Keyboard from 'lucide-svelte/icons/keyboard';
	import Redo2 from 'lucide-svelte/icons/redo-2';
	import KeyRound from 'lucide-svelte/icons/key-round';
	import Settings from 'lucide-svelte/icons/settings';
	import Trash2 from 'lucide-svelte/icons/trash-2';
	import Undo2 from 'lucide-svelte/icons/undo-2';
	import Logo from '../site/Logo.svelte';
	import { getEditorSession } from './session.svelte';
	import { IMAGE_ACCEPT, errorMessage, imageFiles, saveStatusLabel } from './shell/util';

	const session = getEditorSession();

	let fileInput = $state<HTMLInputElement | null>(null);
	let leaving = $state(false);
	let importing = $state(false);

	const hasSelection = $derived(session.selectedId !== null);
	const statusTone = $derived(
		session.saveStatus === 'saved'
			? 'bg-ok'
			: session.saveStatus === 'conflict' || session.saveStatus === 'error'
				? 'bg-danger'
				: session.saveStatus === 'saving'
					? 'bg-muted animate-pulse'
					: 'bg-warn'
	);

	async function rename(input: HTMLInputElement): Promise<void> {
		const next = input.value.trim().slice(0, 120);
		if (!next) {
			input.value = session.name;
			return;
		}
		input.value = next;
		if (next === session.name) return;
		session.name = next;
		try {
			await session.saver.rename(next);
		} catch (err) {
			session.toast('error', errorMessage(err, 'The new name could not be saved.'));
		}
	}

	function onNameKey(e: KeyboardEvent & { currentTarget: HTMLInputElement }): void {
		if (e.key === 'Enter') e.currentTarget.blur();
		else if (e.key === 'Escape') {
			e.currentTarget.value = session.name;
			e.currentTarget.blur();
		}
	}

	async function save(): Promise<void> {
		if (session.saveStatus === 'conflict') {
			session.dialog = 'conflict';
			return;
		}
		await session.saver.saveNow();
	}

	async function leave(e: MouseEvent): Promise<void> {
		// Let "open in a new tab" clicks through untouched.
		if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		e.preventDefault();
		if (leaving) return;
		leaving = true;
		try {
			if (session.saveStatus === 'conflict') {
				session.dialog = 'conflict';
				return;
			}
			if (session.saveStatus !== 'saved' && !(await session.saver.saveNow())) {
				// The save may have ended in a conflict, which opens its own dialog.
				const after: string = session.saveStatus;
				if (after !== 'conflict') {
					session.toast('error', 'Your changes could not be saved, so the editor stays open. Try Save again in a moment.');
				}
				return;
			}
			await goto('/dashboard');
		} finally {
			leaving = false;
		}
	}

	async function onFiles(input: HTMLInputElement): Promise<void> {
		const files = imageFiles(input.files);
		input.value = '';
		if (!files.length) return;
		importing = true;
		try {
			for (const file of files) await session.editor.importImage(file);
		} finally {
			importing = false;
		}
	}
</script>

<div class="shrink-0 border-b border-line p-3">
	<div class="flex items-center gap-1.5">
		<a
			href="/dashboard"
			class="btn-icon -ml-1.5 shrink-0"
			aria-label="Back to your workspaces"
			title="Back to your workspaces"
			aria-busy={leaving}
			onclick={leave}
		>
			<ArrowLeft size={18} />
		</a>
		<Logo size="h-5" />
	</div>

	<input
		type="text"
		class="field mt-3 font-medium"
		aria-label="Workspace name"
		maxlength="120"
		autocomplete="off"
		spellcheck="false"
		value={session.name}
		onchange={(e) => rename(e.currentTarget)}
		onkeydown={onNameKey}
	/>

	<div class="mt-2 flex items-center justify-between gap-2">
		<p class="flex min-w-0 items-center gap-2 text-xs text-muted" role="status">
			<span class="h-1.5 w-1.5 shrink-0 rounded-full {statusTone}" aria-hidden="true"></span>
			<span class="truncate" title={session.saveDetail || undefined}>{saveStatusLabel(session.saveStatus, session.saveDetail)}</span>
		</p>
		<button
			type="button"
			class="btn btn-sm shrink-0 {session.saveStatus === 'conflict' ? 'btn-danger' : 'btn-quiet'}"
			title="Save now (Ctrl+S)"
			disabled={session.saveStatus === 'saving'}
			onclick={save}
		>
			{session.saveStatus === 'conflict' ? 'Resolve' : 'Save'}
		</button>
	</div>

	<div class="mt-3 grid grid-cols-2 gap-2">
		<button type="button" class="btn btn-ghost btn-sm" disabled={importing} onclick={() => fileInput?.click()}>
			<ImagePlus size={15} />
			{importing ? 'Importing…' : 'Import'}
		</button>
		<button type="button" class="btn btn-ghost btn-sm" onclick={() => (session.dialog = 'export')}>
			<Download size={15} />
			Export
		</button>
	</div>
	<input bind:this={fileInput} type="file" accept={IMAGE_ACCEPT} multiple hidden onchange={(e) => onFiles(e.currentTarget)} />

	<div class="mt-2 flex items-center justify-between">
		<button type="button" class="btn-icon" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!session.canUndo} onclick={() => session.editor.undo()}>
			<Undo2 size={17} />
		</button>
		<button
			type="button"
			class="btn-icon"
			aria-label="Redo"
			title="Redo (Ctrl+Shift+Z)"
			disabled={!session.canRedo}
			onclick={() => session.editor.redo()}
		>
			<Redo2 size={17} />
		</button>
		<button
			type="button"
			class="btn-icon"
			aria-label="Duplicate the selected layer"
			title="Duplicate layer"
			disabled={!hasSelection}
			onclick={() => session.editor.duplicateLayer()}
		>
			<Copy size={17} />
		</button>
		<button
			type="button"
			class="btn-icon"
			aria-label="Delete the selected layer"
			title="Delete layer (Del)"
			disabled={!hasSelection}
			onclick={() => session.editor.deleteLayer()}
		>
			<Trash2 size={17} />
		</button>
		<button type="button" class="btn-icon" aria-label="API keys for image generation" title="API keys" onclick={() => (session.dialog = 'keys')}>
			<KeyRound size={17} />
		</button>
		<button type="button" class="btn-icon" aria-label="Editor settings" title="Settings" onclick={() => (session.dialog = 'settings')}>
			<Settings size={17} />
		</button>
		<button type="button" class="btn-icon" aria-label="Keyboard shortcuts" title="Keyboard shortcuts" onclick={() => (session.dialog = 'help')}>
			<Keyboard size={17} />
		</button>
	</div>
</div>
