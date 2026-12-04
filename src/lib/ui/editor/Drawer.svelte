<script lang="ts">
	/**
	 * A bottom drawer for narrow screens. Its content stays mounted while it is closed, so a panel
	 * keeps its state between openings. No transform is left on the drawer once it is open, so
	 * dialogs opened from inside it still cover the whole screen.
	 */
	import type { Snippet } from 'svelte';
	import X from 'lucide-svelte/icons/x';

	interface Props {
		open: boolean;
		title: string;
		onclose: () => void;
		children: Snippet;
	}

	let { open, title, onclose, children }: Props = $props();

	const uid = $props.id();
	let sheet = $state<HTMLDivElement | null>(null);

	function onKey(e: KeyboardEvent): void {
		if (!open || e.key !== 'Escape' || !sheet) return;
		const target = e.target as Node | null;
		// Leave Escape alone when it belongs to something opened from inside the drawer.
		if (!target || !sheet.contains(target)) return;
		const el = target as HTMLElement;
		if (el.closest?.('[role="menu"], [aria-modal="true"]')) return;
		e.preventDefault();
		onclose();
	}

	$effect(() => {
		if (open) sheet?.focus({ preventScroll: true });
	});
</script>

<svelte:window onkeydown={onKey} />

{#if open}
	<div class="fixed inset-0 z-[58] bg-black/50" role="presentation" onmousedown={onclose}></div>
{/if}

<div
	bind:this={sheet}
	class="drawer fixed inset-x-0 bottom-0 z-[60] flex h-[80dvh] flex-col rounded-t-2xl border border-b-0 border-line bg-surface shadow-pop outline-none"
	class:hidden={!open}
	class:is-open={open}
	role="dialog"
	aria-modal="false"
	aria-labelledby="{uid}-title"
	tabindex="-1"
	inert={!open}
>
	<header class="flex shrink-0 items-center justify-between gap-3 border-b border-line py-1.5 pr-2 pl-4">
		<h2 id="{uid}-title" class="section-title">{title}</h2>
		<button type="button" class="btn-icon" aria-label="Close panel" title="Close" onclick={onclose}>
			<X size={18} />
		</button>
	</header>
	<div class="flex min-h-0 flex-1 flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]">
		{@render children()}
	</div>
</div>

<style>
	.drawer.is-open {
		animation: drawer-in 180ms ease-out;
	}
	@keyframes drawer-in {
		from {
			transform: translateY(24px);
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.drawer.is-open {
			animation: none;
		}
	}
</style>
