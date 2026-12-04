<script lang="ts">
	/** A modal listing the pictures already stored for this account. Picking one reports it and closes. */
	import { onMount } from 'svelte';
	import X from 'lucide-svelte/icons/x';
	import { api } from '../../../api/client';
	import type { GalleryImage } from '../../../api/contract';

	let {
		onpick,
		onclose
	}: {
		onpick: (image: GalleryImage) => void;
		onclose: () => void;
	} = $props();

	const PAGE = 40;

	let dialog = $state<HTMLDialogElement | null>(null);
	let images = $state<GalleryImage[]>([]);
	let cursor = $state<string | null>(null);
	let phase = $state<'loading' | 'ready' | 'error'>('loading');
	let problem = $state('');
	let alive = true;

	async function load(): Promise<void> {
		phase = 'loading';
		try {
			const reply = await api.gallery({ cursor, limit: PAGE });
			if (!alive) return;
			const seen = new Set(images.map((i) => i.id));
			images = [...images, ...(reply.images ?? []).filter((i) => !seen.has(i.id))];
			cursor = reply.nextCursor ?? null;
			phase = 'ready';
		} catch (err) {
			if (!alive) return;
			problem = err instanceof Error && err.message ? err.message : 'The gallery could not be loaded.';
			phase = 'error';
		}
	}

	onMount(() => {
		dialog?.showModal();
		void load();
		return () => {
			alive = false;
		};
	});

	function pick(image: GalleryImage): void {
		onpick(image);
		dialog?.close();
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog
	bind:this={dialog}
	aria-labelledby="gallery-dialog-title"
	data-no-shortcuts
	class="m-auto w-[min(46rem,calc(100vw-2rem))] rounded-2xl border border-line bg-surface p-0 text-fg shadow-pop backdrop:bg-black/70"
	{onclose}
	onclick={(e) => {
		if (e.target === e.currentTarget) dialog?.close();
	}}
>
	<div class="flex max-h-[min(42rem,calc(100vh-2rem))] flex-col">
		<header class="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
			<h2 id="gallery-dialog-title" class="m-0 text-base font-semibold">Pick from your gallery</h2>
			<button type="button" class="btn-icon -mr-2" aria-label="Close" title="Close" onclick={() => dialog?.close()}>
				<X size={18} aria-hidden="true" />
			</button>
		</header>

		<div class="min-h-40 flex-1 overflow-y-auto px-5 py-4">
			{#if images.length > 0}
				<ul class="m-0 grid list-none grid-cols-3 gap-2 p-0 sm:grid-cols-4">
					{#each images as image (image.id)}
						<li>
							<button
								type="button"
								class="block w-full cursor-pointer overflow-hidden rounded-lg border-2 border-transparent bg-surface-2 transition-colors hover:border-brand-hover"
								title={image.prompt ?? 'Picture'}
								onclick={() => pick(image)}
							>
								<img
									src={image.url}
									alt={image.prompt ? `Picture: ${image.prompt.slice(0, 120)}` : 'Stored picture'}
									width={image.width}
									height={image.height}
									loading="lazy"
									decoding="async"
									class="block aspect-square h-auto w-full object-cover"
								/>
							</button>
						</li>
					{/each}
				</ul>
			{:else if phase === 'ready'}
				<p class="py-8 text-center text-sm text-muted">
					Your gallery is empty. Pictures you generate or import show up here.
				</p>
			{/if}

			{#if phase === 'loading'}
				<p class="py-6 text-center text-sm text-muted" role="status">Loading pictures</p>
			{:else if phase === 'error'}
				<div class="flex flex-col items-center gap-3 py-6 text-center" role="alert">
					<p class="text-sm text-brand-text">{problem}</p>
					<button type="button" class="btn btn-ghost btn-sm" onclick={() => void load()}>Try again</button>
				</div>
			{:else if cursor}
				<div class="flex justify-center pt-4">
					<button type="button" class="btn btn-quiet btn-sm" onclick={() => void load()}>Show more</button>
				</div>
			{/if}
		</div>
	</div>
</dialog>
