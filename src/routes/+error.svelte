<script lang="ts">
	import { page } from '$app/state';
	import Logo from '#lib/ui/site/Logo.svelte';
	import { burstPoints } from '#lib/ui/site/shapes.ts';

	const status = $derived(page.status);
	const notFound = $derived(status === 404);
	const heading = $derived(
		notFound
			? 'This page is not in the book.'
			: status === 401 || status === 403
				? 'You cannot open this page.'
				: 'Something went wrong.'
	);
	const detail = $derived(
		notFound
			? 'The address may be mistyped, or the page was moved or deleted.'
			: (page.error?.message ?? 'An unexpected error stopped this page from loading.')
	);

	const burst = burstPoints(160, 100, 150, 92, 14, 0.72);
</script>

<svelte:head>
	<title>{status} · OpenMangaCanvas</title>
</svelte:head>

<div class="omc-backdrop flex min-h-dvh flex-col">
	<header class="relative mx-auto flex w-full max-w-6xl items-center px-4 py-5 sm:px-6">
		<a href="/" class="rounded-md" aria-label="OpenMangaCanvas home">
			<Logo size="h-8" />
		</a>
	</header>

	<main class="relative mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center px-4 pb-24 text-center sm:px-6">
		<svg viewBox="0 0 320 200" class="h-auto w-64 sm:w-80" aria-hidden="true" focusable="false">
			<polygon points={burst} fill="#edf3f5" stroke="#0b0f12" stroke-width="4" stroke-linejoin="miter" />
			<text
				x="160"
				y="124"
				text-anchor="middle"
				font-family="'Bangers', system-ui, sans-serif"
				font-size="72"
				fill="#0f766e">{status}</text
			>
		</svg>

		<h1 class="headline mt-8 text-4xl text-fg sm:text-5xl">{heading}</h1>
		<p class="mt-4 max-w-md text-base leading-relaxed text-muted">{detail}</p>

		<div class="mt-9 flex flex-wrap justify-center gap-3">
			<a href="/" class="btn btn-primary px-6 py-3 text-base">Back to the home page</a>
			<a href="/dashboard" class="btn btn-ghost px-6 py-3 text-base">Open dashboard</a>
		</div>
	</main>
</div>
