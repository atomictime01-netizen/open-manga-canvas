<script lang="ts">
	/**
	 * Owns the <canvas> the engine draws on, plus everything that floats over it: the toolbar, the
	 * tool options, the layer overlay, the layout-preview banner and the list of running jobs.
	 */
	import { onMount } from 'svelte';
	import ImagePlus from 'lucide-svelte/icons/image-plus';
	import LoaderCircle from 'lucide-svelte/icons/loader-circle';
	import X from 'lucide-svelte/icons/x';
	import Overlay from './Overlay.svelte';
	import ToolOptions from './ToolOptions.svelte';
	import Toolbar from './Toolbar.svelte';
	import { getEditorSession } from './session.svelte';
	import { applyLayout, cancelLayoutPreview, layoutName } from './shell/actions.svelte';
	import { getShellUi } from './shell/ui.svelte';
	import { engineSkipsKey, imageFiles, isTypingOrModal } from './shell/util';

	const session = getEditorSession();
	const ui = getShellUi();

	const MAX_FILES = 8;

	let canvas = $state<HTMLCanvasElement | null>(null);
	let dropping = $state(false);
	let importing = $state(0);

	onMount(() => {
		if (!canvas) return;
		session.mount(canvas);
		return () => session.destroy();
	});

	const previewing = $derived(session.previewPresetId !== null);
	const emptyComicPage = $derived(
		session.read(() => session.isComic && !session.editor.pageHasContent() && session.editor.previewPresetId === null)
	);

	/** Uploads image files as new layers. The first one lands in the panel under `at`, when there is one. */
	async function importFiles(files: File[], at?: { x: number; y: number }): Promise<void> {
		if (!files.length || previewing) return;
		if (files.length > MAX_FILES) session.toast('info', `Importing the first ${MAX_FILES} images.`);
		let panelId: string | null | undefined;
		if (at && canvas) {
			const r = canvas.getBoundingClientRect();
			panelId = session.editor.panelAt(session.editor.toWorld({ x: at.x - r.left, y: at.y - r.top }))?.id ?? null;
		}
		for (const file of files.slice(0, MAX_FILES)) {
			importing++;
			try {
				await session.editor.importImage(file, panelId);
			} finally {
				importing--;
			}
			// Only one picture per panel; the rest become free layers.
			if (panelId) panelId = null;
		}
	}

	/** Drag-and-drop of image files onto the canvas area. */
	function dropTarget(node: HTMLElement): () => void {
		let depth = 0;
		const carriesFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
		const enter = (e: DragEvent) => {
			if (!carriesFiles(e)) return;
			depth++;
			dropping = true;
		};
		const over = (e: DragEvent) => {
			if (!carriesFiles(e)) return;
			e.preventDefault();
			if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
		};
		const leave = (e: DragEvent) => {
			if (!carriesFiles(e)) return;
			depth = Math.max(0, depth - 1);
			if (!depth) dropping = false;
		};
		const drop = (e: DragEvent) => {
			if (!carriesFiles(e)) return;
			e.preventDefault();
			depth = 0;
			dropping = false;
			const files = imageFiles(e.dataTransfer?.files);
			if (!files.length) session.toast('info', 'Only PNG, JPEG and WebP images can be dropped here.');
			else void importFiles(files, { x: e.clientX, y: e.clientY });
		};
		node.addEventListener('dragenter', enter);
		node.addEventListener('dragover', over);
		node.addEventListener('dragleave', leave);
		node.addEventListener('drop', drop);
		return () => {
			node.removeEventListener('dragenter', enter);
			node.removeEventListener('dragover', over);
			node.removeEventListener('dragleave', leave);
			node.removeEventListener('drop', drop);
		};
	}

	function onPaste(e: ClipboardEvent): void {
		if (isTypingOrModal(e.target)) return;
		const files = imageFiles(e.clipboardData?.files);
		if (!files.length) return;
		e.preventDefault();
		void importFiles(files);
	}

	function onKey(e: KeyboardEvent): void {
		// The engine cancels a layout preview on Escape itself, except when focus sits on a button or link.
		if (e.key !== 'Escape' || !previewing) return;
		if (!engineSkipsKey(e.target) || isTypingOrModal(e.target)) return;
		e.preventDefault();
		cancelLayoutPreview(session);
	}

	function applyPreview(): void {
		if (session.previewPresetId !== null) applyLayout(session, session.previewPresetId);
	}

	function chooseLayout(): void {
		session.rightTab = 'layouts';
		ui.revealRight();
	}

	function jobDetail(job: (typeof session.jobs)[number]): string {
		if (job.status === 'queued') return job.queuePosition !== null && job.queuePosition > 0 ? `Queued, position ${job.queuePosition}` : 'Queued';
		return `${Math.round(Math.min(1, Math.max(0, job.progress)) * 100)}%`;
	}
