<script lang="ts">
	/** Export the current page, or every page as a zip (spec 11). Everything runs in the browser. */
	import Download from 'lucide-svelte/icons/download';
	import {
		DEFAULT_EXPORT_QUALITY,
		EXPORT_EXTENSION,
		EXPORT_SCALES,
		ExportError,
		downloadBlob,
		exportAllPages,
		exportPage,
		exportPixelSize,
		exportPsd,
		type ExportFormat
	} from '../../../engine/export';
	import { getEditorSession } from '../session.svelte';
	import Modal from '../shell/Modal.svelte';
	import { errorMessage, fileStem } from '../shell/util';

	type Choice = ExportFormat | 'psd';
	type Scope = 'page' | 'all';

	const FORMATS: { id: Choice; label: string; note: string }[] = [
		{ id: 'png', label: 'PNG', note: 'Lossless. Best for print and further editing.' },
		{ id: 'webp', label: 'WebP', note: 'Small files for the web.' },
		{ id: 'jpeg', label: 'JPEG', note: 'Opens everywhere. No transparency.' },
		{ id: 'psd', label: 'PSD', note: 'Layered file: one layer per panel, text flattened to pixels.' }
	];

	const session = getEditorSession();
	const uid = $props.id();

	let format = $state<Choice>('png');
	let quality = $state(Math.round(DEFAULT_EXPORT_QUALITY * 100));
	let scaleId = $state<string>(EXPORT_SCALES[0].id);
	let scope = $state<Scope>('page');

	let busy = $state(false);
	let done = $state(0);
	let total = $state(0);
	let problem = $state('');
	let abort: AbortController | null = null;

	const lossy = $derived(format === 'webp' || format === 'jpeg');
	const canExportAll = $derived(session.isComic && session.pageCount > 1 && format !== 'psd');
	const effectiveScope = $derived<Scope>(canExportAll ? scope : 'page');
	const scale = $derived(EXPORT_SCALES.find((s) => s.id === scaleId)?.scale ?? 1);
	const pixels = $derived(session.read(() => exportPixelSize(session.editor.state, session.pageIndex, scale)));
	const note = $derived(FORMATS.find((f) => f.id === format)?.note ?? '');
	const percent = $derived(total > 0 ? Math.round((done / total) * 100) : 0);

	function close(): void {
		abort?.abort();
		session.dialog = null;
	}

	async function run(): Promise<void> {
		if (busy) return;
		const state = session.editor.state;
		const images = session.images;
		const stem = fileStem(session.name);
		const pageIndex = state.pageIndex;
		const pageSuffix = state.isComic ? `-page-${String(pageIndex + 1).padStart(2, '0')}` : '';

		busy = true;
		problem = '';
		done = 0;
		total = effectiveScope === 'all' ? state.pages.length : 1;
		abort = new AbortController();
		const signal = abort.signal;

		try {
			if (format === 'psd') {
				const blob = await exportPsd(state, pageIndex, images, { scale });
				if (signal.aborted) return;
				downloadBlob(blob, `${stem}${pageSuffix}.psd`);
			} else if (effectiveScope === 'all') {
				const blob = await exportAllPages(state, images, {
					format,
					scale,
					quality: quality / 100,
					signal,
					onProgress: (finished, count) => {
						done = finished;
						total = count;
					}
				});
				if (signal.aborted) return;
				downloadBlob(blob, `${stem}-pages.zip`);
			} else {
				const blob = await exportPage(state, pageIndex, images, { format, scale, quality: quality / 100 });
				if (signal.aborted) return;
				downloadBlob(blob, `${stem}${pageSuffix}.${EXPORT_EXTENSION[format]}`);
			}
			done = total;
			session.toast('success', effectiveScope === 'all' ? 'All pages exported.' : 'Export ready.');
			session.dialog = null;
		} catch (err) {
			if (signal.aborted || (err instanceof ExportError && err.code === 'aborted')) return;
			problem = errorMessage(err, 'The export failed. Try a lower resolution.');
		} finally {
			// A stopped run has already handed the dialog back; only the current run cleans up.
			if (abort?.signal === signal) {
				abort = null;
				busy = false;
			}
		}
	}

	function cancelRun(): void {
		abort?.abort();
		abort = null;
		busy = false;
	}
</script>

