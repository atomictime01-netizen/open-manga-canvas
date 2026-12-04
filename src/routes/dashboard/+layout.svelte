<script lang="ts">
	import DashboardNav from '#lib/ui/site/DashboardNav.svelte';
	import { creditBalance } from '#lib/ui/site/format.ts';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	const credits = $derived(creditBalance(data.credits));
</script>

<div class="min-h-dvh bg-ink">
	<a
		href="#dashboard-main"
		class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-black"
	>
		Skip to content
	</a>
	<DashboardNav user={data.user} {credits} />
	<main id="dashboard-main" class="lg:pl-60">
		<div class="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-10 lg:px-10">
			{@render children()}
		</div>
	</main>
</div>
