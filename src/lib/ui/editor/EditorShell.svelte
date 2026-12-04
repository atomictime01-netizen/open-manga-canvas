<script lang="ts">
	/**
	 * The editor screen: builds the session, lays out the three columns (or, on narrow screens, the
	 * canvas with two bottom drawers) and mounts dialogs and toasts.
	 */
	import { onMount, untrack } from 'svelte';
	import Layers from 'lucide-svelte/icons/layers';
	import SlidersHorizontal from 'lucide-svelte/icons/sliders-horizontal';
	import CanvasHost from './CanvasHost.svelte';
	import Drawer from './Drawer.svelte';
	import LeftSidebar from './LeftSidebar.svelte';
	import RightSidebar from './RightSidebar.svelte';
	import Toasts from './Toasts.svelte';
	import Dialogs from './dialogs/Dialogs.svelte';
	import { EditorSession, setEditorSession } from './session.svelte';
	import { NARROW_QUERY, ShellUi, setShellUi, type EditorPageData } from './shell/ui.svelte';

	let { data }: { data: EditorPageData } = $props();

	// The session belongs to the workspace this component was created for. The route re-creates the
	// component when another workspace is opened, so the first value of `data` is the one to use.
	const session = setEditorSession(
		untrack(() => {
			const credits = typeof data.credits === 'number' ? data.credits : (data.credits?.balance ?? 0);
			return new EditorSession({
				workspace: data.workspace,
				credits,
				models: data.models,
				presets: data.presets ?? [],
				characters: data.characters ?? []
			});
		})
	);

	// Development only: a handle for poking at the editor from the browser console.
	if (import.meta.env.DEV) (globalThis as unknown as { __omc?: EditorSession }).__omc = session;

	const ui = setShellUi(new ShellUi());
	ui.narrow = typeof matchMedia === 'function' && matchMedia(NARROW_QUERY).matches;

	onMount(() => {
		const query = matchMedia(NARROW_QUERY);
		const update = () => {
			ui.narrow = query.matches;
			if (!query.matches) ui.drawer = null;
		};
		update();
		query.addEventListener('change', update);
		// The editor fills the screen and scrolls nothing itself, so a downward drag that starts on
		// one of its panels must not turn into the browser's pull-to-refresh.
		const root = document.documentElement;
		const overscroll = root.style.overscrollBehavior;
		root.style.overscrollBehavior = 'none';
		return () => {
			query.removeEventListener('change', update);
			root.style.overscrollBehavior = overscroll;
		};
	});

	const rightLabel = $derived(
		session.rightTab === 'layer' && session.selectedId
			? 'Layer'
			: session.rightTab === 'page'
				? 'Page'
				: session.rightTab === 'layouts'
					? 'Layouts'
					: 'Prompt'
	);

	function warnBeforeLeaving(e: BeforeUnloadEvent): void {
		if (session.saveStatus === 'saved') return;
		e.preventDefault();
		e.returnValue = '';
	}
</script>

<svelte:head>
	<title>{session.name} · OpenMangaCanvas</title>
</svelte:head>

<svelte:window onbeforeunload={warnBeforeLeaving} />

<div class="fixed inset-0 flex overflow-hidden bg-ink text-fg">
	{#if !ui.narrow}
		<aside class="flex w-[260px] shrink-0 flex-col border-r border-line bg-surface" aria-label="Workspace, pages and layers">
			<LeftSidebar />
		</aside>
	{/if}

	<main class="relative min-w-0 flex-1">
		<CanvasHost />
	</main>

	{#if !ui.narrow}
		<RightSidebar docked />
	{/if}
</div>

{#if ui.narrow}
	<Drawer open={ui.drawer === 'left'} title="Workspace" onclose={() => (ui.drawer = null)}>
		<LeftSidebar />
	</Drawer>
	<Drawer open={ui.drawer === 'right'} title="Create and edit" onclose={() => (ui.drawer = null)}>
		<RightSidebar />
	</Drawer>

	<nav
		class="fixed inset-x-0 bottom-0 z-[55] flex gap-2 border-t border-line bg-surface/95 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur"
		aria-label="Editor panels"
	>
		<button
			type="button"
			class="btn btn-quiet btn-sm flex-1"
			aria-expanded={ui.drawer === 'left'}
			onclick={() => ui.toggleDrawer('left')}
		>
			<Layers size={16} />
			Pages and layers
		</button>
		<button
			type="button"
			class="btn btn-sm flex-1 {session.rightTab === 'layer' && session.selectedId ? 'btn-primary' : 'btn-quiet'}"
			aria-expanded={ui.drawer === 'right'}
			onclick={() => ui.toggleDrawer('right')}
		>
			<SlidersHorizontal size={16} />
			{rightLabel}
		</button>
	</nav>
{/if}

<Dialogs />
<Toasts />
