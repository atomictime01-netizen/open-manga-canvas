<script lang="ts">
	/** A square thumbnail of a stored image, drawn from the session's image store. */
	import ImageIcon from 'lucide-svelte/icons/image';
	import { getEditorSession } from '../session.svelte';

	interface Props {
		id: string;
		label: string;
		/** Extra classes for the wrapper (size, rounding). */
		class?: string;
	}

	let { id, label, class: klass = 'h-14 w-14' }: Props = $props();

	const session = getEditorSession();
	const SIDE = 160;

	let canvas = $state<HTMLCanvasElement | null>(null);
	let phase = $state<'loading' | 'ready' | 'error'>('loading');

	$effect(() => {
		const el = canvas;
		const imageId = id;
		if (!el) return;
		let alive = true;
		phase = 'loading';
		session.images.load(imageId).then(
			(bitmap) => {
				if (!alive) return;
				const ctx = el.getContext('2d');
				if (!ctx) return;
				const k = Math.max(SIDE / bitmap.width, SIDE / bitmap.height);
				const w = bitmap.width * k;
				const h = bitmap.height * k;
				ctx.clearRect(0, 0, SIDE, SIDE);
				ctx.drawImage(bitmap, (SIDE - w) / 2, (SIDE - h) / 2, w, h);
				phase = 'ready';
			},
			() => {
				if (alive) phase = 'error';
			}
		);
		return () => {
			alive = false;
		};
	});
</script>

<span class="relative block shrink-0 overflow-hidden rounded-lg border border-line bg-surface-2 {klass}" role="img" aria-label={label}>
	<canvas bind:this={canvas} width={SIDE} height={SIDE} class="h-full w-full" class:opacity-0={phase !== 'ready'}></canvas>
	{#if phase !== 'ready'}
		<span class="absolute inset-0 flex items-center justify-center text-faint" class:animate-pulse={phase === 'loading'}>
			<ImageIcon size={16} />
		</span>
	{/if}
</span>
