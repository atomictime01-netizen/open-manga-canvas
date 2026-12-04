<script lang="ts">
	import { browser } from '$app/env';
	import EditorShell from '#lib/ui/editor/EditorShell.svelte';
	import Logo from '#lib/ui/site/Logo.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>{data.workspace.name} · OpenMangaCanvas</title>
</svelte:head>

<!-- The editor needs a canvas, pointer input and local storage, so it only exists in the browser. -->
{#if browser}
	{#key data.workspace.id}
		<EditorShell {data} />
	{/key}
{:else}
	<div class="fixed inset-0 flex items-center justify-center bg-ink">
		<div class="flex flex-col items-center gap-4">
			<Logo size="h-8" />
			<p class="text-sm text-muted">Opening {data.workspace.name}…</p>
		</div>
	</div>
{/if}
