<script lang="ts">
	/** A grid of bubble shapes. The procedural bubble is drawn as an ellipse with a tail. */
	import { BUBBLE_STYLES } from '../../../engine/text';

	let {
		value,
		onchange
	}: {
		value: string;
		onchange: (styleId: string) => void;
	} = $props();

	const INK = '#11171b';
	const PAPER = '#ffffff';
	const known = $derived(BUBBLE_STYLES.some((s) => s.id === value) ? value : BUBBLE_STYLES[0]?.id);
</script>

<div class="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Bubble shape">
	{#each BUBBLE_STYLES as style (style.id)}
		{@const active = style.id === known}
		<button
			type="button"
			role="radio"
			aria-checked={active}
			aria-label={style.name}
			title={style.name}
			onclick={() => onchange(style.id)}
			class="flex aspect-square cursor-pointer items-center justify-center rounded-lg border-2 bg-muted p-1.5 transition-colors {active
				? 'border-brand-hover'
				: 'border-transparent hover:border-line-strong'}"
		>
			{#if style.procedural}
				<svg viewBox="0 0 400 300" class="h-full w-full" aria-hidden="true">
					<path
						d="M200 22C294 22 372 70 372 128C372 186 294 234 200 234C180 234 161 232 143 228L92 284L104 215C57 196 28 164 28 128C28 70 106 22 200 22Z"
						fill={PAPER}
						stroke={INK}
						stroke-width="12"
						stroke-linejoin="round"
					/>
				</svg>
			{:else}
				<svg viewBox="0 0 {style.width} {style.height}" class="h-full w-full" aria-hidden="true">
					{#each style.paths as p, i (i)}
						<path d={p.path} fill={p.fill === 'ink' ? INK : PAPER} />
					{/each}
				</svg>
			{/if}
		</button>
	{/each}
</div>
