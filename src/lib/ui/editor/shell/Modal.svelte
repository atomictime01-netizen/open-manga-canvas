<script lang="ts" module>
	/** Open modals, bottom to top. Only the top one reacts to Escape and Tab. */
	const stack: object[] = [];
</script>

<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import X from 'lucide-svelte/icons/x';

	interface Props {
		title: string;
		onclose: () => void;
		children: Snippet;
		footer?: Snippet;
		/** Tailwind max-width class of the panel. */
		width?: string;
		/** False while something is running that must not be interrupted by Escape or a backdrop click. */
		dismissable?: boolean;
	}

	let { title, onclose, children, footer, width = 'max-w-md', dismissable = true }: Props = $props();

	const uid = $props.id();
	const token = {};
	let panel = $state<HTMLDivElement | null>(null);

	const FOCUSABLE =
		'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

	function focusables(): HTMLElement[] {
		if (!panel) return [];
		return [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
	}

	onMount(() => {
		const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		stack.push(token);
		const first = panel?.querySelector<HTMLElement>('[data-autofocus]') ?? focusables().find((el) => !el.hasAttribute('data-close')) ?? panel;
		first?.focus();
		return () => {
			const i = stack.indexOf(token);
			if (i >= 0) stack.splice(i, 1);
			if (previous && document.contains(previous)) previous.focus();
		};
	});

	function onKey(e: KeyboardEvent): void {
		if (stack[stack.length - 1] !== token || !panel) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			if (dismissable) onclose();
			return;
		}
		if (e.key !== 'Tab') return;
		const items = focusables();
		if (!items.length) {
			e.preventDefault();
			panel.focus();
			return;
		}
		const first = items[0];
		const last = items[items.length - 1];
		const active = document.activeElement;
		if (!panel.contains(active)) {
			e.preventDefault();
			first.focus();
		} else if (e.shiftKey && (active === first || active === panel)) {
			e.preventDefault();
			last.focus();
		} else if (!e.shiftKey && active === last) {
			e.preventDefault();
			first.focus();
		}
	}

	function onBackdrop(e: MouseEvent): void {
		if (dismissable && e.target === e.currentTarget) onclose();
	}
</script>

<svelte:window onkeydown={onKey} />

<div class="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 p-4" role="presentation" onmousedown={onBackdrop}>
	<div
		bind:this={panel}
		role="dialog"
		aria-modal="true"
		aria-labelledby="{uid}-title"
		tabindex="-1"
		class="card flex max-h-full w-full {width} flex-col shadow-pop outline-none"
	>
		<header class="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
			<h2 id="{uid}-title" class="text-base font-semibold text-fg">{title}</h2>
			<button type="button" class="btn-icon -mr-2" aria-label="Close" title="Close" data-close disabled={!dismissable} onclick={onclose}>
				<X size={18} />
			</button>
		</header>
		<div class="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-sm text-fg">
			{@render children()}
		</div>
		{#if footer}
			<footer class="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
				{@render footer()}
			</footer>
		{/if}
	</div>
</div>
