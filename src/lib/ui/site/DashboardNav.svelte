<script lang="ts">
	import { afterNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import Coins from 'lucide-svelte/icons/coins';
	import CreditCard from 'lucide-svelte/icons/credit-card';
	import Images from 'lucide-svelte/icons/images';
	import KeyRound from 'lucide-svelte/icons/key-round';
	import LayoutGrid from 'lucide-svelte/icons/layout-grid';
	import LogOut from 'lucide-svelte/icons/log-out';
	import Menu from 'lucide-svelte/icons/menu';
	import Palette from 'lucide-svelte/icons/palette';
	import Users from 'lucide-svelte/icons/users';
	import X from 'lucide-svelte/icons/x';
	import { ROUTES, type SessionUser } from '../../api/contract';
	import { formatNumber, planLabel } from './format';
	import { errorMessage, send } from './http';
	import Logo from './Logo.svelte';

	interface Props {
		user: SessionUser;
		/** Current credit balance. */
		credits: number;
	}

	let { user, credits }: Props = $props();

	const items = [
		{ href: '/dashboard', label: 'Workspaces', icon: LayoutGrid },
		{ href: '/dashboard/gallery', label: 'Gallery', icon: Images },
		{ href: '/dashboard/characters', label: 'Characters', icon: Users },
		{ href: '/dashboard/presets', label: 'Style presets', icon: Palette },
		{ href: '/dashboard/api-keys', label: 'API keys', icon: KeyRound },
		{ href: '/dashboard/billing', label: 'Billing', icon: CreditCard }
	];

	const path = $derived(page.url.pathname.replace(/\/+$/, '') || '/');
	const isActive = (href: string): boolean =>
		href === '/dashboard' ? path === href : path === href || path.startsWith(`${href}/`);

	let drawer = $state<HTMLDialogElement>();
	let drawerOpen = $state(false);
	let signingOut = $state(false);
	let signOutError = $state('');

	function openDrawer() {
		drawerOpen = true;
		drawer?.showModal();
	}
	function closeDrawer() {
		drawer?.close();
	}

	afterNavigate(() => {
		if (drawer?.open) drawer.close();
	});

	async function signOut() {
		if (signingOut) return;
		signingOut = true;
		signOutError = '';
		try {
			await send(ROUTES.logout, { method: 'POST' });
			await goto('/', { invalidateAll: true });
		} catch (error) {
			signOutError = errorMessage(error, 'Could not sign out. Try again.');
		} finally {
			signingOut = false;
		}
	}
</script>

{#snippet navBody()}
	<nav aria-label="Dashboard" class="flex-1 overflow-y-auto px-3 py-4">
		<ul class="grid gap-1">
			{#each items as item (item.href)}
				{@const active = isActive(item.href)}
				<li>
					<a
						href={item.href}
						aria-current={active ? 'page' : undefined}
						class="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors {active
							? 'bg-surface-3 text-fg'
							: 'text-muted hover:bg-surface-2 hover:text-fg'}"
					>
						<item.icon size={18} aria-hidden="true" class={active ? 'text-brand-text' : ''} />
						{item.label}
					</a>
				</li>
			{/each}
		</ul>
	</nav>

	<div class="grid gap-3 border-t border-line p-4">
		<a
			href="/dashboard/billing"
			class="flex items-center gap-3 rounded-xl border border-line bg-surface-2 px-3 py-2.5 transition-colors hover:border-line-strong"
		>
			<Coins size={18} aria-hidden="true" class="shrink-0 text-brand-text" />
			<span class="min-w-0">
				<span class="block text-sm font-semibold text-fg tabular-nums">{formatNumber(credits)} credits</span>
				<span class="block text-xs text-muted">{planLabel(user.plan)} plan</span>
			</span>
		</a>

		<div class="flex items-center gap-2">
			<p class="min-w-0 flex-1 truncate text-xs text-muted" title={user.email}>{user.email}</p>
			<button type="button" class="btn btn-quiet btn-sm" onclick={signOut} disabled={signingOut}>
				<LogOut size={14} aria-hidden="true" />
				{signingOut ? 'Signing out…' : 'Sign out'}
			</button>
		</div>
		{#if signOutError}
			<p class="text-xs text-danger" role="alert">{signOutError}</p>
		{/if}
	</div>
{/snippet}

<!-- Desktop: fixed left rail -->
<aside class="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-line bg-surface lg:flex">
	<div class="flex h-16 shrink-0 items-center border-b border-line px-5">
		<a href="/dashboard" class="rounded-md" aria-label="OpenMangaCanvas dashboard">
			<Logo size="h-7" />
		</a>
	</div>
	{@render navBody()}
</aside>

<!-- Mobile: top bar and drawer -->
<header class="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-surface/95 px-3 backdrop-blur lg:hidden">
	<button
		type="button"
		class="btn-icon"
		aria-label="Open menu"
		aria-haspopup="dialog"
		aria-expanded={drawerOpen}
		onclick={openDrawer}
	>
		<Menu size={20} aria-hidden="true" />
	</button>
	<a href="/dashboard" class="rounded-md" aria-label="OpenMangaCanvas dashboard">
		<Logo size="h-6" />
	</a>
	<a href="/dashboard/billing" class="chip ml-auto tabular-nums" aria-label="{formatNumber(credits)} credits">
		<Coins size={13} aria-hidden="true" class="text-brand-text" />
		{formatNumber(credits)}
	</a>
</header>

<dialog
	bind:this={drawer}
	onclose={() => (drawerOpen = false)}
	aria-label="Menu"
	aria-modal="true"
	class="m-0 h-dvh max-h-none w-72 max-w-[85vw] border-r border-line bg-surface p-0 text-fg backdrop:bg-black/70 lg:hidden"
>
	{#if drawerOpen}
		<div class="flex h-full flex-col">
			<div class="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
				<Logo size="h-6" />
				<button type="button" class="btn-icon" aria-label="Close menu" onclick={closeDrawer}>
					<X size={20} aria-hidden="true" />
				</button>
			</div>
			{@render navBody()}
		</div>
	{/if}
</dialog>
