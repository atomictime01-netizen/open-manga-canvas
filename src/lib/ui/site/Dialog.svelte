<script lang="ts">
	/**
	 * Modal dialog on the native <dialog> element: the browser traps focus inside it, closes it
	 * on Escape and returns focus to the control that opened it.
	 *
	 * The close button comes last in the markup on purpose: opening the dialog then puts focus on
	 * the first control of the body (a form field, or Cancel in a confirmation).
	 */
	import type { Snippet } from 'svelte';
	import X from 'lucide-svelte/icons/x';

	interface Props {
		open: boolean;
		title: string;
		/** One line under the title. */
		description?: string;
		size?: 'sm' | 'md' | 'lg' | 'xl';
		/** Called after the dialog has closed, however it was closed. */
		onclose?: () => void;
		children: Snippet;
		/** Buttons, right-aligned under the body. */
		footer?: Snippet;
	}

	let {
		open = $bindable(false),
		title,
		description,
		size = 'md',
		onclose,
		children,
		footer
	}: Props = $props();

	const uid = $props.id();
	let element = $state<HTMLDialogElement>();

	const widths = { sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-5xl' } as const;
	const width = $derived(widths[size]);

	$effect(() => {
		const dialog = element;
		if (!dialog) return;
		if (open && !dialog.open) dialog.showModal();
		else if (!open && dialog.open) dialog.close();
	});

	$effect(() => {
		const dialog = element;
		if (!dialog) return;
		// A press that starts and ends on the backdrop closes the dialog.
		let pressedOnBackdrop = false;
		const down = (event: PointerEvent) => {
			pressedOnBackdrop = event.target === dialog;
		};
		const click = (event: MouseEvent) => {
			if (pressedOnBackdrop && event.target === dialog) dialog.close();
			pressedOnBackdrop = false;
		};
		dialog.addEventListener('pointerdown', down);
		dialog.addEventListener('click', click);
		return () => {
			dialog.removeEventListener('pointerdown', down);
			dialog.removeEventListener('click', click);
		};
	});

	function closed() {
		open = false;
		onclose?.();
	}
</script>

<dialog
	bind:this={element}
	onclose={closed}
	aria-modal="true"
	aria-labelledby="{uid}-title"
	aria-describedby={description ? `${uid}-desc` : undefined}
	class="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-line bg-surface p-0 text-fg shadow-pop backdrop:bg-black/75 {width}"
>
	{#if open}
		<div class="relative flex max-h-[calc(100dvh-2rem)] flex-col">
			<header class="border-b border-line py-4 pr-14 pl-5">
				<h2 id="{uid}-title" class="text-base font-semibold text-fg">{title}</h2>
				{#if description}
					<p id="{uid}-desc" class="mt-1 text-sm text-muted">{description}</p>
				{/if}
			</header>
			<div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
				{@render children()}
			</div>
			{#if footer}
				<footer class="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-4">
					{@render footer()}
				</footer>
			{/if}
			<button
				type="button"
				class="btn-icon absolute top-2.5 right-3"
				aria-label="Close"
				onclick={() => element?.close()}
			>
				<X size={18} aria-hidden="true" />
			</button>
		</div>
	{/if}
</dialog>
