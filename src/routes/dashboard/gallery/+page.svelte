<script lang="ts">
	import ChevronLeft from 'lucide-svelte/icons/chevron-left';
	import ChevronRight from 'lucide-svelte/icons/chevron-right';
	import Download from 'lucide-svelte/icons/download';
	import Plus from 'lucide-svelte/icons/plus';
	import { ROUTES, type GalleryImage, type GalleryResponse } from '#lib/api/contract.ts';
	import Dialog from '#lib/ui/site/Dialog.svelte';
	import { formatDateTime } from '#lib/ui/site/format.ts';
	import { errorMessage, send } from '#lib/ui/site/http.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	/** Pages fetched with "Load more", on top of the first page from the server. */
	let more = $state<GalleryImage[]>([]);
	let moreCursor = $state<string | null | undefined>(undefined);
	let loading = $state(false);
	let loadError = $state('');

	const images = $derived.by(() => {
		const seen = new Set<string>();
		const all: GalleryImage[] = [];
		for (const image of [...(data.images ?? []), ...more]) {
			if (seen.has(image.id)) continue;
			seen.add(image.id);
			all.push(image);
		}
		return all;
	});
	const nextCursor = $derived(moreCursor === undefined ? (data.nextCursor ?? null) : moreCursor);

	let viewerOpen = $state(false);
	let viewerId = $state<string | null>(null);
	const viewerIndex = $derived(images.findIndex((image) => image.id === viewerId));
	const viewing = $derived(viewerIndex >= 0 ? images[viewerIndex] : null);

	async function loadMore() {
		if (loading || !nextCursor) return;
		loading = true;
		loadError = '';
		try {
			const reply = await send<GalleryResponse>(`${ROUTES.images}?cursor=${encodeURIComponent(nextCursor)}`);
			more = [...more, ...(reply?.images ?? [])];
			moreCursor = reply?.nextCursor ?? null;
		} catch (error) {
			loadError = errorMessage(error, 'Could not load more images.');
		} finally {
			loading = false;
		}
	}

	function view(image: GalleryImage) {
		viewerId = image.id;
		viewerOpen = true;
	}

	function step(delta: number) {
		const target = images[viewerIndex + delta];
		if (target) viewerId = target.id;
	}

	function onkeydown(event: KeyboardEvent) {
		if (!viewerOpen) return;
		if (event.key === 'ArrowLeft') step(-1);
		else if (event.key === 'ArrowRight') step(1);
	}

	const label = (image: GalleryImage): string => image.prompt?.trim() || 'Image without a prompt';
</script>

<svelte:head>
	<title>Gallery · OpenMangaCanvas</title>
</svelte:head>

<svelte:window {onkeydown} />

<div class="flex flex-wrap items-end justify-between gap-4">
	<div>
		<h1 class="headline text-3xl text-fg sm:text-4xl">Gallery</h1>
		<p class="mt-2 text-sm text-muted">Every image you have generated, newest first.</p>
	</div>
</div>

