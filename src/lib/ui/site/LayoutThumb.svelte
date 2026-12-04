<script lang="ts">
	/** A page layout drawn as a small manga page: white paper, black panels. */
	import { PAGE_H, PAGE_LAYOUTS, PAGE_W } from './shapes';

	interface Props {
		/** Index into the twelve layouts (wraps around). */
		layout: number;
		/** Panel index to fill red, for emphasis. */
		accent?: number;
		/** Dark panels on white paper, or outlined panels on white paper. */
		tone?: 'ink' | 'outline';
		class?: string;
	}

	let { layout, accent = -1, tone = 'ink', class: className = '' }: Props = $props();

	const preset = $derived(PAGE_LAYOUTS[((layout % PAGE_LAYOUTS.length) + PAGE_LAYOUTS.length) % PAGE_LAYOUTS.length]);
</script>

<svg viewBox="0 0 {PAGE_W} {PAGE_H}" class={className} aria-hidden="true" focusable="false">
	<rect width={PAGE_W} height={PAGE_H} fill="#edf3f5" />
	{#each preset.panels as points, i (i)}
		<polygon
			{points}
			fill={i === accent ? '#0f766e' : tone === 'ink' ? '#11171b' : '#edf3f5'}
			stroke="#0b0f12"
			stroke-width={tone === 'ink' ? 0 : 3}
			stroke-linejoin="miter"
		/>
	{/each}
</svg>