<Modal title="Export" onclose={close} width="max-w-lg">
	<div class="space-y-5">
		<fieldset disabled={busy}>
			<legend class="label">Format</legend>
			<div class="grid grid-cols-4 gap-2">
				{#each FORMATS as f (f.id)}
					<label
						class="flex cursor-pointer items-center justify-center rounded-lg border px-2 py-2 text-sm font-semibold transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-hover
							{format === f.id ? 'border-brand bg-brand-soft text-brand-text' : 'border-line bg-surface-2 text-muted hover:bg-surface-3 hover:text-fg'}"
					>
						<input type="radio" class="sr-only" name="{uid}-format" value={f.id} bind:group={format} />
						{f.label}
					</label>
				{/each}
			</div>
			<p class="mt-2 text-xs text-faint">{note}</p>
		</fieldset>

		{#if lossy}
			<div>
				<label class="label" for="{uid}-quality">Quality: {quality}%</label>
				<input id="{uid}-quality" type="range" min="50" max="100" step="1" class="w-full" bind:value={quality} disabled={busy} />
			</div>
		{/if}

		<fieldset disabled={busy}>
			<legend class="label">Resolution</legend>
			<div class="grid grid-cols-3 gap-2">
				{#each EXPORT_SCALES as s (s.id)}
					<label
						class="flex cursor-pointer flex-col items-center rounded-lg border px-2 py-2 text-sm transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-hover
							{scaleId === s.id ? 'border-brand bg-brand-soft text-brand-text' : 'border-line bg-surface-2 text-muted hover:bg-surface-3 hover:text-fg'}"
					>
						<input type="radio" class="sr-only" name="{uid}-scale" value={s.id} bind:group={scaleId} />
						<span class="font-semibold">{s.label}</span>
					</label>
				{/each}
			</div>
			<p class="mt-2 text-xs text-faint tabular-nums">{pixels.width} × {pixels.height} px per page</p>
		</fieldset>

		{#if session.isComic && session.pageCount > 1}
			<fieldset disabled={busy}>
				<legend class="label">Pages</legend>
				<div class="flex flex-col gap-1.5">
					<label class="flex cursor-pointer items-center gap-2 text-sm text-fg">
						<input type="radio" name="{uid}-scope" value="page" bind:group={scope} />
						This page (page {session.pageIndex + 1})
					</label>
					<label class="flex items-center gap-2 text-sm {canExportAll ? 'cursor-pointer text-fg' : 'cursor-not-allowed text-faint'}">
						<input type="radio" name="{uid}-scope" value="all" bind:group={scope} disabled={!canExportAll} />
						All {session.pageCount} pages, as a zip
						{#if format === 'psd'}<span class="text-xs">(PSD exports one page at a time)</span>{/if}
					</label>
				</div>
			</fieldset>
		{/if}

		{#if busy}
			<div>
				<div class="mb-1 flex justify-between text-xs text-muted">
					<span>{effectiveScope === 'all' ? `Rendering page ${Math.min(done + 1, total)} of ${total}` : 'Rendering…'}</span>
					{#if effectiveScope === 'all'}<span class="tabular-nums">{percent}%</span>{/if}
				</div>
				<div
					class="h-1.5 overflow-hidden rounded-full bg-surface-3"
					role="progressbar"
					aria-label="Export progress"
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={effectiveScope === 'all' ? percent : undefined}
				>
					<div
						class="h-full rounded-full bg-brand-hover transition-[width] {effectiveScope === 'all' ? '' : 'w-1/3 animate-pulse'}"
						style:width={effectiveScope === 'all' ? `${percent}%` : undefined}
					></div>
				</div>
			</div>
		{/if}

		{#if problem}
			<p class="text-sm text-danger" role="alert">{problem}</p>
		{/if}
	</div>

	{#snippet footer()}
		{#if busy}
			<button type="button" class="btn btn-ghost btn-sm" onclick={cancelRun}>Stop</button>
		{:else}
			<button type="button" class="btn btn-ghost btn-sm" onclick={close}>Cancel</button>
		{/if}
		<button type="button" class="btn btn-primary btn-sm" data-autofocus disabled={busy} onclick={run}>
			<Download size={16} />
			{busy ? 'Exporting…' : effectiveScope === 'all' ? 'Export all pages' : 'Export'}
		</button>
	{/snippet}
</Modal>
