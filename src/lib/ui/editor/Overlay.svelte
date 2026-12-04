<script lang="ts">
	/**
	 * Floating controls that follow the selected layer: a head bar above it, a variation switcher
	 * below it (image layers with more than one variation) and the right-click menu. All of them are
	 * `position: fixed` and are re-placed whenever the view or the document changes.
	 */
	import ArrowDown from 'lucide-svelte/icons/arrow-down';
	import ArrowUp from 'lucide-svelte/icons/arrow-up';
	import ChevronLeft from 'lucide-svelte/icons/chevron-left';
	import ChevronRight from 'lucide-svelte/icons/chevron-right';
	import Copy from 'lucide-svelte/icons/copy';
	import Eye from 'lucide-svelte/icons/eye';
	import EyeOff from 'lucide-svelte/icons/eye-off';
	import Lock from 'lucide-svelte/icons/lock';
	import LockOpen from 'lucide-svelte/icons/lock-open';
	import Trash2 from 'lucide-svelte/icons/trash-2';
	import Unlink from 'lucide-svelte/icons/unlink';
	import { getEditorSession } from './session.svelte';
	import LayerContextMenu from './shell/LayerContextMenu.svelte';
	import { getShellUi } from './shell/ui.svelte';
	import { clampNumber, keepFocus, layerLabel, layerTypeLabel } from './shell/util';

	const session = getEditorSession();
	const ui = getShellUi();

	const MARGIN = 8;
	/** Room kept free above the layer for its rotation handle. */
	const HANDLE_CLEARANCE = 34;
	/** Width of the tool strip at the left edge of the canvas. */
	const TOOLBAR_CLEARANCE = 60;

	// The same element on every engine change, so the effect below only runs when it is replaced.
	const canvasEl = $derived(session.read(() => session.editor.canvas));

	/** True while a pointer is held down on the canvas: the layer may be moving, so the controls step aside. */
	let pressing = $state(false);

	$effect(() => {
		const el = canvasEl;
		if (!el) return;
		const down = () => (pressing = true);
		const up = () => (pressing = false);
		el.addEventListener('pointerdown', down);
		window.addEventListener('pointerup', up);
		window.addEventListener('pointercancel', up);
		window.addEventListener('blur', up);
		return () => {
			el.removeEventListener('pointerdown', down);
			window.removeEventListener('pointerup', up);
			window.removeEventListener('pointercancel', up);
			window.removeEventListener('blur', up);
		};
	});

	// A plain snapshot, rebuilt on every engine change (the layer object itself never changes identity).
	const head = $derived.by(() => {
		const layer = session.selected;
		if (!layer || layer.isGroup()) return null;
		// While a drawing tool is out, the strokes go where this bar would sit, and the tool's own
		// options take the top of the canvas.
		const tool = session.tool;
		if (tool === 'BRUSH' || tool === 'ERASER' || tool === 'MULTIPEN') return null;
		const image = layer.isImage() ? layer.data : null;
		return {
			id: layer.id,
			name: layerLabel(layer),
			type: layerTypeLabel(layer.type),
			locked: layer.locked,
			visible: layer.visible,
			clipped: layer.clipped,
			variations: image ? image.variations.length : 0,
			variationIdx: image ? image.variationsIdx : 0,
			busy: !!layer.runtime && layer.runtime.status === 'generating'
		};
	});

	/** Where the selected layer is on screen, in viewport pixels. Null when it is out of sight. */
	const anchor = $derived.by(() => {
		void session.viewVersion;
		void session.version;
		const id = session.selectedId;
		const el = canvasEl;
		if (!id || !el || session.previewPresetId !== null) return null;
		const box = session.editor.layerScreenBounds(id);
		if (!box) return null;
		const r = el.getBoundingClientRect();
		const left = r.left + box.x;
		const top = r.top + box.y;
		if (left + box.width < r.left || left > r.right || top + box.height < r.top || top > r.bottom) return null;
		return {
			left,
			top,
			width: box.width,
			height: box.height,
			minX: r.left + (r.width > 420 ? TOOLBAR_CLEARANCE : MARGIN),
			maxX: r.right - MARGIN,
			minY: r.top + MARGIN,
			maxY: r.bottom - MARGIN - (ui.narrow ? 64 : 0)
		};
	});

	let headW = $state(0);
	let headH = $state(0);
	let stepW = $state(0);
	let stepH = $state(0);

	const headPos = $derived.by(() => {
		const a = anchor;
		if (!a) return null;
		const x = clampNumber(a.left + a.width / 2 - headW / 2, a.minX, Math.max(a.minX, a.maxX - headW));
		let y = a.top - headH - HANDLE_CLEARANCE;
		// No room above the layer: sit just inside its top edge instead.
		if (y < a.minY) y = Math.max(a.minY, a.top + MARGIN);
		y = Math.min(y, Math.max(a.minY, a.maxY - headH));
		return { x: Math.round(x), y: Math.round(y) };
	});

	const stepPos = $derived.by(() => {
		const a = anchor;
		if (!a) return null;
		const x = clampNumber(a.left + a.width / 2 - stepW / 2, a.minX, Math.max(a.minX, a.maxX - stepW));
		const y = clampNumber(a.top + a.height + 12, a.minY, Math.max(a.minY, a.maxY - stepH));
		return { x: Math.round(x), y: Math.round(y) };
	});

	const editor = session.editor;

	const BTN_BASE = 'inline-flex h-8 w-8 shrink-0 cursor-pointer pointer-coarse:h-10 pointer-coarse:w-10 items-center justify-center text-muted transition-colors hover:bg-surface-3';
	const BTN = `${BTN_BASE} rounded-lg hover:text-fg`;
	const BTN_DANGER = `${BTN_BASE} rounded-lg hover:text-danger`;
	const BTN_ROUND = `${BTN_BASE} rounded-full hover:text-fg`;
