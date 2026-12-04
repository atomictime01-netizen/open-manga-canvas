<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import Copy from 'lucide-svelte/icons/copy';
	import EllipsisVertical from 'lucide-svelte/icons/ellipsis-vertical';
	import FolderOpen from 'lucide-svelte/icons/folder-open';
	import InfinityIcon from 'lucide-svelte/icons/infinity';
	import Pencil from 'lucide-svelte/icons/pencil';
	import Plus from 'lucide-svelte/icons/plus';
	import Trash2 from 'lucide-svelte/icons/trash-2';
	import { ROUTES, type WorkspaceSummary } from '#lib/api/contract.ts';
	import ConfirmDialog from '#lib/ui/site/ConfirmDialog.svelte';
	import Dialog from '#lib/ui/site/Dialog.svelte';
	import LayoutThumb from '#lib/ui/site/LayoutThumb.svelte';
	import { groupByRecency, relativeTime } from '#lib/ui/site/format.ts';
	import { errorMessage, send } from '#lib/ui/site/http.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const workspaces = $derived<WorkspaceSummary[]>(data.workspaces ?? []);
	const groups = $derived(groupByRecency(workspaces, (workspace) => workspace.updatedAt));

	let menuFor = $state<string | null>(null);
	let busyId = $state<string | null>(null);
	let pageError = $state('');

	let renameTarget = $state<WorkspaceSummary | null>(null);
	let renameOpen = $state(false);
	let renameValue = $state('');
	let renameBusy = $state(false);
	let renameError = $state('');

	let deleteTarget = $state<WorkspaceSummary | null>(null);
	let deleteOpen = $state(false);
	let deleteBusy = $state(false);
	let deleteError = $state('');

	/** A stable layout number per workspace, so placeholder thumbnails differ from each other. */
	function layoutFor(id: string): number {
		let sum = 0;
		for (let i = 0; i < id.length; i++) sum += id.charCodeAt(i);
		return sum % 12;
	}

	function describe(workspace: WorkspaceSummary): string {
		if (workspace.type === 'INFINITE') return 'Canvas';
		return `Comic · ${workspace.pageCount} ${workspace.pageCount === 1 ? 'page' : 'pages'}`;
	}

	function toggleMenu(id: string) {
		menuFor = menuFor === id ? null : id;
	}

	function closeMenu(returnFocus = false) {
		const id = menuFor;
		menuFor = null;
		if (returnFocus && id) document.getElementById(`menu-button-${id}`)?.focus();
	}

	function onWindowClick(event: MouseEvent) {
		if (!menuFor) return;
		const target = event.target;
		if (target instanceof Element && target.closest('[data-card-menu]')) return;
		menuFor = null;
	}

	function onWindowKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && menuFor) {
			event.preventDefault();
			closeMenu(true);
		}
	}

	function startRename(workspace: WorkspaceSummary) {
		menuFor = null;
		renameTarget = workspace;
		renameValue = workspace.name;
		renameError = '';
		renameOpen = true;
	}

	async function submitRename() {
		const target = renameTarget;
		const name = renameValue.trim();
		if (!target || renameBusy) return;
		if (!name) {
			renameError = 'Give the workspace a name.';
			return;
		}
		if (name === target.name) {
			renameOpen = false;
			return;
		}
		renameBusy = true;
		renameError = '';
		try {
			await send(ROUTES.workspace(target.id), { method: 'PATCH', body: { name } });
			await invalidateAll();
			renameOpen = false;
		} catch (error) {
			renameError = errorMessage(error, 'Could not rename the workspace.');
		} finally {
			renameBusy = false;
		}
	}

	async function duplicate(workspace: WorkspaceSummary) {
		menuFor = null;
		if (busyId) return;
		busyId = workspace.id;
		pageError = '';
		try {
			await send(ROUTES.workspaceDuplicate(workspace.id), { method: 'POST' });
			await invalidateAll();
		} catch (error) {
			pageError = errorMessage(error, `Could not duplicate "${workspace.name}".`);
		} finally {
			busyId = null;
		}
	}

	function startDelete(workspace: WorkspaceSummary) {
		menuFor = null;
		deleteTarget = workspace;
		deleteError = '';
		deleteOpen = true;
	}

	async function confirmDelete() {
		const target = deleteTarget;
		if (!target || deleteBusy) return;
		deleteBusy = true;
		deleteError = '';
		try {
			await send(ROUTES.workspace(target.id), { method: 'DELETE' });
			await invalidateAll();
			deleteOpen = false;
		} catch (error) {
			deleteError = errorMessage(error, 'Could not delete the workspace.');
		} finally {
			deleteBusy = false;
		}
	}
