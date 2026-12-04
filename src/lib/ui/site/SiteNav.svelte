<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import Menu from 'lucide-svelte/icons/menu';
	import X from 'lucide-svelte/icons/x';
	import type { SessionUser } from '../../api/contract';
	import Logo from './Logo.svelte';

	interface Props {
		user: SessionUser | null;
	}

	let { user }: Props = $props();

	const links = [
		{ href: '/#features', label: 'Features' },
		{ href: '/#how-it-works', label: 'How it works' },
		{ href: '/pricing', label: 'Pricing' },
		{ href: '/#faq', label: 'FAQ' }
	];

	let menuOpen = $state(false);
	const path = $derived(page.url.pathname);

	afterNavigate(() => {
		menuOpen = false;
	});

	function onkeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') menuOpen = false;
	}
</script>

<svelte:window {onkeydown} />

<header class="sticky top-0 z-40 border-b border-line/70 bg-ink/85 backdrop-blur-md">
	<div class="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4 sm:px-6">
		<a href="/" class="rounded-md" aria-label="OpenMangaCanvas home">
			<Logo size="h-7 sm:h-8" />
		</a>

		<nav aria-label="Main" class="hidden flex-1 items-center gap-1 md:flex">
			{#each links as link (link.href)}
				<a
					href={link.href}
					aria-current={path === link.href ? 'page' : undefined}
					class="rounded-md px-3 py-2 text-sm font-medium text-muted transition-colors hover:text-fg aria-[current=page]:text-fg"
				>
					{link.label}
				</a>
			{/each}
		</nav>

		<div class="ml-auto hidden items-center gap-2 md:flex">
			{#if user}
				<a href="/dashboard" class="btn btn-primary">Open dashboard</a>
			{:else}
				<a href="/auth" class="btn btn-ghost border-transparent">Sign in</a>
				<a href="/auth" class="btn btn-primary">Start creating</a>
			{/if}
		</div>

		<button
			type="button"
			class="btn-icon ml-auto md:hidden"
			aria-label={menuOpen ? 'Close menu' : 'Open menu'}
			aria-expanded={menuOpen}
			aria-controls="site-menu"
			onclick={() => (menuOpen = !menuOpen)}
		>
			{#if menuOpen}
				<X size={20} aria-hidden="true" />
			{:else}
				<Menu size={20} aria-hidden="true" />
			{/if}
		</button>
	</div>

	<div id="site-menu" class="border-t border-line bg-ink md:hidden" hidden={!menuOpen}>
		<nav aria-label="Main, mobile" class="mx-auto flex max-w-6xl flex-col px-4 py-3 sm:px-6">
			{#each links as link (link.href)}
				<a
					href={link.href}
					aria-current={path === link.href ? 'page' : undefined}
					class="rounded-lg px-3 py-3 text-base font-medium text-muted hover:bg-surface-2 hover:text-fg aria-[current=page]:text-fg"
					onclick={() => (menuOpen = false)}
				>
					{link.label}
				</a>
			{/each}
			<div class="mt-3 grid gap-2 border-t border-line pt-4 pb-2">
				{#if user}
					<a href="/dashboard" class="btn btn-primary">Open dashboard</a>
				{:else}
					<a href="/auth" class="btn btn-primary">Start creating</a>
					<a href="/auth" class="btn btn-ghost">Sign in</a>
				{/if}
			</div>
		</nav>
	</div>
</header>
