<script lang="ts">
	/** A labelled slider with a number box beside the label. Controlled: `value` in, `oninput` out. */
	import NumberInput from './NumberInput.svelte';
	import { clampNumber } from './types';

	let {
		label,
		value,
		min,
		max,
		step = 1,
		unit = '',
		disabled = false,
		oninput
	}: {
		label: string;
		value: number;
		min: number;
		max: number;
		step?: number;
		/** Short suffix shown after the number, for example "px" or "°". */
		unit?: string;
		disabled?: boolean;
		oninput: (value: number) => void;
	} = $props();

	const uid = $props.id();
	const safe = $derived(clampNumber(Number.isFinite(value) ? value : min, min, max));
</script>

<div class="flex flex-col gap-1" class:opacity-50={disabled}>
	<div class="flex items-center justify-between gap-2">
		<label for="{uid}-range" class="truncate text-xs font-medium text-muted">{label}</label>
		<div class="flex shrink-0 items-center gap-1">
			<NumberInput label="{label} value" class="w-14" {value} {min} {max} {step} {disabled} {oninput} />
			{#if unit}<span class="w-4 text-xs text-faint">{unit}</span>{/if}
		</div>
	</div>
	<input
		id="{uid}-range"
		type="range"
		class="h-4 w-full cursor-pointer disabled:cursor-not-allowed"
		{min}
		{max}
		{step}
		{disabled}
		value={safe}
		oninput={(e) => oninput(Number(e.currentTarget.value))}
	/>
</div>
