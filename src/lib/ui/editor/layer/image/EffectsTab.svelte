<script lang="ts">
	/**
	 * Picture adjustments. The sliders run from -100 to 100 (vignette and grain from 0 to 100); the
	 * layer stores each value in the engine's own units, so 100 here is that adjustment's full range.
	 */
	import RotateCcw from 'lucide-svelte/icons/rotate-ccw';
	import { DEFAULT_FILTERS } from '../../../../engine/constants';
	import { FILTER_KEYS, FILTER_RANGES, hasActiveFilters } from '../../../../engine/image';
	import type { Layer } from '../../../../engine/layers';
	import type { FilterParams, ImageLayerData } from '../../../../engine/types';
	import Slider from '../../controls/Slider.svelte';
	import { getEditorSession } from '../../session.svelte';

	let { layer }: { layer: Layer<ImageLayerData> } = $props();

	const session = getEditorSession();

	const LABELS: Record<keyof FilterParams, string> = {
		exposure: 'Exposure',
		saturation: 'Saturation',
		contrast: 'Contrast',
		highlights: 'Highlights',
		shadows: 'Shadows',
		whites: 'Whites',
		blacks: 'Blacks',
		vignette: 'Vignette',
		grain: 'Grain'
	};

	const filters = $derived(session.read((): FilterParams => ({ ...DEFAULT_FILTERS, ...layer.data.filterParams })));
	const active = $derived(hasActiveFilters(filters));

	const full = (key: keyof FilterParams): number => FILTER_RANGES[key].max || 1;
	const toSlider = (key: keyof FilterParams, stored: number): number => Math.round((stored / full(key)) * 100);
	const lowest = (key: keyof FilterParams): number => Math.round((FILTER_RANGES[key].min / full(key)) * 100);

	function set(key: keyof FilterParams, slider: number): void {
		const next: FilterParams = { ...filters, [key]: (slider / 100) * full(key) };
		session.editor.updateLayerData(layer.id, { filterParams: next }, 'Adjust picture');
	}

	function reset(): void {
		session.editor.updateLayerData(layer.id, { filterParams: { ...DEFAULT_FILTERS } }, 'Reset adjustments');
	}
</script>

<div class="flex flex-col gap-3 px-4 py-3">
	<div class="flex items-center justify-between gap-2">
		<span class="section-title">Adjustments</span>
		<button type="button" class="btn btn-ghost btn-sm" disabled={!active} onclick={reset}>
			<RotateCcw size={14} aria-hidden="true" />
			Reset
		</button>
	</div>
	{#each FILTER_KEYS as key (key)}
		<Slider label={LABELS[key]} min={lowest(key)} max={100} step={1} value={toSlider(key, filters[key])} oninput={(v) => set(key, v)} />
	{/each}
	<p class="text-[11px] leading-snug text-faint">Adjustments are kept with the layer and can be changed or reset at any time.</p>
</div>
