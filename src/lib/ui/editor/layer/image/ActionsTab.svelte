<script lang="ts">
	/** The list of things that can be done to a picture. Each row opens its own small panel. */
	import Bone from 'lucide-svelte/icons/bone';
	import ChevronRight from 'lucide-svelte/icons/chevron-right';
	import Eraser from 'lucide-svelte/icons/eraser';
	import Expand from 'lucide-svelte/icons/expand';
	import ImageMinus from 'lucide-svelte/icons/image-minus';
	import Images from 'lucide-svelte/icons/images';
	import Paintbrush from 'lucide-svelte/icons/paintbrush';
	import PencilLine from 'lucide-svelte/icons/pencil-line';
	import Replace from 'lucide-svelte/icons/replace';
	import ScanFace from 'lucide-svelte/icons/scan-face';
	import ZoomIn from 'lucide-svelte/icons/zoom-in';
	import type { Layer } from '../../../../engine/layers';
	import type { ImageLayerData } from '../../../../engine/types';
	import type { IconComponent } from '../../controls/types';
	import { getEditorSession } from '../../session.svelte';
	import { isLayerBusy } from '../tasks.svelte';
	import BackgroundAction from './BackgroundAction.svelte';
	import EditAction from './EditAction.svelte';
	import FaceAction from './FaceAction.svelte';
	import ImageToImageAction from './ImageToImageAction.svelte';
	import InpaintAction from './InpaintAction.svelte';
	import OutpaintAction from './OutpaintAction.svelte';
	import SimpleAction from './SimpleAction.svelte';
	import VariationsAction from './VariationsAction.svelte';

	let { layer }: { layer: Layer<ImageLayerData> } = $props();

	type ActionId = 'variations' | 'img2img' | 'face' | 'background' | 'upscale' | 'inpaint' | 'outpaint' | 'edit' | 'erase' | 'pose';
	interface ActionRow {
		id: ActionId;
		label: string;
		hint: string;
		icon: IconComponent;
	}

	const session = getEditorSession();
	const editor = session.editor;

	const ROWS: ActionRow[] = [
		{ id: 'variations', label: 'Make variations', hint: 'More takes with the same settings', icon: Images },
		{ id: 'img2img', label: 'Image to image', hint: 'Redraw it from the current prompt', icon: Replace },
		{ id: 'edit', label: 'Edit with an instruction', hint: 'Describe a change in plain words', icon: PencilLine },
		{ id: 'inpaint', label: 'Inpaint', hint: 'Repaint a marked area', icon: Paintbrush },
		{ id: 'erase', label: 'Erase', hint: 'Remove something and fill the gap', icon: Eraser },
		{ id: 'face', label: 'Enhance face', hint: 'Redraw one face with more detail', icon: ScanFace },
		{ id: 'background', label: 'Change background', hint: 'Remove it or paint a new one', icon: ImageMinus },
		{ id: 'outpaint', label: 'Outpaint to panel', hint: 'Extend the picture to fill its panel', icon: Expand },
		{ id: 'upscale', label: 'Upscale', hint: 'A larger, sharper copy', icon: ZoomIn },
		{ id: 'pose', label: 'Estimate pose', hint: 'Get a skeleton you can re-pose', icon: Bone }
	];

	let open = $state<ActionId | null>(null);

	const inPanel = $derived(session.read(() => layer.clipped && layer.container?.type === 'PANEL'));
	const hasPicture = $derived(session.read(() => !!layer.imageId));
	const busy = $derived(isLayerBusy(session, layer));
	const rows = $derived(ROWS.filter((row) => row.id !== 'outpaint' || inPanel));

	const usesMask = (id: ActionId | null): boolean => id === 'inpaint' || id === 'erase';

	function start(id: ActionId): void {
		open = id;
		// Marking needs the brush, so hand it over straight away.
		if (usesMask(id)) editor.setTool('BRUSH');
	}

	function back(): void {
		if (usesMask(open) && (session.tool === 'BRUSH' || session.tool === 'ERASER' || session.tool === 'SELECT')) {
			editor.setTool('MOVE');
		}
		open = null;
	}
</script>

{#if open === null}
	{#if !hasPicture}
		<p class="px-4 py-3 text-xs leading-relaxed text-muted">
			{busy ? 'The first picture for this layer is still being made.' : 'This layer has no picture yet.'}
		</p>
	{/if}
	<ul class="m-0 flex list-none flex-col p-2">
		{#each rows as row (row.id)}
			<li>
				<button
					type="button"
					class="flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
					disabled={!hasPicture}
					onclick={() => start(row.id)}
				>
					<span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted">
						<row.icon size={16} aria-hidden="true" />
					</span>
					<span class="min-w-0 flex-1">
						<span class="block truncate text-sm font-medium text-fg">{row.label}</span>
						<span class="block truncate text-[11px] text-faint">{row.hint}</span>
					</span>
					<ChevronRight size={14} class="shrink-0 text-faint" aria-hidden="true" />
				</button>
			</li>
		{/each}
	</ul>
{:else if open === 'variations'}
	<VariationsAction {layer} onback={back} />
{:else if open === 'img2img'}
	<ImageToImageAction {layer} onback={back} />
{:else if open === 'face'}
	<FaceAction {layer} onback={back} />
{:else if open === 'background'}
	<BackgroundAction {layer} onback={back} />
{:else if open === 'inpaint'}
	<InpaintAction {layer} onback={back} />
{:else if open === 'outpaint'}
	<OutpaintAction {layer} onback={back} />
{:else if open === 'edit'}
	<EditAction {layer} onback={back} />
{:else if open === 'upscale'}
	<SimpleAction {layer} kind="upscale" onback={back} />
{:else if open === 'erase'}
	<SimpleAction {layer} kind="erase" onback={back} />
{:else}
	<SimpleAction {layer} kind="pose" onback={back} />
{/if}
