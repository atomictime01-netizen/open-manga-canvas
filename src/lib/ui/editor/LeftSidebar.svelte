<script lang="ts">
	/** Left column: menubar, credit balance, pages (comics only) and the layer tree of the current page. */
	import Coins from 'lucide-svelte/icons/coins';
	import LayersList from './LayersList.svelte';
	import Menubar from './Menubar.svelte';
	import PagesGrid from './PagesGrid.svelte';
	import { getEditorSession } from './session.svelte';
	import { formatCredits } from './shell/util';

	const session = getEditorSession();
</script>

<div class="flex min-h-0 flex-1 flex-col">
	<Menubar />

	<div class="flex shrink-0 items-center justify-between gap-2 border-b border-line px-3 py-2">
		<p class="flex min-w-0 items-center gap-2 text-sm text-fg">
			<Coins size={15} class="shrink-0 text-muted" />
			<span class="truncate tabular-nums">
				{formatCredits(session.credits)}
				<span class="text-muted">{session.credits === 1 ? 'credit' : 'credits'}</span>
			</span>
		</p>
		<a
			href="/dashboard/billing"
			target="_blank"
			rel="noopener"
			class="shrink-0 rounded text-xs font-medium text-brand-text underline-offset-2 hover:underline pointer-coarse:-my-2 pointer-coarse:py-3 pointer-coarse:pl-3"
			title="Opens billing in a new tab"
		>
			Get more
		</a>
	</div>

	<div class="min-h-0 flex-1 overflow-y-auto">
		{#if session.isComic}
			<PagesGrid />
		{/if}
		<LayersList />
	</div>
</div>
