<script lang="ts">
	/**
	 * The layer tree of the current page, topmost first. Layers clipped into a panel (or another
	 * layer) are nested under their host.
	 */
	import Eye from 'lucide-svelte/icons/eye';
	import EyeOff from 'lucide-svelte/icons/eye-off';
	import Group from 'lucide-svelte/icons/group';
	import ImageIcon from 'lucide-svelte/icons/image';
	import LayoutPanelTop from 'lucide-svelte/icons/layout-panel-top';
	import LoaderCircle from 'lucide-svelte/icons/loader-circle';
	import Lock from 'lucide-svelte/icons/lock';
	import LockOpen from 'lucide-svelte/icons/lock-open';
	import PenLine from 'lucide-svelte/icons/pen-line';
	import PersonStanding from 'lucide-svelte/icons/person-standing';
	import Type from 'lucide-svelte/icons/type';
	import type { Layer } from '../../engine/layers';
	import type { LayerType } from '../../engine/types';
	import { getEditorSession } from './session.svelte';
	import { getShellUi } from './shell/ui.svelte';
	import { layerLabel, layerTypeLabel } from './shell/util';

	interface Row {
		id: string;
		name: string;
		type: LayerType;
		depth: number;
		visible: boolean;
		locked: boolean;
		/** Identifies the list this layer sits in; reordering only works inside one list. */
		group: string;
		/** Position in that list. 0 is the bottom. */
		index: number;
		busy: boolean;
	}

	const session = getEditorSession();
	const ui = getShellUi();
	const editor = session.editor;

	const ICONS: Record<LayerType, typeof Eye> = {
		GROUP: Group,
		IMAGE: ImageIcon,
		POSE: PersonStanding,
		PANEL: LayoutPanelTop,
		TEXT: Type,
		SKETCH: PenLine
	};

	function collect(list: Layer[], depth: number, group: string, out: Row[]): void {
		for (let i = list.length - 1; i >= 0; i--) {
			const layer = list[i];
			out.push({
				id: layer.id,
				name: layerLabel(layer),
				type: layer.type,
				depth,
				visible: layer.visible,
				locked: layer.locked,
				group,
				index: i,
				busy: !!layer.runtime && (layer.runtime.status === 'generating' || layer.runtime.status === 'loading')
			});
			collect(layer.clippedLayers, depth + 1, `${layer.id}/clipped`, out);
			collect(layer.children, depth + 1, `${layer.id}/children`, out);
		}
	}

	// Plain rows, rebuilt on every engine change.
	const rows = $derived(
		session.read(() => {
			const out: Row[] = [];
			collect(editor.state.root.children, 0, 'root', out);
			return out;
		})
	);

	/* ----- rename ----- */

	let renamingId = $state<string | null>(null);

	function focusAndSelect(node: HTMLInputElement): void {
		node.focus();
		node.select();
	}

	function commitRename(row: Row, input: HTMLInputElement): void {
		if (renamingId !== row.id) return;
		renamingId = null;
		const next = input.value.trim();
		if (next && next !== row.name) editor.rename(row.id, next);
	}

	function onRenameKey(e: KeyboardEvent & { currentTarget: HTMLInputElement }, row: Row): void {
		if (e.key === 'Enter') {
			e.preventDefault();
			commitRename(row, e.currentTarget);
		} else if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			renamingId = null;
		}
	}

	/* ----- selection and menu ----- */

	function select(row: Row): void {
		editor.select(row.id);
	}

	function openMenu(e: MouseEvent & { currentTarget: HTMLElement }, row: Row): void {
		e.preventDefault();
		if (session.selectedId !== row.id) editor.select(row.id);
		let x = e.clientX;
		let y = e.clientY;
		if (!x && !y) {
			// Opened from the keyboard: there is no pointer position.
			const r = e.currentTarget.getBoundingClientRect();
			x = r.left + 24;
			y = r.bottom;
		}
		session.contextMenu = { id: row.id, x, y };
	}

	function onRowKey(e: KeyboardEvent, row: Row): void {
		if (e.key === 'F2') {
			e.preventDefault();
			renamingId = row.id;
		}
	}

	/* ----- drag to reorder among siblings ----- */

	let dragging = $state<Row | null>(null);
	let overId = $state<string | null>(null);

	function dragRow(row: Row) {
		return (node: HTMLElement): (() => void) => {
			const start = (e: DragEvent) => {
				dragging = row;
				if (e.dataTransfer) {
					e.dataTransfer.effectAllowed = 'move';
					e.dataTransfer.setData('text/plain', row.name);
				}
			};
			const over = (e: DragEvent) => {
				if (!dragging || dragging.group !== row.group || dragging.id === row.id) return;
				e.preventDefault();
				if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
				overId = row.id;
			};
			const leave = () => {
				if (overId === row.id) overId = null;
			};
			const drop = (e: DragEvent) => {
				const from = dragging;
				dragging = null;
				overId = null;
				if (!from || from.group !== row.group || from.id === row.id) return;
				e.preventDefault();
				e.stopPropagation();
				editor.rearrange({ toIndex: row.index }, from.id);
			};
			const end = () => {
				dragging = null;
				overId = null;
			};
			node.addEventListener('dragstart', start);
			node.addEventListener('dragover', over);
			node.addEventListener('dragleave', leave);
			node.addEventListener('drop', drop);
			node.addEventListener('dragend', end);
			return () => {
				node.removeEventListener('dragstart', start);
				node.removeEventListener('dragover', over);
				node.removeEventListener('dragleave', leave);
				node.removeEventListener('drop', drop);
				node.removeEventListener('dragend', end);
			};
		};
	}

	function chooseLayout(): void {
		session.rightTab = 'layouts';
		ui.revealRight();
	}

	const SMALL_BTN =
		'inline-flex h-7 w-7 shrink-0 cursor-pointer pointer-coarse:h-10 pointer-coarse:w-10 items-center justify-center rounded-md transition-colors hover:bg-surface-3 hover:text-fg';
