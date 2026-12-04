<script lang="ts">
	/** An on/off switch with its label on the left. */
	let {
		label,
		hint = '',
		checked,
		disabled = false,
		onchange
	}: {
		label: string;
		/** Optional second line under the label. */
		hint?: string;
		checked: boolean;
		disabled?: boolean;
		onchange: (checked: boolean) => void;
	} = $props();
</script>

<label class="flex items-center justify-between gap-3 pointer-coarse:min-h-10 {disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}">
	<span class="min-w-0">
		<span class="block text-xs font-medium text-muted">{label}</span>
		{#if hint}<span class="mt-0.5 block text-[11px] leading-snug text-faint">{hint}</span>{/if}
	</span>
	<input
		type="checkbox"
		role="switch"
		class="peer sr-only"
		{checked}
		{disabled}
		onchange={(e) => onchange(e.currentTarget.checked)}
	/>
	<span
		aria-hidden="true"
		class="relative h-5 w-9 shrink-0 rounded-full border border-line-strong bg-surface-3 transition-colors peer-checked:border-brand peer-checked:bg-brand peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-hover after:absolute after:top-0.5 after:left-0.5 after:h-3.5 after:w-3.5 after:rounded-full after:bg-fg after:transition-transform peer-checked:after:translate-x-4"
	></span>
</label>
