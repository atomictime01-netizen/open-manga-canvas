<script lang="ts">
	/**
	 * Right column: the Prompt / Page / Layouts / Layer tabs and the bottom bar. When docked beside
	 * the canvas its inner edge can be dragged to resize it between 325 and 800 px.
	 */
	import { onMount } from 'svelte';
	import BottomBar from './BottomBar.svelte';
	import { getEditorSession, type RightTab } from './session.svelte';
	import { clampNumber } from './shell/util';
	import LayerTab from './tabs/LayerTab.svelte';
	import LayoutsTab from './tabs/LayoutsTab.svelte';
	import PageTab from './tabs/PageTab.svelte';
	import PromptTab from './tabs/PromptTab.svelte';

	let { docked = false }: { docked?: boolean } = $props();

	const session = getEditorSession();
	const uid = $props.id();

	const MIN_WIDTH = 325;
	const MAX_WIDTH = 800;
	const DEFAULT_WIDTH = 360;
	const STORAGE_KEY = 'openmangacanvas:right-sidebar-width';

	/* ----- tabs ----- */

	const tabs = $derived.by(() => {
		const list: { id: RightTab; label: string }[] = [{ id: 'prompt', label: 'Prompt' }];
		if (session.isComic) list.push({ id: 'page', label: 'Page' }, { id: 'layouts', label: 'Layouts' });
		if (session.selectedId) list.push({ id: 'layer', label: 'Layer' });
		return list;
	});

	/** The tab actually shown: the requested one when it is available, else Prompt. */
	const tab = $derived<RightTab>(tabs.some((t) => t.id === session.rightTab) ? session.rightTab : 'prompt');

	function onTabKey(e: KeyboardEvent & { currentTarget: HTMLElement }): void {
		const i = tabs.findIndex((t) => t.id === tab);
		let next = i;
		if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
		else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
		else if (e.key === 'Home') next = 0;
		else if (e.key === 'End') next = tabs.length - 1;
		else return;
		e.preventDefault();
		session.rightTab = tabs[next].id;
		const list = e.currentTarget.parentElement;
		requestAnimationFrame(() => list?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
	}

	/* ----- resizing ----- */

	let width = $state(DEFAULT_WIDTH);
	let resizing = $state(false);

	onMount(() => {
		try {
			const stored = Number(localStorage.getItem(STORAGE_KEY));
			if (Number.isFinite(stored) && stored > 0) width = clampNumber(stored, MIN_WIDTH, MAX_WIDTH);
		} catch {
			// Storage is unavailable (private mode): keep the default.
		}
	});

	function remember(): void {
		try {
			localStorage.setItem(STORAGE_KEY, String(Math.round(width)));
		} catch {
			// Not being able to remember the width is harmless.
		}
	}

	function startResize(e: PointerEvent & { currentTarget: HTMLElement }): void {
		if (e.button !== 0) return;
		e.preventDefault();
		const handle = e.currentTarget;
		handle.setPointerCapture(e.pointerId);
		resizing = true;
		const move = (ev: PointerEvent) => {
			width = clampNumber(window.innerWidth - ev.clientX, MIN_WIDTH, MAX_WIDTH);
		};
		const stop = () => {
			resizing = false;
			handle.removeEventListener('pointermove', move);
			handle.removeEventListener('pointerup', stop);
			handle.removeEventListener('pointercancel', stop);
			remember();
		};
		handle.addEventListener('pointermove', move);
		handle.addEventListener('pointerup', stop);
		handle.addEventListener('pointercancel', stop);
	}

	function onResizeKey(e: KeyboardEvent): void {
		const step = e.shiftKey ? 50 : 10;
		if (e.key === 'ArrowLeft') width = clampNumber(width + step, MIN_WIDTH, MAX_WIDTH);
		else if (e.key === 'ArrowRight') width = clampNumber(width - step, MIN_WIDTH, MAX_WIDTH);
		else if (e.key === 'Home') width = MIN_WIDTH;
		else if (e.key === 'End') width = MAX_WIDTH;
		else return;
		e.preventDefault();
		remember();
	}
</script>

<aside
	class="relative flex min-h-0 flex-col bg-surface {docked ? 'max-w-[60vw] shrink-0 border-l border-line' : 'flex-1'}"
	style:width={docked ? `${width}px` : undefined}
	aria-label="Prompt, page and layer settings"
>
	{#if docked}
		<button
			type="button"
			class="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none transition-colors hover:bg-brand-hover/40 focus-visible:bg-brand-hover/40
				{resizing ? 'bg-brand-hover/60' : ''}"
			aria-label="Resize the sidebar. Use the left and right arrow keys."
			title="Drag to resize"
			onpointerdown={startResize}
			onkeydown={onResizeKey}
		></button>
	{/if}

	<div class="flex shrink-0 gap-1 border-b border-line px-2 pt-2" role="tablist" aria-label="Sidebar sections">
		{#each tabs as t (t.id)}
			<button
				type="button"
				role="tab"
				id="{uid}-tab-{t.id}"
				aria-selected={tab === t.id}
				aria-controls="{uid}-panel"
				tabindex={tab === t.id ? 0 : -1}
				class="-mb-px cursor-pointer rounded-t-lg border-b-2 px-3 py-2 text-sm font-medium transition-colors pointer-coarse:py-3
					{tab === t.id ? 'border-brand-hover text-fg' : 'border-transparent text-muted hover:text-fg'}"
				onclick={() => (session.rightTab = t.id)}
				onkeydown={onTabKey}
			>
				{t.label}
			</button>
		{/each}
	</div>

	<div id="{uid}-panel" class="min-h-0 flex-1 overflow-y-auto" role="tabpanel" aria-labelledby="{uid}-tab-{tab}">
		<!-- The Prompt tab stays mounted so its fields and the Generate shortcut keep working from any tab. -->
		<div hidden={tab !== 'prompt'}>
			<PromptTab />
		</div>
		{#if tab === 'page'}
			<PageTab />
		{:else if tab === 'layouts'}
			<LayoutsTab />
		{:else if tab === 'layer'}
			<LayerTab />
		{/if}
	</div>

	<BottomBar />
</aside>
