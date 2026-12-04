<script lang="ts">
	/** The vertical tool strip floating at the left edge of the canvas. */
	import Brush from 'lucide-svelte/icons/brush';
	import Eraser from 'lucide-svelte/icons/eraser';
	import Hand from 'lucide-svelte/icons/hand';
	import Highlighter from 'lucide-svelte/icons/highlighter';
	import LayoutPanelTop from 'lucide-svelte/icons/layout-panel-top';
	import MousePointer2 from 'lucide-svelte/icons/mouse-pointer-2';
	import PersonStanding from 'lucide-svelte/icons/person-standing';
	import Redo2 from 'lucide-svelte/icons/redo-2';
	import SquareDashed from 'lucide-svelte/icons/square-dashed';
	import Type from 'lucide-svelte/icons/type';
	import Undo2 from 'lucide-svelte/icons/undo-2';
	import { TOOL_ORDER, type Tool } from '../../engine/types';
	import { getEditorSession } from './session.svelte';
	import { keepFocus } from './shell/util';

	const session = getEditorSession();

	type Icon = typeof Hand;

	const META: Record<Tool, { label: string; hint: string; icon: Icon }> = {
		MOVE: { label: 'Move', hint: 'Select, drag, resize and rotate', icon: MousePointer2 },
		SELECT: { label: 'Select', hint: 'Box an area of an image to repaint', icon: SquareDashed },
		BRUSH: { label: 'Brush', hint: 'Paint a mask or a sketch', icon: Brush },
		POSE: { label: 'Pose', hint: 'Place a posable figure', icon: PersonStanding },
		PANEL: { label: 'Panel', hint: 'Draw a new panel', icon: LayoutPanelTop },
		TEXT: { label: 'Text', hint: 'Place a caption or speech bubble', icon: Type },
		ERASER: { label: 'Eraser', hint: 'Rub out brush strokes', icon: Eraser },
		MULTIPEN: { label: 'Multi-pen', hint: 'Mark several areas to change at once', icon: Highlighter }
	};

	const coarse = $derived(session.read(() => session.editor.coarse));
	const tools = TOOL_ORDER.map((t, i) => ({ id: t, key: i + 1, ...META[t] }));

	function panHint(): void {
		session.toast(
			'info',
			coarse
				? 'Drag with two fingers to move around the canvas. Pinch to zoom.'
				: 'Hold Space and drag to move around the canvas. Scrolling pans too, and Ctrl + scroll zooms.'
		);
	}
</script>

<div
	class="absolute top-1/2 left-3 z-20 flex max-h-[calc(100%-1.5rem)] -translate-y-1/2 flex-col gap-0.5 overflow-y-auto rounded-xl border border-line bg-surface/95 p-1 shadow-pop backdrop-blur"
	role="toolbar"
	aria-label="Tools"
	aria-orientation="vertical"
>
	{#each tools as tool (tool.id)}
		<button
			type="button"
			class="btn-icon shrink-0"
			class:is-active={session.tool === tool.id}
			aria-label="{tool.label} tool"
			aria-pressed={session.tool === tool.id}
			aria-keyshortcuts={String(tool.key)}
			title="{tool.label} ({tool.key}): {tool.hint}"
			onmousedown={keepFocus}
			onclick={() => session.editor.setTool(tool.id)}
		>
			<tool.icon size={18} />
		</button>
	{/each}

	<span class="mx-1.5 my-1 h-px shrink-0 bg-line" role="separator" aria-orientation="horizontal"></span>

	<button
		type="button"
		class="btn-icon shrink-0"
		aria-label="Undo"
		title="Undo (Ctrl+Z)"
		disabled={!session.canUndo}
		onmousedown={keepFocus}
		onclick={() => session.editor.undo()}
	>
		<Undo2 size={18} />
	</button>
	<button
		type="button"
		class="btn-icon shrink-0"
		aria-label="Redo"
		title="Redo (Ctrl+Shift+Z)"
		disabled={!session.canRedo}
		onmousedown={keepFocus}
		onclick={() => session.editor.redo()}
	>
		<Redo2 size={18} />
	</button>
	<button
		type="button"
		class="btn-icon shrink-0"
		aria-label="How to pan the canvas"
		title={coarse ? 'Pan: drag with two fingers' : 'Pan: hold Space and drag'}
		onmousedown={keepFocus}
		onclick={panHint}
	>
		<Hand size={18} />
	</button>
</div>
