<script lang="ts">
	interface Props {
		checked: boolean;
		label: string;
		/** Smaller text under the label. */
		hint?: string;
		disabled?: boolean;
		onchange: (checked: boolean) => void;
	}

	let { checked, label, hint, disabled = false, onchange }: Props = $props();
</script>

<button
	type="button"
	role="switch"
	aria-checked={checked}
	{disabled}
	class="flex w-full cursor-pointer items-start justify-between gap-3 rounded-lg px-1 py-1.5 text-left pointer-coarse:py-2.5 disabled:cursor-not-allowed disabled:opacity-50"
	onclick={() => onchange(!checked)}
>
	<span class="min-w-0">
		<span class="block text-sm text-fg">{label}</span>
		{#if hint}<span class="mt-0.5 block text-xs text-faint">{hint}</span>{/if}
	</span>
	<span
		class="relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition-colors {checked ? 'border-brand bg-brand' : 'border-line-strong bg-surface-3'}"
		aria-hidden="true"
	>
		<span class="absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white transition-[left] {checked ? 'left-[18px]' : 'left-0.5'}"></span>
	</span>
</button>