</script>

<svelte:head>
	<title>Workspaces · OpenMangaCanvas</title>
</svelte:head>

<svelte:window onclick={onWindowClick} onkeydown={onWindowKeydown} />

<div class="flex flex-wrap items-end justify-between gap-4">
	<div>
		<h1 class="headline text-3xl text-fg sm:text-4xl">Workspaces</h1>
		<p class="mt-2 text-sm text-muted">
			{#if workspaces.length}
				{workspaces.length} {workspaces.length === 1 ? 'workspace' : 'workspaces'}, most recent first.
			{:else}
				Your comics and canvases will be listed here.
			{/if}
		</p>
	</div>
	<div class="flex flex-wrap gap-2">
		<a href="/editor?type=COMIC" data-sveltekit-preload-data="off" class="btn btn-primary">
			<Plus size={16} aria-hidden="true" />
			New comic
		</a>
		<a href="/editor?type=INFINITE" data-sveltekit-preload-data="off" class="btn btn-ghost">
			<InfinityIcon size={16} aria-hidden="true" />
			New canvas
		</a>
	</div>
</div>

{#if pageError}
	<p class="mt-6 rounded-xl border border-red-900 bg-danger-soft px-4 py-3 text-sm text-danger" role="alert">{pageError}</p>
{/if}

{#if workspaces.length === 0}
	<section class="mt-10 overflow-hidden rounded-2xl border border-line bg-surface" aria-labelledby="empty-title">
		<div class="grid items-center gap-8 p-6 sm:p-10 md:grid-cols-[auto_1fr]">
			<div class="flex items-end justify-center gap-3" aria-hidden="true">
				<LayoutThumb layout={1} class="h-auto w-20 -rotate-6 opacity-70" />
				<LayoutThumb layout={8} accent={0} class="h-auto w-28 shadow-[6px_6px_0_0_var(--color-brand)]" />
				<LayoutThumb layout={10} class="h-auto w-20 rotate-6 opacity-70" />
			</div>
			<div>
				<h2 id="empty-title" class="headline text-2xl text-fg sm:text-3xl">Start with one page.</h2>
				<ol class="mt-5 grid gap-3 text-sm leading-relaxed text-muted">
					<li class="flex gap-3">
						<span class="headline w-5 shrink-0 text-base text-brand-text">1</span>
						<span><span class="font-semibold text-fg">New comic</span> opens a blank page in the editor.</span>
					</li>
					<li class="flex gap-3">
						<span class="headline w-5 shrink-0 text-base text-brand-text">2</span>
						<span>Pick one of the twelve layouts to split the page into panels.</span>
					</li>
					<li class="flex gap-3">
						<span class="headline w-5 shrink-0 text-base text-brand-text">3</span>
						<span>Write a story to have the panels drawn and lettered, or fill them in by hand.</span>
					</li>
				</ol>
				<div class="mt-7 flex flex-wrap gap-2">
					<a href="/editor?type=COMIC" data-sveltekit-preload-data="off" class="btn btn-primary">
						<Plus size={16} aria-hidden="true" />
						New comic
					</a>
					<a href="/editor?type=INFINITE" data-sveltekit-preload-data="off" class="btn btn-ghost">New canvas</a>
				</div>
				<p class="mt-4 text-xs text-faint">Work is saved to your account as you go.</p>
			</div>
		</div>
	</section>
{:else}
	{#each groups as group (group.label)}
		<section class="mt-10" aria-labelledby="group-{group.label.replace(/\s+/g, '-')}">
			<h2 id="group-{group.label.replace(/\s+/g, '-')}" class="section-title flex items-center gap-3">
				{group.label}
				<span class="h-px flex-1 bg-line" aria-hidden="true"></span>
			</h2>
			<ul class="mt-4 grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
				{#each group.items as workspace (workspace.id)}
					<li class="group relative flex flex-col rounded-xl border border-line bg-surface transition-colors hover:border-line-strong {busyId === workspace.id ? 'opacity-60' : ''}">
						<a href="/editor/{workspace.id}" class="block rounded-t-xl" aria-label="Open {workspace.name}">
							<div class="flex aspect-[4/5] items-center justify-center overflow-hidden rounded-t-[11px] bg-surface-2">
								{#if workspace.thumbnailUrl}
									<img
										src={workspace.thumbnailUrl}
										alt=""
										loading="lazy"
										decoding="async"
										class="h-full w-full object-cover object-top"
									/>
								{:else if workspace.type === 'INFINITE'}
									<svg viewBox="0 0 120 150" class="h-full w-full" aria-hidden="true" focusable="false">
										<g fill="#3b4952">
											{#each Array.from({ length: 12 }) as _, row (row)}
												{#each Array.from({ length: 10 }) as __, col (col)}
													<circle cx={6 + col * 12} cy={9 + row * 12} r="1.2" />
												{/each}
											{/each}
										</g>
										<rect x="18" y="30" width="44" height="34" fill="#edf3f5" transform="rotate(-5 40 47)" />
										<rect x="56" y="70" width="46" height="40" fill="#0f766e" transform="rotate(4 79 90)" />
										<rect x="26" y="88" width="24" height="20" fill="none" stroke="#edf3f5" stroke-width="2.5" />
									</svg>
								{:else}
									<LayoutThumb layout={layoutFor(workspace.id)} class="h-[82%] w-auto shadow-pop" />
								{/if}
							</div>
						</a>

						<div class="flex items-start gap-1 p-3">
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm font-semibold text-fg" title={workspace.name}>{workspace.name}</p>
								<p class="mt-0.5 truncate text-xs text-muted">{describe(workspace)}</p>
								<p class="mt-0.5 text-xs text-faint">
									Edited <time datetime={workspace.updatedAt}>{relativeTime(workspace.updatedAt)}</time>
								</p>
							</div>

							<div class="relative -mt-1 -mr-1.5" data-card-menu>
								<button
									type="button"
									id="menu-button-{workspace.id}"
									class="btn-icon h-8 w-8"
									aria-label="Actions for {workspace.name}"
									aria-haspopup="true"
									aria-expanded={menuFor === workspace.id}
									aria-controls="menu-{workspace.id}"
									onclick={() => toggleMenu(workspace.id)}
								>
									<EllipsisVertical size={16} aria-hidden="true" />
								</button>
								{#if menuFor === workspace.id}
									<ul
										id="menu-{workspace.id}"
										class="absolute right-0 bottom-full z-20 mb-1 w-44 rounded-xl border border-line bg-surface-2 p-1 shadow-pop"
									>
										<li>
											<a href="/editor/{workspace.id}" class="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-fg hover:bg-surface-3">
												<FolderOpen size={15} aria-hidden="true" class="text-muted" />
												Open
											</a>
										</li>
										<li>
											<button type="button" class="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-fg hover:bg-surface-3" onclick={() => startRename(workspace)}>
												<Pencil size={15} aria-hidden="true" class="text-muted" />
												Rename
											</button>
										</li>
										<li>
											<button type="button" class="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-fg hover:bg-surface-3" onclick={() => duplicate(workspace)}>
												<Copy size={15} aria-hidden="true" class="text-muted" />
												Duplicate
											</button>
										</li>
										<li class="mt-1 border-t border-line pt-1">
											<button type="button" class="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-danger hover:bg-danger-soft" onclick={() => startDelete(workspace)}>
												<Trash2 size={15} aria-hidden="true" />
												Delete
											</button>
										</li>
									</ul>
								{/if}
							</div>
						</div>
					</li>
				{/each}
			</ul>
		</section>
	{/each}
{/if}

<Dialog bind:open={renameOpen} title="Rename workspace" size="sm">
	<form
		id="rename-form"
		onsubmit={(event) => {
			event.preventDefault();
			void submitRename();
		}}
	>
		<label class="label" for="rename-name">Name</label>
		<input
			id="rename-name"
			class="field"
			type="text"
			maxlength="80"
			autocomplete="off"
			bind:value={renameValue}
			aria-invalid={renameError ? 'true' : undefined}
			aria-describedby={renameError ? 'rename-error' : undefined}
		/>
		{#if renameError}
			<p id="rename-error" class="mt-2 text-sm text-danger" role="alert">{renameError}</p>
		{/if}
	</form>
	{#snippet footer()}
		<button type="button" class="btn btn-ghost" onclick={() => (renameOpen = false)} disabled={renameBusy}>Cancel</button>
		<button type="submit" form="rename-form" class="btn btn-primary" disabled={renameBusy}>
			{renameBusy ? 'Saving…' : 'Save name'}
		</button>
	{/snippet}
</Dialog>

<ConfirmDialog
	bind:open={deleteOpen}
	title="Delete this workspace?"
	message={deleteTarget
		? `"${deleteTarget.name}" and everything in it will be deleted. This cannot be undone.`
		: ''}
	confirmLabel="Delete workspace"
	danger
	busy={deleteBusy}
	error={deleteError}
	onconfirm={confirmDelete}
/>
