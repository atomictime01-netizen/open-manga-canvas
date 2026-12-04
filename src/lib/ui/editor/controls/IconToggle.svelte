<script lang="ts">
	/** A square icon button. With `pressed` set it behaves as a toggle and shows the active colour. */
	import type { Snippet } from 'svelte';

	let {
		label,
		pressed,
		disabled = false,
		small = true,
		onclick,
		children
	}: {
		/** Accessible name and tooltip. */
		label: string;
		/** Leave undefined for a plain (non-toggle) icon button. */
		pressed?: boolean;
		disabled?: boolean;
		small?: boolean;
		onclick: () => void;
		children: Snippet;
	} = $props();
</script>

<button
	type="button"
	class="btn-icon shrink-0 {small ? 'h-8 w-8' : ''}"
	class:is-active={pressed === true}
	aria-label={label}
	aria-pressed={pressed}
	title={label}
	{disabled}
	{onclick}
>
	{@render children()}
</button>
