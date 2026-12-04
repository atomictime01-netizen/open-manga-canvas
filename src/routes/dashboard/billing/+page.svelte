<script lang="ts">
	import Coins from 'lucide-svelte/icons/coins';
	import Info from 'lucide-svelte/icons/info';
	import { ROUTES, type CheckoutRequest, type CheckoutResponse, type CreditEntry } from '#lib/api/contract.ts';
	import PlanCard from '#lib/ui/site/PlanCard.svelte';
	import { creditBalance, formatDateTime, formatNumber, formatPrice } from '#lib/ui/site/format.ts';
	import { errorMessage, isNotConfigured, send } from '#lib/ui/site/http.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const plans = $derived(data.plans ?? []);
	const packs = $derived(data.packs ?? []);
	const history = $derived<CreditEntry[]>(data.history ?? []);
	const balance = $derived(creditBalance(data.credits));
	const planId = $derived(data.credits?.plan ?? data.user.plan);
	const currentPlan = $derived(plans.find((plan) => plan.id === planId));
	const highlight = $derived(Math.floor((plans.length - 1) / 2));

	/** Set when the server answers that checkout does not exist in this build. */
	let checkoutMissing = $state(false);
	const canBuy = $derived(data.billingConfigured === true && !checkoutMissing);

	let busyKey = $state('');
	let checkoutError = $state('');

	async function checkout(kind: CheckoutRequest['kind'], id: string) {
		if (busyKey) return;
		busyKey = `${kind}:${id}`;
		checkoutError = '';
		try {
			const body: CheckoutRequest = { kind, id };
			const reply = await send<CheckoutResponse>(ROUTES.checkout, { body });
			if (!reply?.url) throw new Error('The server did not return a payment page.');
			location.href = reply.url;
		} catch (error) {
			if (isNotConfigured(error)) checkoutMissing = true;
			else checkoutError = errorMessage(error, 'Could not start the checkout.');
		} finally {
			busyKey = '';
		}
	}

	const statusLabel: Record<CreditEntry['status'], string> = {
		pending: 'Pending',
		settled: 'Settled',
		refunded: 'Refunded'
	};

	function amountText(amount: number): string {
		if (amount > 0) return `+${formatNumber(amount)}`;
		if (amount < 0) return `−${formatNumber(Math.abs(amount))}`;
		return '0';
	}
</script>

<svelte:head>
	<title>Billing · OpenMangaCanvas</title>
</svelte:head>

<h1 class="headline text-3xl text-fg sm:text-4xl">Billing</h1>
<p class="mt-2 text-sm text-muted">Your plan, your credits, and where they went.</p>

