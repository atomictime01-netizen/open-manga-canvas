<script lang="ts">
	/** Every variation of the picture, and the settings the current one was made with. */
	import ClipboardCopy from 'lucide-svelte/icons/clipboard-copy';
	import Download from 'lucide-svelte/icons/download';
	import { ROUTES } from '../../../../api/contract';
	import { isLocalImageId } from '../../../../engine/image';
	import type { Layer } from '../../../../engine/layers';
	import type { GenerationOp, ImageLayerData } from '../../../../engine/types';
	import { getEditorSession } from '../../session.svelte';
	import ImageThumb from '../ImageThumb.svelte';

	let { layer }: { layer: Layer<ImageLayerData> } = $props();

	const session = getEditorSession();
	const editor = session.editor;

	const variations = $derived(session.read(() => [...layer.data.variations]));
	const current = $derived(session.read(() => layer.data.variationsIdx));
	const imageId = $derived(variations[current] ?? null);
	const params = $derived(session.read(() => (imageId && layer.data.variationParams[imageId]) || layer.data.params));
	const modelName = $derived(params ? (session.modelInfo(params.model)?.name ?? params.model) : '');
	const downloadUrl = $derived(
		imageId && !isLocalImageId(imageId) ? `${ROUTES.imageDownload}?id=${encodeURIComponent(imageId)}` : null
	);

	const OP_NAMES: Record<GenerationOp, string> = {
		txt2img: 'Text to image',
		img2img: 'Image to image',
		inpaint: 'Inpaint',
		erase: 'Erase',
		upscale: 'Upscale',
		edit: 'Instruction edit',
		background: 'Background change',
		face: 'Face enhance',
		outpaint: 'Outpaint',
		pose2img: 'From a pose',
		sketch2img: 'From a sketch',
		import: 'Imported'
	};

	function copyToPrompt(): void {
		const p = params;
		if (!p) return;
		const model = session.modelInfo(p.model);
		if (model) session.applyModelDefaults(model);
		const target = session.prompt;
		target.prompt = p.prompt ?? '';
		target.negativePrompt = model && !model.supportsNegativePrompt ? '' : (p.negativePrompt ?? '');
		if (Number.isFinite(p.steps) && p.steps > 0) target.steps = p.steps;
		if (Number.isFinite(p.guidance)) target.guidance = p.guidance;
		target.seed = Number.isFinite(p.seed) ? p.seed : -1;
		target.qualityTags = p.qualityTags !== false;
		target.loras = model && !model.supportsLoras ? [] : (p.loras ?? []).map((l) => ({ id: l.id, weight: l.weight }));
		const refs = [...(p.referenceImageIds ?? [])];
		target.referenceImageIds = model ? refs.slice(0, model.referenceLimit) : refs;
		if (p.width > 0 && p.height > 0) {
			target.width = p.width;
			target.height = p.height;
		}
		session.toast('success', 'Settings copied to the Prompt tab.');
	}
</script>

<div class="flex flex-col gap-4 px-4 py-3">
	<div class="flex flex-col gap-2">
		<div class="flex items-center justify-between gap-2">
			<span class="section-title">Variations</span>
			{#if variations.length > 0}
				<span class="text-[11px] text-faint tabular-nums">{current + 1} of {variations.length}</span>
			{/if}
		</div>
		{#if variations.length === 0}
			<p class="text-xs text-muted">This layer has no picture yet.</p>
		{:else}
			<div class="grid grid-cols-4 gap-1.5">
				{#each variations as id, i (`${i}:${id}`)}
					<button
						type="button"
						class="cursor-pointer rounded-lg border-2 p-0.5 transition-colors {i === current
							? 'border-brand-hover bg-brand-soft'
							: 'border-transparent hover:border-line-strong'}"
						aria-pressed={i === current}
						aria-label="Show variation {i + 1}"
						title="Variation {i + 1}"
						onclick={() => editor.setVariation(layer.id, i)}
					>
						<ImageThumb imageId={id} label="Variation {i + 1}" />
					</button>
				{/each}
			</div>
			{#if variations.length > 1}
				<p class="text-[11px] leading-snug text-faint">With the layer selected, the left and right arrow keys also switch variations.</p>
			{/if}
		{/if}
	</div>

	<div class="flex flex-col gap-2">
		<span class="section-title">Made with</span>
		{#if params}
			<dl class="m-0 flex flex-col gap-2 text-xs">
				<div class="flex justify-between gap-3">
					<dt class="text-muted">Method</dt>
					<dd class="m-0 text-right text-fg">{OP_NAMES[params.op] ?? params.op}</dd>
				</div>
				{#if modelName}
					<div class="flex justify-between gap-3">
						<dt class="text-muted">Model</dt>
						<dd class="m-0 min-w-0 truncate text-right text-fg" title={params.model}>{modelName}</dd>
					</div>
				{/if}
				<div class="flex flex-col gap-1">
					<dt class="text-muted">Prompt</dt>
					<dd class="m-0 max-h-40 overflow-y-auto rounded-lg border border-line bg-surface-2 p-2 leading-relaxed break-words whitespace-pre-wrap text-fg select-text">
						{params.prompt || 'None'}
					</dd>
				</div>
				{#if params.negativePrompt}
					<div class="flex flex-col gap-1">
						<dt class="text-muted">Negative prompt</dt>
						<dd class="m-0 max-h-28 overflow-y-auto rounded-lg border border-line bg-surface-2 p-2 leading-relaxed break-words whitespace-pre-wrap text-fg select-text">
							{params.negativePrompt}
						</dd>
					</div>
				{/if}
				<div class="grid grid-cols-2 gap-x-4 gap-y-2">
					<div class="flex justify-between gap-2">
						<dt class="text-muted">Size</dt>
						<dd class="m-0 text-fg tabular-nums">{params.width} × {params.height}</dd>
					</div>
					<div class="flex justify-between gap-2">
						<dt class="text-muted">Steps</dt>
						<dd class="m-0 text-fg tabular-nums">{params.steps}</dd>
					</div>
					<div class="flex justify-between gap-2">
						<dt class="text-muted">Guidance</dt>
						<dd class="m-0 text-fg tabular-nums">{params.guidance}</dd>
					</div>
					<div class="flex justify-between gap-2">
						<dt class="text-muted">Seed</dt>
						<dd class="m-0 text-fg tabular-nums select-text">{params.seed === -1 ? 'Random' : params.seed}</dd>
					</div>
					{#if params.strength !== undefined}
						<div class="flex justify-between gap-2">
							<dt class="text-muted">Strength</dt>
							<dd class="m-0 text-fg tabular-nums">{params.strength}</dd>
						</div>
					{/if}
				</div>
			</dl>
		{:else}
			<p class="text-xs leading-relaxed text-muted">No generation settings are stored for this picture. It was probably imported.</p>
		{/if}
	</div>

	<div class="flex flex-wrap gap-2">
		<button type="button" class="btn btn-quiet btn-sm" disabled={!params} onclick={copyToPrompt}>
			<ClipboardCopy size={14} aria-hidden="true" />
			Copy to prompt panel
		</button>
		{#if downloadUrl}
			<a class="btn btn-ghost btn-sm" href={downloadUrl} download>
				<Download size={14} aria-hidden="true" />
				Download
			</a>
		{/if}
	</div>
</div>