</script>

<section class="p-3" aria-label="Layers">
	<header class="mb-2 flex items-center justify-between">
		<h2 class="section-title">Layers <span class="font-normal text-faint tabular-nums">{rows.length}</span></h2>
	</header>

	{#if rows.length === 0}
		<div class="rounded-lg border border-dashed border-line px-3 py-4 text-xs leading-relaxed text-muted">
			{#if session.isComic}
				<p>Nothing on this page yet. Start with a layout, or draw a panel with the Panel tool.</p>
				<button type="button" class="btn btn-quiet btn-sm mt-3" onclick={chooseLayout}>Choose a layout</button>
			{:else}
				<p>Nothing here yet. Generate an image from the Prompt tab, or drop a picture onto the canvas.</p>
			{/if}
		</div>
	{:else}
		<ul class="-mx-1 flex flex-col gap-px">
			{#each rows as row (row.id)}
				{@const selected = row.id === session.selectedId}
				{@const Icon = ICONS[row.type]}
				<li
					class="group flex items-center rounded-md pr-0.5 transition-colors
						{selected ? 'bg-surface-3' : 'hover:bg-surface-2'}
						{dragging?.id === row.id ? 'opacity-40' : ''}
						{overId === row.id ? 'outline-2 -outline-offset-2 outline-brand-hover' : ''}"
					draggable={renamingId === row.id ? 'false' : 'true'}
					{@attach dragRow(row)}
				>
					{#if renamingId === row.id}
						<span class="flex min-w-0 flex-1 items-center gap-2 py-0.5" style:padding-left="{8 + row.depth * 14}px">
							<Icon size={14} class="shrink-0 text-muted" />
							<input
								type="text"
								class="min-w-0 flex-1 rounded border border-brand-hover bg-surface-2 px-1.5 py-0.5 text-xs text-fg outline-none"
								aria-label="Layer name"
								maxlength="80"
								value={row.name}
								{@attach focusAndSelect}
								onblur={(e) => commitRename(row, e.currentTarget)}
								onkeydown={(e) => onRenameKey(e, row)}
							/>
						</span>
					{:else}
						<button
							type="button"
							class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md py-1.5 text-left text-xs pointer-coarse:py-3 pointer-coarse:text-sm
								{selected ? 'font-medium text-fg' : row.visible ? 'text-muted' : 'text-faint'}"
							style:padding-left="{8 + row.depth * 14}px"
							aria-current={selected ? 'true' : undefined}
							title="{layerTypeLabel(row.type)}: {row.name}. Double-click or F2 to rename"
							onclick={() => select(row)}
							ondblclick={() => (renamingId = row.id)}
							oncontextmenu={(e) => openMenu(e, row)}
							onkeydown={(e) => onRowKey(e, row)}
						>
							<span class="shrink-0 {selected ? 'text-brand-text' : ''}"><Icon size={14} /></span>
							<span class="truncate {row.visible ? '' : 'line-through decoration-faint'}">{row.name}</span>
							{#if row.busy}<LoaderCircle size={12} class="shrink-0 animate-spin text-brand-text" />{/if}
						</button>
					{/if}

					<button
						type="button"
						class="{SMALL_BTN} {row.visible ? 'text-faint' : 'text-fg'}"
						aria-label={row.visible ? `Hide ${row.name}` : `Show ${row.name}`}
						aria-pressed={!row.visible}
						title={row.visible ? 'Hide' : 'Show'}
						onclick={() => editor.setVisible(row.id, !row.visible)}
					>
						{#if row.visible}<Eye size={14} />{:else}<EyeOff size={14} />{/if}
					</button>
					<button
						type="button"
						class="{SMALL_BTN} {row.locked ? 'text-fg' : 'text-faint'}"
						aria-label={row.locked ? `Unlock ${row.name}` : `Lock ${row.name}`}
						aria-pressed={row.locked}
						title={row.locked ? 'Unlock' : 'Lock'}
						onclick={() => editor.setLocked(row.id, !row.locked)}
					>
						{#if row.locked}<Lock size={14} />{:else}<LockOpen size={14} />{/if}
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</section>