{#if images.length === 0}
	<section class="mt-10 rounded-2xl border border-line bg-surface p-6 sm:p-10" aria-labelledby="empty-title">
		<div class="grid items-center gap-8 md:grid-cols-[auto_1fr]">
			<svg viewBox="0 0 200 130" class="mx-auto h-auto w-52" aria-hidden="true" focusable="false">
				<rect x="6" y="20" width="84" height="100" fill="none" stroke="#3b4952" stroke-width="3" stroke-dasharray="7 6" />
				<rect x="60" y="8" width="84" height="100" fill="#1d1a1a" stroke="#3b4952" stroke-width="3" />
				<rect x="110" y="24" width="84" height="100" fill="#edf3f5" />
				<circle cx="170" cy="50" r="12" fill="#0f766e" />
				<path d="M110 108 L136 80 L154 98 L168 86 L194 110 V124 H110 Z" fill="#0b0f12" />
			</svg>
			<div>
				<h2 id="empty-title" class="headline text-2xl text-fg sm:text-3xl">No images yet.</h2>
				<p class="mt-3 max-w-md text-sm leading-relaxed text-muted">
					Images you generate in the editor are collected here, with the prompt and model that made them. Open
					a comic and draw a panel to see the first one.
				</p>
				<a href="/editor?type=COMIC" data-sveltekit-preload-data="off" class="btn btn-primary mt-6">
					<Plus size={16} aria-hidden="true" />
					New comic
				</a>
			</div>
		</div>
	</section>
{:else}
	<ul class="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
		{#each images as image (image.id)}
			<li>
				<button
					type="button"
					class="group block w-full cursor-pointer overflow-hidden rounded-xl border border-line bg-surface-2 transition-colors hover:border-line-strong"
					aria-label="View image: {label(image)}"
					onclick={() => view(image)}
				>
					<img
						src={image.url}
						alt=""
						width={image.width}
						height={image.height}
						loading="lazy"
						decoding="async"
						class="aspect-square h-auto w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
					/>
				</button>
			</li>
		{/each}
	</ul>

	<div class="mt-8 flex flex-col items-center gap-3">
		{#if loadError}
			<p class="text-sm text-danger" role="alert">{loadError}</p>
		{/if}
		{#if nextCursor}
			<button type="button" class="btn btn-ghost" onclick={loadMore} disabled={loading}>
				{loading ? 'Loading…' : 'Load more'}
			</button>
		{:else}
			<p class="text-xs text-faint">
				{images.length} {images.length === 1 ? 'image' : 'images'}. That is all of them.
			</p>
		{/if}
	</div>
{/if}

<Dialog bind:open={viewerOpen} title="Image details" size="xl">
	{#if viewing}
		<div class="grid gap-6 md:grid-cols-[1.5fr_1fr]">
			<div class="flex items-center justify-center rounded-xl bg-ink p-2">
				<img
					src={viewing.url}
					alt={label(viewing)}
					width={viewing.width}
					height={viewing.height}
					class="max-h-[62dvh] w-auto max-w-full rounded-lg object-contain"
				/>
			</div>
			<div class="flex min-w-0 flex-col">
				<dl class="grid gap-4 text-sm">
					<div>
						<dt class="section-title">Prompt</dt>
						<dd class="mt-1.5 leading-relaxed break-words whitespace-pre-wrap text-fg">
							{viewing.prompt?.trim() || 'No prompt was saved with this image.'}
						</dd>
					</div>
					<div class="grid grid-cols-2 gap-4">
						<div>
							<dt class="section-title">Model</dt>
							<dd class="mt-1.5 break-words text-fg">{viewing.model ?? 'Not recorded'}</dd>
						</div>
						<div>
							<dt class="section-title">Size</dt>
							<dd class="mt-1.5 text-fg tabular-nums">{viewing.width} × {viewing.height} px</dd>
						</div>
					</div>
					<div>
						<dt class="section-title">Created</dt>
						<dd class="mt-1.5 text-fg">
							<time datetime={viewing.createdAt}>{formatDateTime(viewing.createdAt)}</time>
						</dd>
					</div>
				</dl>
				<a
					href="{ROUTES.imageDownload}?id={encodeURIComponent(viewing.id)}"
					download
					class="btn btn-primary mt-6 self-start md:mt-auto"
				>
					<Download size={16} aria-hidden="true" />
					Download
				</a>
			</div>
		</div>
	{/if}
	{#snippet footer()}
		<p class="mr-auto text-xs text-faint tabular-nums" aria-live="polite">
			{viewerIndex + 1} of {images.length}{nextCursor ? '+' : ''}
		</p>
		<button type="button" class="btn btn-ghost btn-sm" onclick={() => step(-1)} disabled={viewerIndex <= 0}>
			<ChevronLeft size={14} aria-hidden="true" />
			Previous
		</button>
		<button
			type="button"
			class="btn btn-ghost btn-sm"
			onclick={() => step(1)}
			disabled={viewerIndex < 0 || viewerIndex >= images.length - 1}
		>
			Next
			<ChevronRight size={14} aria-hidden="true" />
		</button>
	{/snippet}
</Dialog>
