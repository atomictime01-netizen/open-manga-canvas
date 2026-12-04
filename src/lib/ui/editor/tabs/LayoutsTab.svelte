<script lang="ts">
	/**
	 * The twelve page layouts (spec 4.5). The first click on a thumbnail previews the layout on the
	 * canvas; a second click, or Apply, puts it on the page.
	 */
	import { PAGE_HEIGHT, PAGE_WIDTH } from '../../../engine/constants';
	import { LAYOUT_PRESETS } from '../../../engine/panels';
	import { getEditorSession } from '../session.svelte';
	import { applyLayout, cancelLayoutPreview, layoutName } from '../shell/actions.svelte';

	const session = getEditorSession();

	const presets = LAYOUT_PRESETS.map((preset) => ({
		id: preset.id,
		name: preset.name,
		count: preset.panels.length,
		shapes: preset.panels.map((quad) => quad.map((v) => `${Math.round(v.x)},${Math.round(v.y)}`).join(' '))
	}));

	const previewId = $derived(session.previewPresetId);
	const hasContent = $derived(session.read(() => session.editor.pageHasContent()));

	function pick(id: number): void {
		if (previewId === id) applyLayout(session, id);
		else session.editor.previewPreset(id);
	}
</script>

<div class="flex flex-col gap-4 p-4">
	<div>
		<h2 class="text-sm font-semibold text-fg">Page layout</h2>
		<p class="mt-1 text-xs leading-relaxed text-muted">
			Click a layout to preview it on page {session.pageIndex + 1}, then click it again to apply.
			{#if hasContent}Applying replaces the panels that are on the page now.{/if}
		</p>
	</div>

	<ul class="grid grid-cols-3 gap-2.5">
		{#each presets as preset (preset.id)}
			{@const active = previewId === preset.id}
			<li>
				<button
					type="button"
					class="group block w-full cursor-pointer rounded-lg border-2 p-1 text-left transition-colors
						{active ? 'border-brand bg-brand-soft' : 'border-transparent hover:border-line-strong'}"
					aria-pressed={active}
					aria-label="{preset.name}, {preset.count} {preset.count === 1 ? 'panel' : 'panels'}{active ? '. Previewing: press again to apply' : ''}"
					title={active ? 'Click again to apply' : preset.name}
					onclick={() => pick(preset.id)}
				>
					<svg viewBox="0 0 {PAGE_WIDTH} {PAGE_HEIGHT}" class="block w-full rounded-sm" aria-hidden="true">
						<rect width={PAGE_WIDTH} height={PAGE_HEIGHT} fill="#ffffff" />
						{#each preset.shapes as points, i (i)}
							<polygon {points} fill="#e6eef0" stroke="#141b20" stroke-width="28" stroke-linejoin="miter" />
						{/each}
					</svg>
					<span class="mt-1 block truncate text-center text-[11px] {active ? 'text-brand-text' : 'text-muted group-hover:text-fg'}">
						{preset.name}
					</span>
				</button>
			</li>
		{/each}
	</ul>

	{#if previewId !== null}
		<div class="sticky bottom-0 -mx-4 -mb-4 flex items-center justify-between gap-3 border-t border-line bg-surface px-4 py-3">
			<p class="min-w-0 truncate text-xs text-muted" role="status">Previewing <span class="text-fg">{layoutName(previewId)}</span></p>
			<div class="flex shrink-0 gap-2">
				<button type="button" class="btn btn-ghost btn-sm" onclick={() => cancelLayoutPreview(session)}>Cancel</button>
				<button type="button" class="btn btn-primary btn-sm" onclick={() => applyLayout(session, previewId)}>Apply layout</button>
			</div>
		</div>
	{/if}
</div>
