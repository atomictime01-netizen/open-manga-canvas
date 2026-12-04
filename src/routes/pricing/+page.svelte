<script lang="ts">
	import PlanCard from '#lib/ui/site/PlanCard.svelte';
	import SiteFooter from '#lib/ui/site/SiteFooter.svelte';
	import SiteNav from '#lib/ui/site/SiteNav.svelte';
	import { formatNumber, formatPrice } from '#lib/ui/site/format.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const user = $derived(data.user ?? null);
	const plans = $derived(data.plans ?? []);
	const packs = $derived(data.packs ?? []);
	/** The middle plan gets the red frame. */
	const highlight = $derived(Math.floor((plans.length - 1) / 2));
	const billingHref = $derived(user ? '/dashboard/billing' : '/auth');
	/** Only true when the server says payments are set up. */
	const billingReady = $derived((data as { billingConfigured?: boolean }).billingConfigured === true);

	const uses = [
		{ title: 'Planning a story', body: 'Turning what you wrote into panels, prompts and dialogue.' },
		{ title: 'Drawing a panel', body: 'Each image costs a few credits. The exact number depends on the model you pick.' },
		{ title: 'Image tools', body: 'Variations, repainting a masked area, upscaling, and removing or replacing a background.' }
	];
</script>

<svelte:head>
	<title>Pricing · OpenMangaCanvas</title>
	<meta name="description" content="OpenMangaCanvas plans and credit packs, and what a credit is used for." />
</svelte:head>

<div class="min-h-dvh bg-ink">
	<SiteNav {user} />

	<main>
		<section class="omc-backdrop border-b border-line">
			<div class="relative mx-auto max-w-6xl px-4 pt-14 pb-20 sm:px-6 sm:pt-20">
				<p class="eyebrow">Pricing</p>
				<h1 class="headline mt-3 max-w-3xl text-5xl text-fg sm:text-6xl">
					Pay for the drawing, not the editor.
				</h1>
				<p class="mt-6 max-w-2xl text-lg leading-relaxed text-muted">
					Every plan has the whole editor and every export format. Plans differ only in how many credits you
					get each month.
				</p>

				{#if !billingReady}
					<div class="mt-8 max-w-2xl rounded-xl border border-line bg-surface/90 px-4 py-3 text-sm text-muted" role="note">
						<span class="font-semibold text-fg">Payments are not connected in this build.</span>
						The prices below are the planned ones. You can use the free plan today; paid plans and credit
						packs cannot be bought yet.
					</div>
				{/if}

				{#if plans.length}
					<ul class="mt-12 grid gap-6 lg:grid-cols-3">
						{#each plans as plan, i (plan.id)}
							<li>
								<PlanCard {plan} highlighted={i === highlight} current={user?.plan === plan.id}>
									{#snippet action()}
										{#if user}
											<a href="/dashboard/billing" class="btn w-full {i === highlight ? 'btn-primary' : 'btn-ghost'}">
												{user.plan === plan.id ? 'Manage in billing' : 'Go to billing'}
											</a>
										{:else}
											<a href="/auth" class="btn w-full {i === highlight ? 'btn-primary' : 'btn-ghost'}">
												{plan.priceUsd > 0 ? 'Sign in to choose' : 'Start for free'}
											</a>
										{/if}
									{/snippet}
								</PlanCard>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="mt-12 text-sm text-muted">Plans could not be loaded. Reload the page to try again.</p>
				{/if}
			</div>
		</section>

		{#if packs.length}
			<section class="py-20 sm:py-24" aria-labelledby="packs-title">
				<div class="mx-auto max-w-6xl px-4 sm:px-6">
					<h2 id="packs-title" class="headline text-3xl text-fg sm:text-4xl">Credit packs</h2>
					<p class="mt-3 max-w-2xl text-base leading-relaxed text-muted">
						Need more in a busy month? A pack adds credits on top of your monthly ones.
					</p>
					<ul class="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
						{#each packs as pack (pack.id)}
							<li class="flex flex-col rounded-2xl border border-line bg-surface p-5">
								<p class="headline text-4xl text-fg tabular-nums">{formatNumber(pack.credits)}</p>
								<p class="mt-1 text-sm text-muted">credits</p>
								<div class="mt-6 flex items-center justify-between gap-3 border-t border-line pt-4">
									<p class="text-lg font-semibold text-fg tabular-nums">{formatPrice(pack.priceUsd)}</p>
									<a href={billingHref} class="btn btn-quiet btn-sm">{user ? 'Go to billing' : 'Sign in'}</a>
								</div>
							</li>
						{/each}
					</ul>
				</div>
			</section>
		{/if}

		<section class="border-t border-line bg-surface py-20 sm:py-24" aria-labelledby="credits-title">
			<div class="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 lg:grid-cols-[0.8fr_1.2fr]">
				<div>
					<h2 id="credits-title" class="headline text-3xl text-fg sm:text-4xl">
						What a credit pays for
					</h2>
					<p class="mt-4 text-base leading-relaxed text-muted">
						Credits cover work done on the server. Everything you do by hand is free: laying out panels,
						lettering, aiming tails, filters and exporting all run in your browser.
					</p>
					<p class="mt-4 text-base leading-relaxed text-muted">
						If a drawing fails, the credits for it are returned to your balance.
					</p>
				</div>
				<ul class="grid gap-3">
					{#each uses as use, i (use.title)}
						<li class="flex gap-5 rounded-xl border border-line bg-ink p-5">
							<p class="w-10 shrink-0 pt-1 font-mono text-sm text-faint tabular-nums" aria-hidden="true">{String(i + 1).padStart(2, '0')}</p>
							<div>
								<h3 class="text-base font-semibold text-fg">{use.title}</h3>
								<p class="mt-1 text-sm leading-relaxed text-muted">{use.body}</p>
							</div>
						</li>
					{/each}
				</ul>
			</div>
		</section>
	</main>

	<SiteFooter {user} />
</div>
