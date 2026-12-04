<script lang="ts">
	/**
	 * The right-click menu of a layer. Opened by the engine (right-click on the canvas) or by the
	 * layers list, both through `session.contextMenu`.
	 */
	import { tick } from 'svelte';
	import { worldCenter } from '../../../engine/geometry';
	import { getEditorSession } from '../session.svelte';
	import { clampNumber, layerLabel } from './util';

	interface Item {
		label: string;
		/** Shortcut shown at the right. */
		keys?: string;
		danger?: boolean;
		disabled?: boolean;
		/** Draw a divider above this item. */
		divider?: boolean;
		run: () => void;
	}

	const session = getEditorSession();

	let el = $state<HTMLDivElement | null>(null);
	let width = $state(0);
	let height = $state(0);

	const menu = $derived.by(() => {
		const request = session.contextMenu;
		if (!request) return null;
		return session.read(() => {
			const editor = session.editor;
			const layer = editor.state.find(request.id);
			if (!layer || layer.isGroup()) return null;
			const id = layer.id;

			const items: Item[] = [
				{ label: 'Duplicate', run: () => editor.duplicateLayer(id) },
				{ label: 'Delete', keys: 'Del', danger: true, run: () => editor.deleteLayer(id) },
				{ label: 'Bring to front', keys: 'F', divider: true, run: () => editor.rearrange('front', id) },
				{ label: 'Send to back', keys: 'B', run: () => editor.rearrange('back', id) },
				{ label: layer.locked ? 'Unlock' : 'Lock', divider: true, run: () => editor.setLocked(id, !layer.locked) },
				{ label: layer.visible ? 'Hide' : 'Show', run: () => editor.setVisible(id, !layer.visible) }
			];

			if (layer.isPanel()) {
				items.push(
					{ label: 'Split left and right', divider: true, run: () => editor.splitPanel('LEFT_RIGHT', id) },
					{ label: 'Split top and bottom', run: () => editor.splitPanel('TOP_BOTTOM', id) },
					{ label: layer.data.border ? 'Hide border' : 'Show border', keys: 'M', run: () => editor.togglePanelBorder(id) }
				);
			} else if (layer.clipped) {
				items.push({ label: 'Release from panel', divider: true, run: () => editor.unclip(id) });
			} else {
				const host = editor.panelAt(worldCenter(layer));
				items.push({
					label: host ? `Clip into ${layerLabel(host)}` : 'Clip into the panel underneath',
					divider: true,
					disabled: !host,
					run: () => {
						if (host) editor.clipInto(id, host.id);
					}
				});
			}
			return { x: request.x, y: request.y, name: layerLabel(layer), items };
		});
	});

	const left = $derived(menu ? clampNumber(menu.x, 8, Math.max(8, innerWidth - width - 8)) : 0);
	const top = $derived(menu ? clampNumber(menu.y, 8, Math.max(8, innerHeight - height - 8)) : 0);

	function close(): void {
		session.contextMenu = null;
	}

	function choose(item: Item): void {
		if (item.disabled) return;
		close();
		item.run();
	}

	function buttons(): HTMLButtonElement[] {
		return el ? [...el.querySelectorAll<HTMLButtonElement>('button:not([disabled])')] : [];
	}

	// Move focus into the menu whenever it opens somewhere new.
	$effect(() => {
		const request = session.contextMenu;
		if (!request) return;
		void tick().then(() => buttons()[0]?.focus({ preventScroll: true }));
	});

	function onMenuKey(e: KeyboardEvent): void {
		const list = buttons();
		const i = list.indexOf(document.activeElement as HTMLButtonElement);
		if (e.key === 'Escape' || e.key === 'Tab') {
			e.preventDefault();
			close();
		} else if (e.key === 'ArrowDown') {
			e.preventDefault();
			list[(i + 1) % list.length]?.focus();
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			list[(i - 1 + list.length) % list.length]?.focus();
		} else if (e.key === 'Home') {
			e.preventDefault();
			list[0]?.focus();
		} else if (e.key === 'End') {
			e.preventDefault();
			list[list.length - 1]?.focus();
		}
	}

	function onWindowPointer(e: PointerEvent): void {
		if (!session.contextMenu) return;
		if (el && e.target instanceof Node && el.contains(e.target)) return;
		close();
	}

	function onWindowKey(e: KeyboardEvent): void {
		if (session.contextMenu && e.key === 'Escape') close();
	}
</script>

<svelte:window onpointerdowncapture={onWindowPointer} onkeydown={onWindowKey} onresize={close} onblur={close} />

{#if menu}
	<div
		bind:this={el}
		bind:offsetWidth={width}
		bind:offsetHeight={height}
		class="fixed z-[150] w-60 rounded-xl border border-line-strong bg-surface-2 py-1.5 shadow-pop outline-none"
		style:left="{left}px"
		style:top="{top}px"
		role="menu"
		aria-label="Actions for {menu.name}"
		tabindex="-1"
		onkeydown={onMenuKey}
	>
		<p class="truncate px-3 pt-0.5 pb-1.5 text-xs text-faint">{menu.name}</p>
		{#each menu.items as item (item.label)}
			{#if item.divider}<div class="my-1 h-px bg-line" role="separator"></div>{/if}
			<button
				type="button"
				role="menuitem"
				class="flex w-full cursor-pointer items-center justify-between gap-4 px-3 py-1.5 text-left text-sm hover:bg-surface-3 focus-visible:bg-surface-3 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40
					{item.danger ? 'text-danger' : 'text-fg'}"
				disabled={item.disabled}
				onclick={() => choose(item)}
			>
				<span class="truncate">{item.label}</span>
				{#if item.keys}<kbd class="shrink-0 font-sans text-xs text-faint">{item.keys}</kbd>{/if}
			</button>
		{/each}
	</div>
{/if}
