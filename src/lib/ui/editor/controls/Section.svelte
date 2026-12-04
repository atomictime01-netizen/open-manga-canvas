<script lang="ts">
	/** A titled group of controls that folds away. */
	import type { Snippet } from 'svelte';
	import ChevronDown from 'lucide-svelte/icons/chevron-down';

	let {
		title,
		open = $bindable(true),
		actions,
		children
	}: {
		title: string;
		open?: boolean;
		/** Small controls shown at the right of the title row. */
		actions?: Snippet;
		children: Snippet;
	} = $props();

	const uid = $props.id();
</script>

<section class="border-b border-line last:border-b-0">
	<div class="flex items-center gap-1 pr-2">
		<h3 class="m-0 min-w-0 flex-1">
			<button
				type="button"
				class="flex w-full cursor-pointer items-center gap-2 px-4 py-2.5 text-left hover:bg-surface-2 pointer-coarse:py-3.5"
				aria-expanded={open}
				aria-controls="{uid}-body"
				onclick={() => (open = !open)}
			>
				<ChevronDown size={14} class="shrink-0 text-faint transition-transform {open ? '' : '-rotate-90'}" aria-hidden="true" />
				<span class="section-title truncate">{title}</span>
			</button>
		</h3>
		{#if actions}{@render actions()}{/if}
	</div>
	{#if open}
		<div id="{uid}-body" class="flex flex-col gap-3 px-4 pt-1 pb-4">
			{@render children()}
		</div>
	{/if}
</section>
