<script lang="ts">
	import type { SessionUser } from '../../api/contract';
	import Logo from './Logo.svelte';

	interface Props {
		user: SessionUser | null;
	}

	let { user }: Props = $props();

	const year = new Date().getFullYear();
</script>

<footer class="border-t border-line bg-ink">
	<div class="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr]">
		<div>
			<a href="/" class="inline-block rounded-md" aria-label="OpenMangaCanvas home">
				<Logo size="h-7" />
			</a>
			<p class="mt-4 max-w-xs text-sm leading-relaxed text-muted">
				A comic and manga page editor. Lay out panels, write the story, letter the bubbles, export the page.
			</p>
		</div>

		<nav aria-label="Product">
			<h2 class="eyebrow">Product</h2>
			<ul class="mt-4 grid gap-2.5 text-sm">
				<li><a class="inline-block text-muted hover:text-fg pointer-coarse:py-1.5" href="/#features">Features</a></li>
				<li><a class="inline-block text-muted hover:text-fg pointer-coarse:py-1.5" href="/#how-it-works">How it works</a></li>
				<li><a class="inline-block text-muted hover:text-fg pointer-coarse:py-1.5" href="/#styles">Layouts and bubbles</a></li>
				<li><a class="inline-block text-muted hover:text-fg pointer-coarse:py-1.5" href="/pricing">Pricing</a></li>
				<li><a class="inline-block text-muted hover:text-fg pointer-coarse:py-1.5" href="/#faq">FAQ</a></li>
			</ul>
		</nav>

		<nav aria-label="Account">
			<h2 class="eyebrow">Account</h2>
			<ul class="mt-4 grid gap-2.5 text-sm">
				{#if user}
					<li><a class="inline-block text-muted hover:text-fg pointer-coarse:py-1.5" href="/dashboard">Dashboard</a></li>
					<li><a class="inline-block text-muted hover:text-fg pointer-coarse:py-1.5" href="/dashboard/gallery">Gallery</a></li>
					<li><a class="inline-block text-muted hover:text-fg pointer-coarse:py-1.5" href="/dashboard/billing">Billing</a></li>
				{:else}
					<li><a class="inline-block text-muted hover:text-fg pointer-coarse:py-1.5" href="/auth">Sign in</a></li>
					<li><a class="inline-block text-muted hover:text-fg pointer-coarse:py-1.5" href="/auth">Create an account</a></li>
				{/if}
			</ul>
		</nav>
	</div>
	<div class="border-t border-line">
		<p class="mx-auto max-w-6xl px-4 py-5 text-xs text-faint sm:px-6">© {year} OpenMangaCanvas contributors. Open source under the MIT licence.</p>
	</div>
</footer>
