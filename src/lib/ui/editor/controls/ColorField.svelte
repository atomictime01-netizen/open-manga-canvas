<script lang="ts">
	/** A colour swatch that opens the system picker, with a hex box beside it. */
	import { parseHex } from './types';

	let {
		label,
		value,
		disabled = false,
		oninput
	}: {
		label: string;
		value: string;
		disabled?: boolean;
		oninput: (value: string) => void;
	} = $props();

	const uid = $props.id();
	let draft = $state<string | null>(null);
	const hex = $derived(parseHex(value ?? '') ?? '#000000');
	const shown = $derived(draft ?? hex.toUpperCase());

	function commit(): void {
		if (draft === null) return;
		const next = parseHex(draft);
		draft = null;
		if (next && next !== hex) oninput(next);
	}
</script>

<div class="flex items-center justify-between gap-2" class:opacity-50={disabled}>
	<label for="{uid}-hex" class="truncate text-xs font-medium text-muted">{label}</label>
	<div class="flex shrink-0 items-center gap-1.5">
		<span
			class="relative block h-7 w-7 overflow-hidden pointer-coarse:h-9 pointer-coarse:w-9 rounded-md border border-line-strong focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-hover"
			style:background-color={hex}
		>
			<input
				type="color"
				class="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
				aria-label="{label}: open the colour picker"
				title="Pick a colour"
				{disabled}
				value={hex}
				oninput={(e) => oninput(e.currentTarget.value)}
			/>
		</span>
		<input
			id="{uid}-hex"
			type="text"
			autocomplete="off"
			spellcheck="false"
			maxlength="9"
			{disabled}
			value={shown}
			oninput={(e) => (draft = e.currentTarget.value)}
			onfocus={(e) => e.currentTarget.select()}
			onblur={commit}
			onkeydown={(e) => {
				if (e.key === 'Enter') commit();
				else if (e.key === 'Escape') {
					draft = null;
					e.currentTarget.blur();
				}
			}}
			class="h-7 w-[4.75rem] rounded-md pointer-coarse:h-9 pointer-coarse:w-24 border border-line bg-surface-2 px-1.5 font-mono text-xs text-fg uppercase focus:border-brand-hover focus:outline-none"
		/>
	</div>
</div>
