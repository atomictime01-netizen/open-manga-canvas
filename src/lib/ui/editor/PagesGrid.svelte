<script lang="ts">
	/** Page thumbnails of a comic: select, add, insert after, duplicate, delete and drag to reorder. */
	import { onDestroy } from 'svelte';
	import Copy from 'lucide-svelte/icons/copy';
	import Plus from 'lucide-svelte/icons/plus';
	import Trash2 from 'lucide-svelte/icons/trash-2';
	import { renderPageThumbnail } from '../../engine/export';
	import type { PageState } from '../../engine/state';
	import { getEditorSession } from './session.svelte';

	const session = getEditorSession();
	const editor = session.editor;

	const THUMB_SIDE = 240;
	const DEBOUNCE_MS = 600;

	const pages = $derived(
		session.read(() => editor.state.pages.map((p, index) => ({ uuid: p.uuid, index, stored: p.thumbDirty ? null : (p.thumbnailUrl ?? null) })))
	);
	const aspect = $derived(session.read(() => `${editor.state.config.width} / ${editor.state.config.height}`));

	/* ----- thumbnails ----- */

	/** Rendered thumbnails by page uuid. */
	let thumbs = $state<Record<string, string>>({});
	/** The document revision each page was last rendered at. */
	const renderedAt = new WeakMap<PageState, number>();
	let timer: ReturnType<typeof setTimeout> | null = null;
	let running = false;
	let alive = true;

	$effect(() => {
		void session.version;
		schedule();
	});

	onDestroy(() => {
		alive = false;
		if (timer) clearTimeout(timer);
	});

	function schedule(): void {
		if (timer) clearTimeout(timer);
		timer = setTimeout(() => void refresh(), DEBOUNCE_MS);
	}

	function isStale(page: PageState, rendered: Record<string, string>): boolean {
		if (!rendered[page.uuid]) return page.thumbDirty || !page.thumbnailUrl;
		return page.thumbDirty && renderedAt.get(page) !== editor.state.revision;
	}

	/** Renders every page whose thumbnail is out of date, one at a time. */
	async function refresh(): Promise<void> {
		timer = null;
		if (running) {
			schedule();
			return;
		}
		running = true;
		try {
			const state = editor.state;
			for (const page of [...state.pages]) {
				if (!alive) return;
				const index = state.pages.indexOf(page);
				if (index === -1 || !isStale(page, thumbs)) continue;

				const revision = state.revision;
				// Pictures loaded only for this thumbnail are dropped again afterwards.
				const borrowed = [...state.imageIds(index)].filter((id) => session.images.status(id) !== 'ready');
				try {
					const url = await renderPageThumbnail(state, index, session.images, THUMB_SIDE);
					if (!alive) return;
					thumbs[page.uuid] = url;
					// The first page's flag also tells the saver to refresh the workspace thumbnail, so it is
					// left for the saver to clear. Every other page is marked clean here.
					if (state.pages[0] !== page && state.revision === revision) page.thumbDirty = false;
				} catch {
					// Keep the old thumbnail; the next change tries again.
				}
				renderedAt.set(page, revision);

				if (borrowed.length && state.page !== page) {
					const keep = state.imageIds(state.pageIndex);
					session.images.release(borrowed.filter((id) => !keep.has(id)));
				}
			}
			// Forget thumbnails of pages that no longer exist.
			const live = new Set(state.pages.map((p) => p.uuid));
			for (const uuid of Object.keys(thumbs)) if (!live.has(uuid)) delete thumbs[uuid];
		} finally {
			running = false;
		}
	}

	/* ----- actions ----- */

	function removePage(index: number): void {
		session.confirm({
			title: `Delete page ${index + 1}?`,
			message: 'The page and everything on it will be removed. This cannot be undone.',
			confirmLabel: 'Delete page',
			danger: true,
			onConfirm: () => editor.removePage(index)
		});
	}

	function onTileKey(e: KeyboardEvent, index: number): void {
		if (!e.altKey) return;
		const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : 0;
		if (!step) return;
		e.preventDefault();
		const to = index + step;
		if (to >= 0 && to < session.pageCount) editor.movePage(index, to);
	}

	/* ----- drag to reorder ----- */

	let dragFrom = $state<number | null>(null);
	let dragOver = $state<number | null>(null);

	function reorder(index: number) {
		return (node: HTMLElement): (() => void) => {
			const start = (e: DragEvent) => {
				dragFrom = index;
				if (e.dataTransfer) {
					e.dataTransfer.effectAllowed = 'move';
					e.dataTransfer.setData('text/plain', `page ${index + 1}`);
				}
			};
			const over = (e: DragEvent) => {
				if (dragFrom === null) return;
				e.preventDefault();
				if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
				dragOver = index;
			};
			const drop = (e: DragEvent) => {
				if (dragFrom === null) return;
				e.preventDefault();
				e.stopPropagation();
				const from = dragFrom;
				dragFrom = null;
				dragOver = null;
				if (from !== index) editor.movePage(from, index);
			};
			const end = () => {
				dragFrom = null;
				dragOver = null;
			};
			node.addEventListener('dragstart', start);
			node.addEventListener('dragover', over);
			node.addEventListener('drop', drop);
			node.addEventListener('dragend', end);
			return () => {
				node.removeEventListener('dragstart', start);
				node.removeEventListener('dragover', over);
				node.removeEventListener('drop', drop);
				node.removeEventListener('dragend', end);
			};
		};
	}

	const SMALL_BTN =
		'inline-flex h-6 w-6 cursor-pointer pointer-coarse:h-9 pointer-coarse:w-9 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface-3 hover:text-fg disabled:cursor-not-allowed disabled:opacity-40';