</script>

<svelte:window onpaste={onPaste} onkeydown={onKey} />

<div class="absolute inset-0 overflow-hidden" {@attach dropTarget}>
	<canvas bind:this={canvas} class="absolute inset-0 block h-full w-full" aria-label="Canvas for {session.name}"></canvas>

	<Toolbar />
	<ToolOptions />
	<Overlay />

	{#if previewing}
		<div
			class="absolute top-3 left-1/2 z-30 flex max-w-[calc(100%-5rem)] -translate-x-1/2 items-center gap-3 rounded-full border border-line-strong bg-surface py-1.5 pr-1.5 pl-4 shadow-pop"
			role="status"
		>
			<p class="min-w-0 truncate text-sm text-fg">
				Previewing layout<span class="text-muted">: {layoutName(session.previewPresetId)}</span>
			</p>
			<div class="flex shrink-0 gap-1.5">
				<button type="button" class="btn btn-ghost btn-sm" onclick={() => cancelLayoutPreview(session)}>Cancel</button>
				<button type="button" class="btn btn-primary btn-sm" onclick={applyPreview}>Apply</button>
			</div>
		</div>
	{:else if emptyComicPage && session.rightTab !== 'layouts'}
		<div
			class="absolute left-1/2 z-10 flex max-w-[calc(100%-5rem)] -translate-x-1/2 items-center gap-3 rounded-full border border-line bg-surface/95 py-1.5 pr-1.5 pl-4 shadow-pop
				{ui.narrow ? 'bottom-20' : 'bottom-5'}"
		>
			<p class="min-w-0 truncate text-sm text-muted">This page has no panels yet.</p>
			<button type="button" class="btn btn-light btn-sm shrink-0" onclick={chooseLayout}>Choose a layout</button>
		</div>
	{/if}

	{#if session.jobs.length || importing > 0}
		<section
			class="absolute top-3 right-3 z-20 w-60 max-w-[calc(100%-5rem)] rounded-xl border border-line bg-surface/95 shadow-pop backdrop-blur"
			aria-label="Work in progress"
		>
			<header class="flex items-center justify-between gap-2 px-3 py-2">
				<p class="flex items-center gap-2 text-xs font-semibold text-fg" role="status">
					<LoaderCircle size={14} class="animate-spin text-brand-text" />
					{#if session.jobs.length}
						{session.jobs.length} {session.jobs.length === 1 ? 'image' : 'images'} in progress
					{:else}
						Importing…
					{/if}
				</p>
				{#if session.jobs.length > 1}
					<button
						type="button"
						class="cursor-pointer rounded px-1 text-xs text-muted hover:text-fg"
						onclick={() => session.manager.cancelAll()}
					>
						Cancel all
					</button>
				{/if}
			</header>
			{#if session.jobs.length}
				<ul class="max-h-48 overflow-y-auto border-t border-line">
					{#each session.jobs as job (job.id)}
						<li class="flex items-center gap-2 py-1.5 pr-1.5 pl-3">
							<div class="min-w-0 flex-1">
								<div class="flex items-baseline justify-between gap-2 text-xs">
									<span class="truncate text-fg">{job.label}</span>
									<span class="shrink-0 text-faint tabular-nums">{jobDetail(job)}</span>
								</div>
								<div class="mt-1 h-1 overflow-hidden rounded-full bg-surface-3">
									<div
										class="h-full rounded-full bg-brand-hover transition-[width] {job.status === 'queued' ? 'animate-pulse' : ''}"
										style:width="{job.status === 'queued' ? 12 : Math.max(4, Math.round(job.progress * 100))}%"
									></div>
								</div>
							</div>
							<button
								type="button"
								class="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted pointer-coarse:h-10 pointer-coarse:w-10 hover:bg-surface-3 hover:text-fg"
								aria-label="Cancel {job.label}"
								title="Cancel"
								onclick={() => session.manager.cancel(job.layerId)}
							>
								<X size={14} />
							</button>
						</li>
					{/each}
				</ul>
			{/if}
			{#if importing > 0 && session.jobs.length}
				<p class="border-t border-line px-3 py-1.5 text-xs text-muted">Importing {importing} {importing === 1 ? 'image' : 'images'}…</p>
			{/if}
		</section>
	{/if}

	{#if dropping}
		<div class="pointer-events-none absolute inset-3 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-brand-hover bg-black/60">
			<p class="flex items-center gap-2 text-sm font-semibold text-fg">
				<ImagePlus size={18} />
				Drop images to add them to the page
			</p>
		</div>
	{/if}
</div>
