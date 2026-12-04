<script lang="ts">
	/**
	 * A bare number box. It shows `value`, lets the user type freely, and reports a clamped number
	 * on Enter, blur or the arrow keys. Escape drops what was typed.
	 */
	import { clampNumber, decimalsOf, roundTo } from './types';

	let {
		value,
		min = -Infinity,
		max = Infinity,
		step = 1,
		oninput,
		label,
		id,
		disabled = false,
		class: klass = ''
	}: {
		value: number;
		min?: number;
		max?: number;
		step?: number;
		oninput: (value: number) => void;
		/** Accessible name, when no <label for> points at this box. */
		label?: string;
		id?: string;
		disabled?: boolean;
		class?: string;
	} = $props();

	let draft = $state<string | null>(null);
	const decimals = $derived(decimalsOf(step));
	const shown = $derived(draft ?? String(roundTo(Number.isFinite(value) ? value : 0, decimals)));

	function apply(n: number): void {
		if (!Number.isFinite(n)) return;
		const next = roundTo(clampNumber(n, min, max), decimals);
		if (next !== value) oninput(next);
	}

	function commit(): void {
		if (draft === null) return;
		const text = draft.replace(',', '.').trim();
		draft = null;
		if (text !== '') apply(Number(text));
	}

	function onkeydown(e: KeyboardEvent): void {
		if (e.key === 'Enter') {
			commit();
			(e.currentTarget as HTMLInputElement).select();
		} else if (e.key === 'Escape') {
			draft = null;
			(e.currentTarget as HTMLInputElement).blur();
		} else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
			e.preventDefault();
			const base = draft !== null && draft.trim() !== '' && Number.isFinite(Number(draft)) ? Number(draft) : value;
			draft = null;
			apply(base + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1));
		}
	}
</script>

<input
	{id}
	type="text"
	inputmode="decimal"
	autocomplete="off"
	spellcheck="false"
	aria-label={label}
	{disabled}
	value={shown}
	oninput={(e) => (draft = e.currentTarget.value)}
	onfocus={(e) => e.currentTarget.select()}
	onblur={commit}
	{onkeydown}
	class="h-7 rounded-md border border-line bg-surface-2 px-1.5 text-right text-xs pointer-coarse:h-9 text-fg tabular-nums focus:border-brand-hover focus:outline-none disabled:opacity-50 {klass}"
/>
