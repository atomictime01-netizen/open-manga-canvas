<script lang="ts">
	/**
	 * A small square preview of a stored image, drawn from the editor's image cache. With `crop` it
	 * shows only that rectangle (given in the pixel space `space`, normally the layer's original size).
	 */
	import { untrack } from 'svelte';
	import type { Bitmap } from '../../../engine/host';
	import { bitmapSize, cropBitmap } from '../../../engine/image';
	import type { Rect, Size } from '../../../engine/types';
	import { getEditorSession } from '../session.svelte';

	let {
		imageId,
		crop = null,
		space = null,
		label
	}: {
		imageId: string | null;
		crop?: Rect | null;
		space?: Size | null;
		/** Describes the picture for assistive technology. */
		label: string;
	} = $props();

	const session = getEditorSession();
	const PIXELS = 192;

	let canvas = $state<HTMLCanvasElement | null>(null);
	let bitmap = $state.raw<Bitmap | null>(null);
	let failed = $state(false);

	// Only redraw when the numbers change, not when the caller hands over an equal new object.
	const cropKey = $derived(
		crop ? `${crop.x}|${crop.y}|${crop.width}|${crop.height}|${space?.width ?? 0}|${space?.height ?? 0}` : ''
	);

	$effect(() => {
		const id = imageId;
		bitmap = null;
		failed = false;
		if (!id) return;
		const hit = session.images.peek(id);
		if (hit) {
			bitmap = hit;
			return;
		}
		let alive = true;
		session.images.load(id).then(
			(b) => {
				if (alive) bitmap = b;
			},
			() => {
				if (alive) failed = true;
			}
		);
		return () => {
			alive = false;
		};
	});

	$effect(() => {
		const c = canvas;
		const b = bitmap;
		void cropKey;
		if (!c || !b) return;
		const ctx = c.getContext('2d');
		if (!ctx) return;
		const size = bitmapSize(b);
		ctx.clearRect(0, 0, PIXELS, PIXELS);
		ctx.imageSmoothingQuality = 'high';
		const rect = untrack(() => crop);
		const within = untrack(() => space);
		if (rect) {
			const kx = within && within.width > 0 ? size.width / within.width : 1;
			const ky = within && within.height > 0 ? size.height / within.height : 1;
			const piece = cropBitmap(b, {
				x: rect.x * kx,
				y: rect.y * ky,
				width: Math.max(1, Math.round(rect.width * kx)),
				height: Math.max(1, Math.round(rect.height * ky))
			});
			ctx.drawImage(piece, 0, 0, PIXELS, PIXELS);
			return;
		}
		// Whole image, cropped to the square from its centre.
		const side = Math.min(size.width, size.height);
		ctx.drawImage(b, (size.width - side) / 2, (size.height - side) / 2, side, side, 0, 0, PIXELS, PIXELS);
	});
</script>

<span class="relative block aspect-square w-full overflow-hidden rounded-md bg-surface-3" role="img" aria-label={label}>
	<canvas bind:this={canvas} width={PIXELS} height={PIXELS} class="block h-full w-full" aria-hidden="true"></canvas>
	{#if !bitmap}
		<span class="absolute inset-0 flex items-center justify-center text-[10px] text-faint">
			{failed ? 'Unavailable' : 'Loading'}
		</span>
	{/if}
</span>
