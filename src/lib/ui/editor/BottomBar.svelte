<script lang="ts">
	/** Foot of the right sidebar: save, full screen, zoom and help. */
	import { onMount } from 'svelte';
	import CircleQuestionMark from 'lucide-svelte/icons/circle-question-mark';
	import Maximize from 'lucide-svelte/icons/maximize';
	import Minimize from 'lucide-svelte/icons/minimize';
	import Save from 'lucide-svelte/icons/save';
	import ZoomIn from 'lucide-svelte/icons/zoom-in';
	import ZoomOut from 'lucide-svelte/icons/zoom-out';
	import { getEditorSession } from './session.svelte';
	import { saveStatusLabel, saveStatusShort } from './shell/util';

	const session = getEditorSession();

	let fullscreen = $state(false);
	let canFullscreen = $state(false);

	onMount(() => {
		canFullscreen = document.fullscreenEnabled === true;
		const sync = () => (fullscreen = document.fullscreenElement !== null);
		sync();
		document.addEventListener('fullscreenchange', sync);
		return () => document.removeEventListener('fullscreenchange', sync);
	});

	async function toggleFullscreen(): Promise<void> {
		try {
			if (document.fullscreenElement) await document.exitFullscreen();
			else await document.documentElement.requestFullscreen();
		} catch {
			session.toast('info', 'Full screen is not available in this browser.');
		}
	}

	async function save(): Promise<void> {
		if (session.saveStatus === 'conflict') {
			session.dialog = 'conflict';
			return;
		}
		await session.saver.saveNow();
	}

	const zoomPercent = $derived(Math.max(1, Math.round(session.zoom * 100)));
	const problem = $derived(session.saveStatus === 'conflict' || session.saveStatus === 'error');
</script>

<div class="flex shrink-0 items-center gap-1 border-t border-line px-2 py-1.5">
	<button
		type="button"
		class="btn-icon shrink-0"
		aria-label="Save now"
		title="Save now (Ctrl+S)"
		disabled={session.saveStatus === 'saving'}
		onclick={save}
	>
		<Save size={17} />
	</button>
	<p
		class="min-w-0 flex-1 truncate text-xs {problem ? 'text-danger' : 'text-muted'}"
		role="status"
		title={saveStatusLabel(session.saveStatus, session.saveDetail)}
	>
		{saveStatusShort(session.saveStatus)}
	</p>

	{#if canFullscreen}
		<button
			type="button"
			class="btn-icon shrink-0"
			aria-label={fullscreen ? 'Leave full screen' : 'Full screen'}
			aria-pressed={fullscreen}
			title={fullscreen ? 'Leave full screen' : 'Full screen'}
			onclick={toggleFullscreen}
		>
			{#if fullscreen}<Minimize size={17} />{:else}<Maximize size={17} />{/if}
		</button>
	{/if}

	<div class="flex shrink-0 items-center rounded-lg border border-line" role="group" aria-label="Zoom">
		<button type="button" class="btn-icon h-8 w-8" aria-label="Zoom out" title="Zoom out (−)" onclick={() => session.editor.zoomOut()}>
			<ZoomOut size={16} />
		</button>
		<button
			type="button"
			class="h-8 min-w-12 cursor-pointer rounded-md pointer-coarse:h-10 px-1 text-center text-xs text-fg tabular-nums transition-colors hover:bg-surface-3"
			aria-label="Zoom {zoomPercent} percent. Fit the page in view"
			title="Fit the page in view (C)"
			onclick={() => session.editor.fitPage()}
		>
			{zoomPercent}%
		</button>
		<button type="button" class="btn-icon h-8 w-8" aria-label="Zoom in" title="Zoom in (=)" onclick={() => session.editor.zoomIn()}>
			<ZoomIn size={16} />
		</button>
	</div>

	<button type="button" class="btn-icon shrink-0" aria-label="Help and keyboard shortcuts" title="Help" onclick={() => (session.dialog = 'help')}>
		<CircleQuestionMark size={17} />
	</button>
</div>
