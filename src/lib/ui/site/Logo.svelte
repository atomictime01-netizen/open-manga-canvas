<script lang="ts">
	interface Props {
		/** Tailwind height class for the whole logo. */
		size?: string;
		/** Show only the square mark, without the name. */
		markOnly?: boolean;
		class?: string;
	}

	let { size = 'h-8', markOnly = false, class: className = '' }: Props = $props();
</script>

<!--
	The mark is a manga page in three panels with a speech bubble in the first one; the same drawing
	is static/favicon.svg. The name is live text, so it uses the interface font and stays sharp.
-->
<svg
	viewBox={markOnly ? '0 0 128 128' : '0 0 728 128'}
	width={markOnly ? 128 : 728}
	height="128"
	class="w-auto shrink-0 select-none {size} {className}"
	role="img"
	aria-label="OpenMangaCanvas"
>
	<rect width="128" height="128" rx="28" fill="#0f766e" />
	<polygon points="22,22 106,22 106,60 22,68" fill="#edf3f5" />
	<polygon points="22,76 60,72.4 60,106 22,106" fill="#edf3f5" />
	<polygon points="68,71.6 106,68 106,106 68,106" fill="#edf3f5" />
	<ellipse cx="58" cy="40" rx="20" ry="11" fill="none" stroke="#0f766e" stroke-width="5" />
	<path d="M47 50 L42 60 L56 51" fill="#edf3f5" stroke="#0f766e" stroke-width="5" stroke-linejoin="round" />
	{#if !markOnly}
		<text
			x="156"
			y="87"
			font-family="system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
			font-size="66"
			textLength="564"
			lengthAdjust="spacingAndGlyphs"
		>
			<tspan font-weight="500" fill="#93a4ad">Open</tspan><tspan font-weight="600" fill="#edf3f5">MangaCanvas</tspan>
		</text>
	{/if}
</svg>
