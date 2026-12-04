<script lang="ts" module>
	import type { EditorSession } from '../session.svelte';

	/** The last "focus the text box" request each session has already answered. */
	const answeredFocusRequest = new WeakMap<EditorSession, number>();
</script>

<script lang="ts">
	/** Options for a text layer: the words, the lettering, the box or bubble behind them and its tail. */
	import Bold from 'lucide-svelte/icons/bold';
	import FlipHorizontal2 from 'lucide-svelte/icons/flip-horizontal-2';
	import Italic from 'lucide-svelte/icons/italic';
	import MessageCircle from 'lucide-svelte/icons/message-circle';
	import PinOff from 'lucide-svelte/icons/pin-off';
	import ScanFace from 'lucide-svelte/icons/scan-face';
	import Scaling from 'lucide-svelte/icons/scaling';
	import Square from 'lucide-svelte/icons/square';
	import TextAlignCenter from 'lucide-svelte/icons/text-align-center';
	import TextAlignEnd from 'lucide-svelte/icons/text-align-end';
	import TextAlignStart from 'lucide-svelte/icons/text-align-start';
	import Type from 'lucide-svelte/icons/type';
	import { BUBBLE_FONTS, TAIL_LENGTH_MAX, TEXT_MAX_CHARS } from '../../../engine/constants';
	import type { Layer } from '../../../engine/layers';
	import { getBubbleStyle } from '../../../engine/text';
	import type { TextAlign, TextBackground, TextLayerData } from '../../../engine/types';
	import ColorField from '../controls/ColorField.svelte';
	import IconToggle from '../controls/IconToggle.svelte';
	import Section from '../controls/Section.svelte';
	import Segmented from '../controls/Segmented.svelte';
	import Slider from '../controls/Slider.svelte';
	import Toggle from '../controls/Toggle.svelte';
	import { DEG_TO_RAD, RAD_TO_DEG, type Option } from '../controls/types';
	import { getEditorSession } from '../session.svelte';
	import FaceGrid from './FaceGrid.svelte';
	import BubbleStylePicker from './BubbleStylePicker.svelte';
	import { LayerTask, faceEntries, facesKnown, findFaces, imagesBehind, type FaceEntry } from './tasks.svelte';

	let { layer }: { layer: Layer<TextLayerData> } = $props();

	const session = getEditorSession();
	const editor = session.editor;
	const TAU = Math.PI * 2;

	/** A fresh copy of the layer's fields on every engine change. */
	const d = $derived(session.read(() => ({ ...layer.data })));
	const sizedByHand = $derived(session.read(() => !!layer.textRuntime?.userResized));
	const isBubble = $derived(d.backgroundType === 'SPEECH_BUBBLE');
	const procedural = $derived(isBubble && getBubbleStyle(d.bubbleStyle).procedural);
	const fonts = $derived(
		(BUBBLE_FONTS as readonly string[]).includes(d.fontName) ? [...BUBBLE_FONTS] : [d.fontName, ...BUBBLE_FONTS]
	);
	const angleDegrees = $derived(Math.round((((d.tailAngle % TAU) + TAU) % TAU) * RAD_TO_DEG));
	const phaseDegrees = $derived(Math.round((((d.wobblePhase % TAU) + TAU) % TAU) * RAD_TO_DEG));

	const BACKGROUNDS: Option<TextBackground>[] = [
		{ value: 'NONE', label: 'None', icon: Type, title: 'Lettering only' },
		{ value: 'RECTANGLE', label: 'Box', icon: Square, title: 'Caption box' },
		{ value: 'SPEECH_BUBBLE', label: 'Bubble', icon: MessageCircle, title: 'Speech bubble' }
	];
	const ALIGNMENTS: Option<TextAlign>[] = [
		{ value: 'left', label: 'Align left', icon: TextAlignStart },
		{ value: 'center', label: 'Align centre', icon: TextAlignCenter },
		{ value: 'right', label: 'Align right', icon: TextAlignEnd }
	];

	function set(patch: Partial<TextLayerData>, label: string): void {
		editor.updateLayerData(layer.id, patch as Record<string, unknown>, label);
	}

	/* ----- the text box ----- */

	let textarea = $state<HTMLTextAreaElement | null>(null);

	$effect(() => {
		const request = session.focusTextRequest;
		const box = textarea;
		if (!box) return;
		if ((answeredFocusRequest.get(session) ?? 0) === request) return;
		answeredFocusRequest.set(session, request);
		box.focus();
		box.select();
	});

	function fitToText(): void {
		if (layer.textRuntime) layer.textRuntime.userResized = false;
		set({ text: layer.data.text }, 'Fit bubble to text');
	}

	/* ----- aiming the tail at a face ----- */

	const images = $derived(session.read(() => imagesBehind(session, layer)));
	const faces = $derived(session.read(() => faceEntries(images)));
	const unscanned = $derived(session.read(() => images.filter((image) => image.imageId && !facesKnown(image))));
	const pinned = $derived(d.pinToFace && !!d.tailTargetLayerId);
	const pinnedFace = $derived(pinned ? { layerId: d.tailTargetLayerId ?? '', index: d.tailTargetFaceIdx ?? 0 } : null);
	const finder = new LayerTask(session);

	function pin(entry: FaceEntry): void {
		editor.pinTail(layer.id, entry.image.id, entry.index);
	}

	function scanFaces(): void {
		const todo = [...unscanned];
		void finder.run(async () => {
			let scanned = 0;
			for (const image of todo) if (await findFaces(session, image)) scanned++;
			if (scanned === 0) return;
			if (faceEntries(imagesBehind(session, layer)).length === 0) session.toast('info', 'No faces were found in this picture.');
		});
	}

	let openSpacing = $state(false);
	let openWobble = $state(false);
