<script lang="ts">
	/** A labelled number box on one row. */
	import NumberInput from './NumberInput.svelte';

	let {
		label,
		value,
		min = -Infinity,
		max = Infinity,
		step = 1,
		unit = '',
		disabled = false,
		oninput
	}: {
		label: string;
		value: number;
		min?: number;
		max?: number;
		step?: number;
		unit?: string;
		disabled?: boolean;
		oninput: (value: number) => void;
	} = $props();

	const uid = $props.id();
</script>

<div class="flex items-center justify-between gap-2" class:opacity-50={disabled}>
	<label for="{uid}-num" class="truncate text-xs font-medium text-muted">{label}</label>
	<div class="flex shrink-0 items-center gap-1">
		<NumberInput id="{uid}-num" class="w-16" {value} {min} {max} {step} {disabled} {oninput} />
		{#if unit}<span class="w-4 text-xs text-faint">{unit}</span>{/if}
	</div>
</div>
