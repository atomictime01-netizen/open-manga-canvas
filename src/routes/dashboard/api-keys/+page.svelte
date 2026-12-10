<script lang="ts">
	import ApiKeysPanel from '#lib/ui/site/ApiKeysPanel.svelte';
</script>

<svelte:head>
	<title>API keys · OpenMangaCanvas</title>
</svelte:head>

<h1 class="headline text-3xl text-fg sm:text-4xl">API keys</h1>
<p class="mt-2 text-sm text-muted">Use your own Replicate, fal.ai, Stability AI, OpenAI or Anthropic account to generate real pictures.</p>

<div class="mt-8 max-w-3xl rounded-2xl border border-line bg-surface p-6">
	<ApiKeysPanel />
</div>
