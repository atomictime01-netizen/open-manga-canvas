<script lang="ts">
	/**
	 * The option bar for the active tool, floating at the top centre of the canvas area.
	 * Nothing is shown for the Move tool or while a page layout is being previewed.
	 */
	import MessageCircle from 'lucide-svelte/icons/message-circle';
	import RectangleHorizontal from 'lucide-svelte/icons/rectangle-horizontal';
	import RectangleVertical from 'lucide-svelte/icons/rectangle-vertical';
	import Square from 'lucide-svelte/icons/square';
	import Type from 'lucide-svelte/icons/type';
	import X from 'lucide-svelte/icons/x';
	import { PANEL_TOOL_SIZES } from '../../engine/constants';
	import type { TextBackground } from '../../engine/types';
	import NumberInput from './controls/NumberInput.svelte';
	import Segmented from './controls/Segmented.svelte';
	import { parseHex, type IconComponent, type Option } from './controls/types';
	import { getEditorSession } from './session.svelte';

	const session = getEditorSession();
	const editor = session.editor;
	const uid = $props.id();

	const tool = $derived(session.tool);
	const settings = $derived(session.read(() => ({ ...editor.state.settings })));
	const selectedType = $derived(session.selected?.type ?? null);
	const brushColor = $derived(parseHex(settings.brushColor) ?? '#111111');

	const PANEL_SHAPES: { label: string; icon: IconComponent }[] = [
		{ label: 'Square', icon: Square },
		{ label: 'Wide', icon: RectangleHorizontal },
		{ label: 'Tall', icon: RectangleVertical }
	];
	const panelOptions: Option<number>[] = PANEL_TOOL_SIZES.map((size, i) => ({
		value: i,
		label: PANEL_SHAPES[i]?.label ?? `${size.width} × ${size.height}`,
		icon: PANEL_SHAPES[i]?.icon,
		title: `${PANEL_SHAPES[i]?.label ?? 'Panel'}, ${size.width} × ${size.height}`
	}));
	const panelIndex = $derived(
		PANEL_TOOL_SIZES.findIndex((s) => s.width === settings.panelToolSize.width && s.height === settings.panelToolSize.height)
	);

	const TEXT_BACKGROUNDS: Option<TextBackground>[] = [
		{ value: 'NONE', label: 'Text', icon: Type, title: 'Lettering only' },
		{ value: 'RECTANGLE', label: 'Box', icon: Square, title: 'Caption box' },
		{ value: 'SPEECH_BUBBLE', label: 'Bubble', icon: MessageCircle, title: 'Speech bubble' }
	];

	const brushHint = $derived.by(() => {
		if (tool === 'ERASER') return selectedType === 'IMAGE' ? 'Rubs out the painted mask.' : 'Rubs out sketch strokes.';
		if (tool === 'MULTIPEN') return 'Draws on a sketch layer.';
		return selectedType === 'IMAGE' ? 'Marks an area of the selected picture.' : 'Draws on a sketch layer.';
	});
</script>

{#if tool !== 'MOVE' && session.previewPresetId === null}
	<div class="pointer-events-none absolute inset-x-0 top-3 z-30 flex justify-center px-3 sm:px-16">
		<div
			role="toolbar"
			aria-label="Tool options"
			class="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-1.5 rounded-2xl border border-line-strong bg-surface px-3 py-1.5 shadow-pop"
		>
			{#if tool === 'PANEL'}
				<div class="w-60">
					<Segmented
						label="Panel size"
						options={panelOptions}
						value={panelIndex}
						onchange={(i) => editor.updateSettings({ panelToolSize: { ...PANEL_TOOL_SIZES[i] } })}
					/>
				</div>
				<span class="text-xs text-muted">Click to place one, or drag to draw your own.</span>
			{:else if tool === 'TEXT'}
				<div class="w-60">
					<Segmented
						label="Background for new text"
						options={TEXT_BACKGROUNDS}
						value={settings.textToolBackground}
						onchange={(v) => editor.updateSettings({ textToolBackground: v })}
					/>
				</div>
				<span class="text-xs text-muted">Click where the text should go.</span>
			{:else if tool === 'BRUSH' || tool === 'ERASER' || tool === 'MULTIPEN'}
				<div class="flex items-center gap-2">
					<label for="{uid}-size" class="text-xs font-medium text-muted">Size</label>
					<input
						id="{uid}-size"
						type="range"
						class="h-4 w-32 cursor-pointer"
						min="1"
						max="100"
						step="1"
						value={session.brushSize}
						oninput={(e) => editor.setBrushSize(Number(e.currentTarget.value))}
					/>
					<NumberInput label="Brush size" class="w-12" min={1} max={100} step={1} value={session.brushSize} oninput={(v) => editor.setBrushSize(v)} />
				</div>
				{#if tool !== 'ERASER'}
					<label class="flex items-center gap-2 text-xs font-medium text-muted">
						Colour
						<span
							class="relative block h-6 w-6 overflow-hidden rounded-md border border-line-strong focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-hover"
							style:background-color={brushColor}
						>
							<input
								type="color"
								class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
								title="Brush colour"
								value={brushColor}
								oninput={(e) => editor.updateSettings({ brushColor: e.currentTarget.value })}
							/>
						</span>
					</label>
				{/if}
				<span class="text-xs text-muted">{brushHint}</span>
			{:else if tool === 'SELECT'}
				<span class="text-xs text-muted">Drag a box over a picture to mark an area for inpainting or erasing.</span>
				{#if session.marquee}
					<button type="button" class="btn btn-ghost btn-sm" onclick={() => editor.clearMarquee()}>
						<X size={14} aria-hidden="true" />
						Clear selection
					</button>
				{/if}
			{:else if tool === 'POSE'}
				<span class="text-xs text-muted">Click the canvas to add a figure, then drag its joints to pose it.</span>
			{/if}
		</div>
	</div>
{/if}