<div class="mt-8 grid gap-4 sm:grid-cols-2">
	<section class="rounded-2xl border border-line bg-surface p-6" aria-labelledby="balance-title">
		<h2 id="balance-title" class="section-title">Credit balance</h2>
		<p class="mt-3 flex items-center gap-3">
			<Coins size={26} aria-hidden="true" class="text-brand-text" />
			<span class="headline text-5xl text-fg tabular-nums">{formatNumber(balance)}</span>
		</p>
		<p class="mt-3 text-sm leading-relaxed text-muted">
			Credits pay for story planning, drawing and image tools. Layout, lettering and export are free.
		</p>
	</section>
	<section class="rounded-2xl border border-line bg-surface p-6" aria-labelledby="plan-title">
		<h2 id="plan-title" class="section-title">Current plan</h2>
		<p class="headline mt-3 text-5xl text-fg">{currentPlan?.name ?? planId}</p>
		<p class="mt-3 text-sm leading-relaxed text-muted">
			{#if currentPlan}
				{formatNumber(currentPlan.monthlyCredits)} credits each month{currentPlan.priceUsd > 0
					? `, ${formatPrice(currentPlan.priceUsd)} per month`
					: ', free'}.
			{:else}
				Plan details could not be loaded.
			{/if}
		</p>
	</section>
</div>

{#if !canBuy}
	<div class="mt-6 flex gap-3 rounded-2xl border border-line-strong bg-surface-2 p-5" role="note">
		<Info size={20} aria-hidden="true" class="mt-0.5 shrink-0 text-warn" />
		<div>
			<p class="text-sm font-semibold text-fg">Purchases are not available in this build.</p>
			<p class="mt-1 text-sm leading-relaxed text-muted">
				Payments are not connected yet, so plans and credit packs cannot be bought. Nothing will be charged.
				Your current credits and every editor tool keep working.
			</p>
		</div>
	</div>
{/if}

{#if checkoutError}
	<p class="mt-6 rounded-xl border border-red-900 bg-danger-soft px-4 py-3 text-sm text-danger" role="alert">{checkoutError}</p>
{/if}

<section class="mt-12" aria-labelledby="plans-title">
	<h2 id="plans-title" class="section-title flex items-center gap-3">
		Plans
		<span class="h-px flex-1 bg-line" aria-hidden="true"></span>
	</h2>
	<ul class="mt-5 grid gap-5 lg:grid-cols-3">
		{#each plans as plan, i (plan.id)}
			<li>
				<PlanCard {plan} level={3} highlighted={i === highlight} current={plan.id === planId}>
					{#snippet action()}
						{#if plan.id === planId}
							<button type="button" class="btn btn-quiet w-full" disabled>Current plan</button>
						{:else if plan.priceUsd > 0}
							<button
								type="button"
								class="btn w-full {i === highlight ? 'btn-primary' : 'btn-ghost'}"
								disabled={!canBuy || busyKey !== ''}
								onclick={() => checkout('plan', plan.id)}
							>
								{#if !canBuy}
									Not available yet
								{:else if busyKey === `plan:${plan.id}`}
									Opening checkout…
								{:else}
									Choose {plan.name}
								{/if}
							</button>
						{:else}
							<p class="text-center text-xs text-faint">Included with every account.</p>
						{/if}
					{/snippet}
				</PlanCard>
			</li>
		{/each}
	</ul>
</section>

{#if packs.length}
	<section class="mt-12" aria-labelledby="packs-title">
		<h2 id="packs-title" class="section-title flex items-center gap-3">
			Credit packs
			<span class="h-px flex-1 bg-line" aria-hidden="true"></span>
		</h2>
		<p class="mt-3 text-sm text-muted">A one-time top-up, added to your balance.</p>
		<ul class="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
			{#each packs as pack (pack.id)}
				<li class="flex flex-col rounded-2xl border border-line bg-surface p-5">
					<p class="headline text-4xl text-fg tabular-nums">{formatNumber(pack.credits)}</p>
					<p class="mt-1 text-sm text-muted">credits</p>
					<div class="mt-6 flex items-center justify-between gap-3 border-t border-line pt-4">
						<p class="text-lg font-semibold text-fg tabular-nums">{formatPrice(pack.priceUsd)}</p>
						<button
							type="button"
							class="btn btn-light btn-sm"
							disabled={!canBuy || busyKey !== ''}
							aria-label="Buy {formatNumber(pack.credits)} credits for {formatPrice(pack.priceUsd)}"
							onclick={() => checkout('pack', pack.id)}
						>
							{#if !canBuy}
								Not available
							{:else if busyKey === `pack:${pack.id}`}
								Opening…
							{:else}
								Buy
							{/if}
						</button>
					</div>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<section class="mt-12" aria-labelledby="history-title">
	<h2 id="history-title" class="section-title flex items-center gap-3">
		Credit history
		<span class="h-px flex-1 bg-line" aria-hidden="true"></span>
	</h2>

	{#if history.length === 0}
		<p class="mt-5 rounded-2xl border border-dashed border-line-strong p-6 text-sm text-muted">
			No credit activity yet. Charges, refunds and top-ups will be listed here.
		</p>
	{:else}
		<div class="mt-5 overflow-x-auto rounded-2xl border border-line bg-surface">
			<table class="w-full min-w-[36rem] text-left text-sm">
				<caption class="sr-only">Credit history, newest first</caption>
				<thead class="border-b border-line text-xs text-muted">
					<tr>
						<th scope="col" class="px-4 py-3 font-medium">Date</th>
						<th scope="col" class="px-4 py-3 font-medium">Description</th>
						<th scope="col" class="px-4 py-3 text-right font-medium">Amount</th>
						<th scope="col" class="px-4 py-3 font-medium">Status</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-line">
					{#each history as entry (entry.id)}
						<tr>
							<td class="px-4 py-3 whitespace-nowrap text-muted">
								<time datetime={entry.at}>{formatDateTime(entry.at)}</time>
							</td>
							<td class="px-4 py-3 text-fg">{entry.description}</td>
							<td class="px-4 py-3 text-right font-semibold whitespace-nowrap tabular-nums {entry.amount > 0 ? 'text-ok' : 'text-fg'}">
								{amountText(entry.amount)}
							</td>
							<td class="px-4 py-3">
								<span class="chip {entry.status === 'pending' ? 'border-warn/50 text-warn' : ''}">
									{statusLabel[entry.status] ?? entry.status}
								</span>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</section>
