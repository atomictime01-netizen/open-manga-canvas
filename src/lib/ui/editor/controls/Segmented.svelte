<script lang="ts" generics="T extends string | number | boolean">
	/** A row of mutually exclusive choices. */
	import type { Option } from './types';

	let {
		label,
		options,
		value,
		iconOnly = false,
		disabled = false,
		showLabel = false,
		onchange
	}: {
		/** Names the group for assistive technology. */
		label: string;
		options: Option<T>[];
		value: T;
		/** Show only the icons; the option labels become tooltips. */
		iconOnly?: boolean;
		disabled?: boolean;
		/** Print the group label above the row. */
		showLabel?: boolean;
		onchange: (value: T) => void;
	} = $props();

	const noneActive = $derived(!options.some((o) => o.value === value));

	function onkeydown(e: KeyboardEvent): void {
		if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
		const i = Math.max(0, options.findIndex((o) => o.value === value));
		e.preventDefault();
		const next = options[(i + (e.key === 'ArrowRight' ? 1 : -1) + options.length) % options.length];
		onchange(next.value);
		const row = e.currentTarget as HTMLElement;
		queueMicrotask(() => row.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
	}
</script>

<div class="flex flex-col gap-1">
	{#if showLabel}<span class="text-xs font-medium text-muted">{label}</span>{/if}
	<!-- svelte-ignore a11y_interactive_supports_focus -->
	<div
		role="radiogroup"
		aria-label={label}
		class="flex rounded-lg border border-line bg-surface-2 p-0.5"
		class:opacity-50={disabled}
		{onkeydown}
	>
		{#each options as opt, i (opt.value)}
			{@const active = opt.value === value}
			<button
				type="button"
				role="radio"
				aria-checked={active}
				aria-label={iconOnly ? opt.label : undefined}
				title={opt.title ?? (iconOnly ? opt.label : undefined)}
				tabindex={active || (noneActive && i === 0) ? 0 : -1}
				{disabled}
				onclick={() => onchange(opt.value)}
				class="flex h-7 min-w-0 flex-1 cursor-pointer pointer-coarse:h-9 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors disabled:cursor-not-allowed {active
					? 'bg-brand-soft text-brand-text'
					: 'text-muted hover:bg-surface-3 hover:text-fg'}"
			>
				{#if opt.icon}<opt.icon size={14} aria-hidden="true" />{/if}
				{#if !iconOnly}<span class="truncate">{opt.label}</span>{/if}
			</button>
		{/each}
	</div>
</div>