</script>

<Section title="Text">
	<div class="flex flex-col gap-1">
		<label for="text-layer-words" class="sr-only">Text on the page</label>
		<textarea
			id="text-layer-words"
			bind:this={textarea}
			class="field min-h-24 resize-y leading-snug"
			rows="4"
			maxlength={TEXT_MAX_CHARS}
			spellcheck="true"
			placeholder="Type the dialogue or caption"
			value={d.text}
			oninput={(e) => set({ text: e.currentTarget.value.slice(0, TEXT_MAX_CHARS) }, 'Edit text')}
		></textarea>
		<div class="flex items-center justify-between gap-2">
			<span class="text-[11px] text-faint tabular-nums" class:text-warn={d.text.length >= TEXT_MAX_CHARS}>
				{d.text.length} / {TEXT_MAX_CHARS}
			</span>
			<button
				type="button"
				class="btn btn-quiet btn-sm"
				title={sizedByHand ? 'Resize the box to match the text again' : 'The box already follows the text'}
				onclick={fitToText}
			>
				<Scaling size={14} aria-hidden="true" />
				Fit bubble to text
			</button>
		</div>
	</div>
</Section>

<Section title="Font">
	<div>
		<label for="text-layer-font" class="label">Typeface</label>
		<select
			id="text-layer-font"
			class="field"
			value={d.fontName}
			onchange={(e) => set({ fontName: e.currentTarget.value }, 'Change typeface')}
		>
			{#each fonts as font (font)}
				<option value={font} style:font-family="'{font}'">{font}</option>
			{/each}
		</select>
	</div>

	<Slider label="Size" min={8} max={300} step={1} value={d.fontSize} oninput={(v) => set({ fontSize: v }, 'Change text size')} />

	<div class="flex items-center justify-between gap-2">
		<div class="flex items-center gap-1">
			<IconToggle label="Bold" pressed={d.fontBold} onclick={() => set({ fontBold: !d.fontBold }, 'Toggle bold')}>
				<Bold size={16} aria-hidden="true" />
			</IconToggle>
			<IconToggle label="Italic" pressed={d.fontItalic} onclick={() => set({ fontItalic: !d.fontItalic }, 'Toggle italic')}>
				<Italic size={16} aria-hidden="true" />
			</IconToggle>
		</div>
		<div class="w-32">
			<Segmented
				label="Alignment"
				iconOnly
				options={ALIGNMENTS}
				value={d.textAlign}
				onchange={(v) => set({ textAlign: v }, 'Change alignment')}
			/>
		</div>
	</div>

	<ColorField label="Colour" value={d.fontColor} oninput={(v) => set({ fontColor: v }, 'Change text colour')} />

	<Toggle
		label="Vertical text"
		hint="Top to bottom, columns from right to left."
		checked={d.vertical}
		onchange={(v) => set({ vertical: v }, 'Toggle vertical text')}
	/>

	<Slider
		label="Letter spacing"
		min={0.5}
		max={3}
		step={0.05}
		value={d.characterSpacing}
		oninput={(v) => set({ characterSpacing: v }, 'Change letter spacing')}
	/>
	<Slider
		label="Line spacing"
		min={0.5}
		max={3}
		step={0.05}
		value={d.lineSpacing}
		oninput={(v) => set({ lineSpacing: v }, 'Change line spacing')}
	/>

	<Toggle label="Outline" checked={d.fontStroke} onchange={(v) => set({ fontStroke: v }, 'Toggle text outline')} />
	{#if d.fontStroke}
		<ColorField
			label="Outline colour"
			value={d.fontStrokeColor}
			oninput={(v) => set({ fontStrokeColor: v }, 'Change outline colour')}
		/>
		<Slider
			label="Outline width"
			min={0}
			max={40}
			step={1}
			value={d.fontStrokeSize}
			oninput={(v) => set({ fontStrokeSize: v }, 'Change outline width')}
		/>
	{/if}
</Section>

<Section title="Background">
	<Segmented
		label="Background"
		options={BACKGROUNDS}
		value={d.backgroundType}
		onchange={(v) => set({ backgroundType: v }, 'Change text background')}
	/>

	{#if isBubble}
		<BubbleStylePicker value={d.bubbleStyle} onchange={(id) => set({ bubbleStyle: id }, 'Change bubble shape')} />
		{#if !procedural}
			<p class="text-[11px] leading-snug text-faint">This shape is fixed artwork. Pick the first shape for a tail and a wavy edge.</p>
		{/if}
	{/if}

	{#if d.backgroundType === 'NONE'}
		<p class="text-[11px] leading-snug text-faint">Only the lettering is drawn. Choose Box or Bubble to put a shape behind it.</p>
	{:else}
		<ColorField label="Fill" value={d.backgroundColor} oninput={(v) => set({ backgroundColor: v }, 'Change fill colour')} />
		<ColorField
			label={isBubble ? 'Outline' : 'Border'}
			value={d.backgroundStrokeColor}
			oninput={(v) => set({ backgroundStrokeColor: v }, 'Change border colour')}
		/>
		<Slider
			label={isBubble ? 'Outline width' : 'Border width'}
			min={0}
			max={40}
			step={1}
			value={d.backgroundBorderSize}
			oninput={(v) => set({ backgroundBorderSize: v }, 'Change border width')}
		/>
		{#if d.backgroundType === 'RECTANGLE'}
			<Slider
				label="Corner rounding"
				min={0}
				max={100}
				step={1}
				value={d.rectRounding}
				oninput={(v) => set({ rectRounding: v }, 'Change corner rounding')}
			/>
		{/if}
	{/if}
</Section>

<Section title="Spacing" bind:open={openSpacing}>
	{#if d.backgroundType !== 'NONE'}
		<Slider
			label={isBubble ? 'Bubble padding, sides' : 'Box padding, sides'}
			min={0}
			max={200}
			step={1}
			value={d.backgroundPaddingHorizontal}
			oninput={(v) => set({ backgroundPaddingHorizontal: v }, 'Change padding')}
		/>
		<Slider
			label={isBubble ? 'Bubble padding, top and bottom' : 'Box padding, top and bottom'}
			min={0}
			max={200}
			step={1}
			value={d.backgroundPaddingVertical}
			oninput={(v) => set({ backgroundPaddingVertical: v }, 'Change padding')}
		/>
	{/if}
	<Slider
		label="Text shift, sideways"
		min={-200}
		max={200}
		step={1}
		value={d.textPaddingHorizontal}
		oninput={(v) => set({ textPaddingHorizontal: v }, 'Shift text')}
	/>
	<Slider
		label="Text shift, up and down"
		min={-200}
		max={200}
		step={1}
		value={d.textPaddingVertical}
		oninput={(v) => set({ textPaddingVertical: v }, 'Shift text')}
	/>
</Section>

{#if procedural}
	<Section title="Tail">
		<Toggle label="Show tail" checked={d.hasTail} onchange={(v) => set({ hasTail: v }, 'Toggle tail')} />

		{#if d.hasTail}
			{#if !pinned}
				<Slider
					label="Direction"
					unit="°"
					min={0}
					max={360}
					step={1}
					value={angleDegrees}
					oninput={(v) => set({ tailAngle: v * DEG_TO_RAD }, 'Turn tail')}
				/>
			{/if}
			<Slider
				label="Width"
				min={0.01}
				max={1}
				step={0.01}
				value={d.tailGap}
				oninput={(v) => set({ tailGap: v }, 'Change tail width')}
			/>
			<Slider
				label="Length"
				min={0}
				max={TAIL_LENGTH_MAX}
				step={1}
				value={d.tailLength}
				oninput={(v) => set({ tailLength: v }, 'Change tail length')}
			/>
			<button type="button" class="btn btn-quiet btn-sm self-start" onclick={() => editor.flipTail(layer.id)}>
				<FlipHorizontal2 size={14} aria-hidden="true" />
				Flip to the other side
			</button>

			{#if images.length > 0 || pinned}
				<div class="flex flex-col gap-2 rounded-lg border border-line bg-surface-2 p-2.5">
					<div class="flex items-center justify-between gap-2">
						<span class="text-xs font-medium text-muted">{pinned ? 'Following a face' : 'Aim at a face'}</span>
						{#if pinned}
							<button type="button" class="btn btn-ghost btn-sm" onclick={() => editor.pinTail(layer.id, null, null)}>
								<PinOff size={14} aria-hidden="true" />
								Unpin
							</button>
						{/if}
					</div>
					{#if faces.length > 0}
						<FaceGrid {faces} selected={pinnedFace} onpick={pin} />
						<p class="text-[11px] leading-snug text-faint">
							{pinned
								? 'The tail keeps pointing at this face when the bubble moves. Pick another face, or unpin to turn it by hand.'
								: 'Pick a face and the tail follows it when the bubble moves.'}
						</p>
					{:else if unscanned.length === 0}
						<p class="text-[11px] leading-snug text-faint">
							{pinned
								? 'The face this tail follows is no longer behind the bubble. Unpin to turn the tail by hand.'
								: 'No faces were found in the picture behind this bubble.'}
						</p>
					{/if}
					{#if unscanned.length > 0}
						<button type="button" class="btn btn-quiet btn-sm self-start" disabled={finder.pending} onclick={scanFaces}>
							<ScanFace size={14} aria-hidden="true" />
							{finder.pending ? 'Looking for faces' : 'Find faces'}
						</button>
					{/if}
				</div>
			{/if}
		{/if}
	</Section>

	<Section title="Wavy edge" bind:open={openWobble}>
		<Slider
			label="Strength"
			min={0}
			max={50}
			step={1}
			value={d.wobbleAmplitude}
			oninput={(v) => set(d.wobbleFrequency < 1 ? { wobbleAmplitude: v, wobbleFrequency: 8 } : { wobbleAmplitude: v }, 'Change wavy edge')}
		/>
		<Slider
			label="Waves"
			min={1}
			max={50}
			step={1}
			value={Math.max(1, Math.round(d.wobbleFrequency))}
			oninput={(v) => set({ wobbleFrequency: Math.round(v) }, 'Change wavy edge')}
		/>
		<Slider
			label="Shift"
			unit="°"
			min={0}
			max={360}
			step={1}
			value={phaseDegrees}
			oninput={(v) => set({ wobblePhase: v * DEG_TO_RAD }, 'Change wavy edge')}
		/>
	</Section>
{/if}
