<script lang="ts">
	import { getEditorSession } from '../session.svelte';
	import Modal from '../shell/Modal.svelte';

	const session = getEditorSession();

	const apple = typeof navigator !== 'undefined' && /Mac|iP(hone|ad|od)/.test(navigator.platform ?? '');
	const mod = apple ? '⌘' : 'Ctrl';

	interface Group {
		title: string;
		rows: { keys: string[]; action: string }[];
	}

	const coarse = session.editor.coarse;

	/** What fingers do on the canvas. Shown first on touch screens. */
	const touch: Group = {
		title: 'Touch',
		rows: [
			{ keys: ['Tap'], action: 'Select a layer. Tap empty space to deselect' },
			{ keys: ['Drag'], action: 'Move the layer under your finger, or the view when nothing is there' },
			{ keys: ['Two fingers'], action: 'Drag to move the view, pinch to zoom' },
			{ keys: ['Double tap'], action: 'Edit a text, or reach the picture inside a panel' },
			{ keys: ['Handles'], action: 'Drag a corner or edge to resize, the top knob to rotate' }
		]
	};

	const keyboard: Group[] = [
		{
			title: 'Tools',
			rows: [
				{ keys: ['1'], action: 'Move: select, drag, resize and rotate layers' },
				{ keys: ['2'], action: 'Select: drag a box over part of an image to repaint it' },
				{ keys: ['3'], action: 'Brush: paint a mask or a sketch' },
				{ keys: ['4'], action: 'Pose: place a posable figure' },
				{ keys: ['5'], action: 'Panel: draw a new panel' },
				{ keys: ['6', 'T'], action: 'Text: place a caption or speech bubble' },
				{ keys: ['7'], action: 'Eraser: rub out brush strokes' },
				{ keys: ['8'], action: 'Multi-pen: mark several areas to change at once' },
				{ keys: ['[', ']'], action: 'Brush smaller / larger' }
			]
		},
		{
			title: 'View',
			rows: [
				{ keys: ['Space + drag'], action: 'Pan the canvas' },
				{ keys: ['Scroll'], action: 'Pan up and down (hold Shift for sideways)' },
				{ keys: [`${mod} + scroll`], action: 'Zoom at the pointer' },
				{ keys: ['−', '='], action: 'Zoom out / in' },
				{ keys: ['C'], action: 'Fit the page back into view' }
			]
		},
		{
			title: 'Layers',
			rows: [
				{ keys: ['Delete', 'Backspace'], action: 'Delete the selected layer' },
				{ keys: ['F', 'B'], action: 'Bring to front / send to back' },
				{ keys: ['Arrow keys'], action: 'Nudge by 1 (hold Shift for 10)' },
				{ keys: ['←', '→'], action: 'On an image: previous / next variation' },
				{ keys: [`${mod} + −`, `${mod} + =`], action: 'Shrink / grow the layer by a tenth' },
				{ keys: [`${mod} + C`, `${mod} + V`], action: 'Copy / paste a layer' },
				{ keys: ['N'], action: 'Add a square panel' },
				{ keys: ['M'], action: 'Show or hide the panel border' }
			]
		},
		{
			title: 'Create',
			rows: [
				{ keys: ['G'], action: 'Generate an image from the prompt' },
				{ keys: ['V'], action: 'Generate from the selected pose or sketch' },
				{ keys: ['E'], action: 'Read the pose out of the selected image' }
			]
		},
		{
			title: 'Document',
			rows: [
				{ keys: [`${mod} + Z`], action: 'Undo' },
				{ keys: [`${mod} + Shift + Z`, `${mod} + Y`], action: 'Redo' },
				{ keys: [`${mod} + S`], action: 'Save now' },
				{ keys: [`${mod} + D`], action: 'Clear the selection box' },
				{ keys: ['Esc'], action: 'Cancel what you are doing, then deselect' }
			]
		}
	];

	const groups = coarse ? [touch, ...keyboard] : keyboard;
</script>

<Modal title={coarse ? 'Gestures and shortcuts' : 'Keyboard shortcuts'} onclose={() => (session.dialog = null)} width="max-w-2xl">
	<p class="mb-4 text-xs text-faint">
		{coarse
			? 'The keyboard shortcuts below work when a keyboard is connected.'
			: 'Shortcuts pause while you are typing in a field or a dialog is open. Click the canvas to bring them back.'}
	</p>
	<div class="grid gap-x-8 gap-y-5 sm:grid-cols-2">
		{#each groups as group (group.title)}
			<section>
				<h3 class="section-title mb-2">{group.title}</h3>
				<table class="w-full text-sm">
					<tbody>
						{#each group.rows as row (row.action)}
							<tr class="border-t border-line first:border-t-0">
								<th scope="row" class="w-px py-1.5 pr-3 text-left align-top font-normal whitespace-nowrap">
									{#each row.keys as key, i (key)}
										{#if i > 0}<span class="mx-1 text-faint">/</span>{/if}
										<kbd class="rounded-md border border-line-strong bg-surface-2 px-1.5 py-0.5 font-sans text-xs text-fg">{key}</kbd>
									{/each}
								</th>
								<td class="py-1.5 text-muted">{row.action}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</section>
		{/each}
	</div>
	{#snippet footer()}
		<button type="button" class="btn btn-quiet btn-sm" data-autofocus onclick={() => (session.dialog = null)}>Close</button>
	{/snippet}
</Modal>