</script>

<section class="border-b border-line p-3" aria-label="Pages">
	<header class="mb-2 flex items-center justify-between">
		<h2 class="section-title">Pages <span class="font-normal text-faint tabular-nums">{session.pageCount}</span></h2>
		<button type="button" class="btn-icon -my-1.5 -mr-1.5" aria-label="Add a page at the end" title="Add page" onclick={() => editor.addPage()}>
			<Plus size={17} />
		</button>
	</header>

	<ul class="grid grid-cols-2 gap-x-2 gap-y-2.5">
		{#each pages as page (page.uuid)}
			{@const current = page.index === session.pageIndex}
			{@const src = thumbs[page.uuid] ?? page.stored}
			<li
				class="min-w-0 rounded-lg transition-opacity {dragFrom === page.index ? 'opacity-40' : ''}
					{dragOver === page.index && dragFrom !== null && dragFrom !== page.index ? 'outline-2 outline-offset-2 outline-brand-hover' : ''}"
				draggable="true"
				{@attach reorder(page.index)}
			>
				<button
					type="button"
					class="block w-full cursor-pointer overflow-hidden rounded-lg border-2 bg-white transition-colors
						{current ? 'border-brand' : 'border-line hover:border-line-strong'}"
					style:aspect-ratio={aspect}
					aria-label="Page {page.index + 1}"
					aria-current={current ? 'page' : undefined}
					title="Page {page.index + 1}. Drag, or press Alt + arrow keys, to reorder"
					onclick={() => editor.setPage(page.index)}
					onkeydown={(e) => onTileKey(e, page.index)}
				>
					{#if src}
						<img {src} alt="" class="h-full w-full object-cover" draggable="false" />
					{/if}
				</button>
				<div class="mt-1 flex items-center justify-between">
					<span class="pl-0.5 text-xs tabular-nums {current ? 'font-semibold text-fg' : 'text-muted'}">{page.index + 1}</span>
					<span class="flex">
						<button
							type="button"
							class={SMALL_BTN}
							aria-label="Insert a page after page {page.index + 1}"
							title="Insert page after"
							onclick={() => editor.addPage(page.index)}
						>
							<Plus size={13} />
						</button>
						<button
							type="button"
							class={SMALL_BTN}
							aria-label="Duplicate page {page.index + 1}"
							title="Duplicate page"
							onclick={() => editor.duplicatePage(page.index)}
						>
							<Copy size={13} />
						</button>
						<button
							type="button"
							class={SMALL_BTN}
							aria-label="Delete page {page.index + 1}"
							title={session.pageCount > 1 ? 'Delete page' : 'A comic needs at least one page'}
							disabled={session.pageCount <= 1}
							onclick={() => removePage(page.index)}
						>
							<Trash2 size={13} />
						</button>
					</span>
				</div>
			</li>
		{/each}
	</ul>
</section>
