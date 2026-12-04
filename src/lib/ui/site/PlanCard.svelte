<script lang="ts">
	import type { Snippet } from 'svelte';
	import Check from 'lucide-svelte/icons/check';
	import type { PlanInfo } from '../../api/contract';
	import { formatNumber, formatPrice } from './format';

	interface Props {
		plan: PlanInfo;
		/** Draw the card with the red frame. */
		highlighted?: boolean;
		/** The signed-in user's plan. */
		current?: boolean;
		/** Heading level for the plan name. */
		level?: 2 | 3;
		/** The button or link under the feature list. */
		action?: Snippet;
	}

	let { plan, highlighted = false, current = false, level = 2, action }: Props = $props();
</script>

<article
	class="relative flex h-full flex-col rounded-2xl border bg-surface p-6 {highlighted
		? 'border-brand shadow-[6px_6px_0_0_var(--color-brand)]'
		: 'border-line'}"
>
	<div class="flex items-center justify-between gap-3">
		<svelte:element this={`h${level}`} class="text-lg font-semibold text-fg">{plan.name}</svelte:element>
		{#if current}
			<span class="chip is-active">Your plan</span>
		{/if}
	</div>

	<p class="mt-4 flex items-baseline gap-1.5">
		<span class="headline text-5xl text-fg tabular-nums">{formatPrice(plan.priceUsd)}</span>
		<span class="text-sm text-muted">{plan.priceUsd > 0 ? 'per month' : 'no card needed'}</span>
	</p>
	<p class="mt-2 text-sm text-muted">
		<span class="font-semibold text-fg tabular-nums">{formatNumber(plan.monthlyCredits)}</span> credits each month
	</p>

	<ul class="mt-6 grid gap-2.5 border-t border-line pt-6 text-sm text-fg">
		{#each plan.features as feature (feature)}
			<li class="flex gap-2.5">
				<Check size={16} aria-hidden="true" class="mt-0.5 shrink-0 text-brand-text" />
				<span>{feature}</span>
			</li>
		{/each}
	</ul>

	{#if action}
		<div class="mt-auto pt-8">
			{@render action()}
		</div>
	{/if}
</article>