</script>

{#if head && headPos}
	<div
		bind:offsetWidth={headW}
		bind:offsetHeight={headH}
		class="fixed z-40 flex max-w-[calc(100vw-1rem)] items-center gap-0.5 rounded-xl border border-line-strong bg-surface py-1 pr-1 pl-3 shadow-pop"
		class:invisible={pressing}
		style:left="{headPos.x}px"
		style:top="{headPos.y}px"
		role="toolbar"
		aria-label="Actions for {head.name}"
	>
		<span class="mr-1.5 max-w-36 min-w-0 truncate text-xs font-medium text-fg" title="{head.type}: {head.name}">{head.name}</span>

		<button
			type="button"
			class={BTN}
			aria-label={head.locked ? 'Unlock layer' : 'Lock layer'}
			aria-pressed={head.locked}
			title={head.locked ? 'Unlock' : 'Lock'}
			onmousedown={keepFocus}
			onclick={() => editor.setLocked(head.id, !head.locked)}
		>
			{#if head.locked}<Lock size={15} />{:else}<LockOpen size={15} />{/if}
		</button>
		<button
			type="button"
			class={BTN}
			aria-label={head.visible ? 'Hide layer' : 'Show layer'}
			aria-pressed={!head.visible}
			title={head.visible ? 'Hide' : 'Show'}
			onmousedown={keepFocus}
			onclick={() => editor.setVisible(head.id, !head.visible)}
		>
			{#if head.visible}<Eye size={15} />{:else}<EyeOff size={15} />{/if}
		</button>
		<button
			type="button"
			class={BTN}
			aria-label="Bring forward"
			title="Bring forward (F brings to front)"
			onmousedown={keepFocus}
			onclick={() => editor.rearrange('forward', head.id)}
		>
			<ArrowUp size={15} />
		</button>
		<button
			type="button"
			class={BTN}
			aria-label="Send back"
			title="Send back (B sends to back)"
			onmousedown={keepFocus}
			onclick={() => editor.rearrange('backward', head.id)}
		>
			<ArrowDown size={15} />
		</button>
		{#if head.clipped}
			<button
				type="button"
				class={BTN}
				aria-label="Release from panel"
				title="Release from panel"
				onmousedown={keepFocus}
				onclick={() => editor.unclip(head.id)}
			>
				<Unlink size={15} />
			</button>
		{/if}
		<button
			type="button"
			class={BTN}
			aria-label="Duplicate layer"
			title="Duplicate"
			onmousedown={keepFocus}
			onclick={() => editor.duplicateLayer(head.id)}
		>
			<Copy size={15} />
		</button>
		<button
			type="button"
			class={BTN_DANGER}
			aria-label="Delete layer"
			title="Delete (Del)"
			onmousedown={keepFocus}
			onclick={() => editor.deleteLayer(head.id)}
		>
			<Trash2 size={15} />
		</button>
	</div>
{/if}

{#if head && head.variations > 1 && stepPos}
	<div
		bind:offsetWidth={stepW}
		bind:offsetHeight={stepH}
		class="fixed z-40 flex items-center gap-0.5 rounded-full border border-line-strong bg-surface p-0.5 shadow-pop"
		class:invisible={pressing}
		style:left="{stepPos.x}px"
		style:top="{stepPos.y}px"
		role="group"
		aria-label="Image variations"
	>
		<button
			type="button"
			class={BTN_ROUND}
			aria-label="Previous variation"
			title="Previous variation (←)"
			onmousedown={keepFocus}
			onclick={() => editor.stepVariation(-1)}
		>
			<ChevronLeft size={16} />
		</button>
		<span class="min-w-12 text-center text-xs text-fg tabular-nums" aria-live="polite">
			{head.variationIdx + 1} / {head.variations}
		</span>
		<button
			type="button"
			class={BTN_ROUND}
			aria-label="Next variation"
			title="Next variation (→)"
			onmousedown={keepFocus}
			onclick={() => editor.stepVariation(1)}
		>
			<ChevronRight size={16} />
		</button>
	</div>
{/if}

<LayerContextMenu />

