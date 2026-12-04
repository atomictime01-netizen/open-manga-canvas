<script lang="ts">
	/** The frame every image action shares: a back row, the action's controls, then cost and the run button. */
	import type { Snippet } from 'svelte';
	import ArrowLeft from 'lucide-svelte/icons/arrow-left';
	import Coins from 'lucide-svelte/icons/coins';
	import LoaderCircle from 'lucide-svelte/icons/loader-circle';
	import { getEditorSession } from '../../session.svelte';

	let {
		title,
		intro = '',
		cost = null,
		runLabel,
		busy,
		canRun = true,
		blocked = '',
		onrun,
		oncancel,
		onback,
		children
	}: {
		title: string;
		/** One or two sentences on what the action does. */
		intro?: string;
		/** Estimated credits. Null hides the figure; 0 shows "Free". */
		cost?: number | null;
		runLabel: string;
		/** A job for this layer is running. */
		busy: boolean;
		canRun?: boolean;
		/** Why the run button is disabled, shown next to it. */
		blocked?: string;
		onrun: () => void;
		oncancel: () => void;
		onback: () => void;
		children?: Snippet;
	} = $props();

	const session = getEditorSession();
	const short = $derived(cost !== null && cost > session.credits);
</script>

<div class="flex flex-col">
	<div class="flex items-center gap-1 border-b border-line px-2 py-1.5">
		<button type="button" class="btn-icon h-8 w-8" aria-label="Back to all actions" title="Back to all actions" onclick={onback}>
			<ArrowLeft size={16} aria-hidden="true" />
		</button>
		<h3 class="m-0 text-sm font-semibold text-fg">{title}</h3>
	</div>

	<div class="flex flex-col gap-3 px-4 py-3">
		{#if intro}<p class="text-xs leading-relaxed text-muted">{intro}</p>{/if}
		{#if children}{@render children()}{/if}
	</div>

	<div class="flex flex-col gap-2 border-t border-line px-4 py-3">
		<div class="flex items-center justify-between gap-2">
			{#if cost !== null}
				<span class="chip" class:is-active={short} title="Estimate. The final charge is set when the job starts.">
					<Coins size={12} aria-hidden="true" />
					{cost === 0 ? 'Free' : `About ${cost} ${cost === 1 ? 'credit' : 'credits'}`}
				</span>
			{:else}
				<span></span>
			{/if}
			{#if busy}
				<div class="flex items-center gap-2">
					<span class="flex items-center gap-1.5 text-xs text-muted">
						<LoaderCircle size={14} class="animate-spin" aria-hidden="true" />
						Working
					</span>
					<button type="button" class="btn btn-ghost btn-sm" onclick={oncancel}>Cancel</button>
				</div>
			{:else}
				<button type="button" class="btn btn-primary btn-sm" disabled={!canRun} onclick={onrun}>{runLabel}</button>
			{/if}
		</div>
		{#if !busy && !canRun && blocked}
			<p class="text-right text-[11px] leading-snug text-faint">{blocked}</p>
		{:else if !busy && short}
			<p class="text-right text-[11px] leading-snug text-brand-text">You have {session.credits} credits, which may not cover this.</p>
		{/if}
	</div>
</div>
