<script lang="ts">
	import ArrowRight from 'lucide-svelte/icons/arrow-right';
	import ComicPageArt from '#lib/ui/site/ComicPageArt.svelte';
	import LayoutThumb from '#lib/ui/site/LayoutThumb.svelte';
	import SiteFooter from '#lib/ui/site/SiteFooter.svelte';
	import SiteNav from '#lib/ui/site/SiteNav.svelte';
	import { PAGE_LAYOUTS, bubblePath, burstPoints, cloudPath, speedLines } from '#lib/ui/site/shapes.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const user = $derived(data.user ?? null);
	const startHref = $derived(user ? '/dashboard' : '/auth');
	const startLabel = $derived(user ? 'Open dashboard' : 'Start creating');

	type Glyph = 'story' | 'layouts' | 'edges' | 'tails' | 'vertical' | 'tools';
	const features: { glyph: Glyph; title: string; body: string; span: string }[] = [
		{
			glyph: 'story',
			title: 'Story to page',
			body: 'Write what happens in plain words. OpenMangaCanvas plans the panels, draws each one and letters the dialogue into bubbles.',
			span: 'md:col-span-4'
		},
		{
			glyph: 'layouts',
			title: 'Twelve page layouts',
			body: 'Start from a splash page, a six-panel grid or a diagonal cut. There are twelve to choose from.',
			span: 'md:col-span-2'
		},
		{
			glyph: 'edges',
			title: 'Edges that keep their gutters',
			body: 'Drag a panel edge and its neighbours follow. The gap between them stays the same width.',
			span: 'md:col-span-2'
		},
		{
			glyph: 'tails',
			title: 'Bubbles with tails you can aim',
			body: 'Grab the tip of a tail and point it at whoever is talking. Speech, thought and shout shapes are built in.',
			span: 'md:col-span-4'
		},
		{
			glyph: 'vertical',
			title: 'Vertical Japanese text',
			body: 'Switch a text box to vertical and it reads top to bottom, the way manga is lettered.',
			span: 'md:col-span-3'
		},
		{
			glyph: 'tools',
			title: 'Image tools on the page',
			body: 'Make variations, repaint a masked area, upscale, remove or replace a background, and apply filters without leaving the editor.',
			span: 'md:col-span-3'
		}
	];

	const steps = [
		{
			n: '01',
			title: 'Pick a layout',
			body: 'Choose one of the twelve page layouts, or draw your own panels. Add pages as the story grows.'
		},
		{
			n: '02',
			title: 'Write the story',
			body: 'Describe the scene. Every panel is drawn and its dialogue is placed in bubbles. Or skip this step and place everything by hand.'
		},
		{
			n: '03',
			title: 'Edit and export',
			body: 'Redraw a panel, repaint part of an image, re-aim a tail. Then export the page, or the whole comic.'
		}
	];
	const formats = ['PNG', 'WebP', 'JPEG', 'ZIP', 'PSD'];

	const facts = [
		{ value: '12', label: 'page layouts' },
		{ value: '5', label: 'export formats' },
		{ value: '縦', label: 'vertical Japanese text' },
		{ value: '∞', label: 'canvas for free-form work' }
	];

	const bubbles = [
		{ label: 'Speech', kind: 'path', d: bubblePath({ cx: 70, cy: 46, rx: 56, ry: 33, tailAngle: 1.95, tailGap: 0.2, tailLength: 24 }) },
		{
			label: 'Wobble',
			kind: 'path',
			d: bubblePath({ cx: 70, cy: 46, rx: 53, ry: 31, tailAngle: 1.2, tailGap: 0.2, tailLength: 22, wobbleAmplitude: 2.4, wobbleFrequency: 14 })
		},
		{ label: 'Thought', kind: 'thought', d: cloudPath(70, 44, 50, 28, 11) },
		{ label: 'Shout', kind: 'burst', d: burstPoints(70, 52, 60, 42, 12, 0.68) },
		{ label: 'Caption', kind: 'box', d: '' },
		{ label: 'Vertical', kind: 'vertical', d: bubblePath({ cx: 70, cy: 46, rx: 28, ry: 40, tailAngle: 2.2, tailGap: 0.22, tailLength: 16 }) }
	] as const;

	const faqs = [
		{
			q: 'What is OpenMangaCanvas?',
			a: 'A comic and manga page editor that runs in the browser. You get a page of panels, speech bubbles and text, tools for drawing and fixing the art in each panel, and export when the page is done. It is open source under the MIT licence, so you can run your own copy and change it.'
		},
		{
			q: 'Do I have to generate the art?',
			a: 'No. You can write a story and have every panel drawn and lettered, or you can work by hand: set the panels, place the images, add the bubbles and aim the tails yourself. Most pages end up as a mix of both.'
		},
		{
			q: 'What are credits for?',
			a: 'Credits pay for the work the server does: planning a story, drawing a panel, and image tools such as repainting or upscaling. Laying out panels, lettering and exporting happen in your browser and cost nothing. New accounts start with some free credits; the pricing page has the numbers.'
		},
		{
			q: 'How do I sign in?',
			a: 'With your email address. We send a six-digit code and you type it in. There is no password to remember.'
		},
		{
			q: 'Which formats can I export?',
			a: 'PNG, WebP and JPEG for a single page, a ZIP with every page of a comic, and a PSD with a layer per panel if you want to finish the page in another program.'
		},
		{
			q: 'What works in this build, and what does not?',
			a: 'The editor, the dashboard and export work. Payments are not connected, so plans and credit packs cannot be bought yet. If no image service is connected to the server, panels are filled with placeholder art instead of real drawings. In local development the sign-in code is shown on screen instead of being emailed.'
		}
	];

	const closingLines = speedLines(600, 170, 150, 900, 56, 1.1);
</script>

<svelte:head>
	<title>OpenMangaCanvas: comic and manga page editor</title>
	<meta
		name="description"
		content="Pick a page layout, write the story, and get panels that are drawn and lettered. Then edit every edge, bubble and tail by hand and export the page."
	/>
</svelte:head>

{#snippet glyphArt(glyph: Glyph)}
	<svg viewBox="0 0 56 56" class="h-14 w-14 shrink-0" aria-hidden="true" focusable="false">
		{#if glyph === 'story'}
			<g fill="none" stroke="#edf3f5" stroke-width="2.5" stroke-linecap="round">
				<path d="M4 12 H22 M4 21 H18 M4 30 H22 M4 39 H14" />
			</g>
			<path d="M25 26 h5 m-2.5 -3 l3 3 l-3 3" fill="none" stroke="#2dd4bf" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
			<rect x="35" y="6" width="17" height="44" fill="#edf3f5" />
			<rect x="37.500" y="8.500" width="12" height="12" fill="#0b0f12" />
			<rect x="37.500" y="23" width="12" height="10" fill="#0f766e" />
			<rect x="37.500" y="35.500" width="12" height="12" fill="#0b0f12" />
		{:else if glyph === 'layouts'}
			<rect x="8" y="4" width="40" height="48" fill="#edf3f5" />
			<polygon points="12,8 44,8 44,22 12,27" fill="#0b0f12" />
			<polygon points="12,30 26.500,27.800 26.500,48 12,48" fill="#0f766e" />
			<polygon points="29.500,27.300 44,25 44,48 29.500,48" fill="#0b0f12" />
		{:else if glyph === 'edges'}
			<rect x="4" y="10" width="20" height="36" fill="none" stroke="#edf3f5" stroke-width="2.500" />
			<rect x="32" y="10" width="20" height="36" fill="none" stroke="#edf3f5" stroke-width="2.500" />
			<path d="M28 6 V50" stroke="#2dd4bf" stroke-width="2.500" stroke-dasharray="3 4" stroke-linecap="round" />
			<path d="M20 28 h16 M23 24.500 l-3.500 3.500 l3.500 3.500 M33 24.500 l3.500 3.500 l-3.500 3.500" fill="none" stroke="#2dd4bf" stroke-width="2.500" stroke-linecap="round" stroke-linejoin="round" />
		{:else if glyph === 'tails'}
			<path d={bubblePath({ cx: 28, cy: 22, rx: 23, ry: 15, tailAngle: 2.1, tailGap: 0.26, tailLength: 15 })} fill="#edf3f5" />
			<path d="M18 19 H38 M21 26 H35" stroke="#0b0f12" stroke-width="2.500" stroke-linecap="round" />
			<circle cx="10.500" cy="48" r="4.500" fill="#0f766e" stroke="#edf3f5" stroke-width="2" />
		{:else if glyph === 'vertical'}
			<rect x="10" y="4" width="36" height="48" rx="2" fill="none" stroke="#edf3f5" stroke-width="2.500" />
			<g stroke="#edf3f5" stroke-width="2.500" stroke-linecap="round">
				<path d="M37 12 V44 M28 12 V36" />
			</g>
			<path d="M19 12 V28" stroke="#2dd4bf" stroke-width="2.500" stroke-linecap="round" />
		{:else}
			<rect x="5" y="9" width="46" height="38" fill="none" stroke="#edf3f5" stroke-width="2.500" />
			<path d="M5 39 L19 26 L29 35 L37 28 L51 41" fill="none" stroke="#edf3f5" stroke-width="2.500" stroke-linejoin="round" />
			<circle cx="38" cy="20" r="8.500" fill="#0f766e" opacity="0.9" />
			<circle cx="38" cy="20" r="8.500" fill="none" stroke="#2dd4bf" stroke-width="2" stroke-dasharray="3 3" />
		{/if}
	</svg>
{/snippet}

<div class="min-h-dvh bg-ink">
	<a
		href="#main"
		class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-black"
	>
		Skip to content
	</a>
	<SiteNav {user} />

	<main id="main">
		<!-- Hero -->
		<section class="omc-backdrop overflow-hidden border-b border-line">
			<div class="relative mx-auto grid max-w-6xl items-center gap-12 px-4 pt-12 pb-16 sm:px-6 sm:pt-16 lg:min-h-[calc(100dvh-8.5rem)] lg:grid-cols-[1.05fr_0.95fr] lg:gap-12 lg:py-16">
				<div>
					<p class="eyebrow">Open-source comic and manga page editor</p>
					<h1 class="headline mt-4 text-5xl text-fg sm:text-6xl lg:text-[4.5rem]">
						Write the story,<br />
						<span class="text-muted">get the page</span>
					</h1>
					<p class="mt-6 max-w-xl text-lg leading-relaxed text-muted">
						Pick a layout and describe what happens. Every panel is drawn and lettered. Then move anything by
						hand: panel edges, bubbles, tails, text.
					</p>
					<div class="mt-9 flex flex-wrap items-center gap-3">
						<a href={startHref} class="btn btn-primary px-6 py-3 text-base">
							{startLabel}
							<ArrowRight size={18} aria-hidden="true" />
						</a>
						<a href="#how-it-works" class="btn btn-ghost px-6 py-3 text-base">See how it works</a>
					</div>
					{#if !user}
						<p class="mt-5 text-sm text-faint">Sign in with a code sent to your email. No password.</p>
					{/if}
				</div>

				<div class="relative mx-auto w-full max-w-md lg:max-w-none">
					<ComicPageArt class="h-auto w-full drop-shadow-[0_24px_48px_rgb(0_0_0/0.5)]" />
				</div>
			</div>

			<!-- Fact strip -->
			<div class="relative border-t border-line">
				<ul class="mx-auto grid max-w-6xl grid-cols-2 px-4 sm:px-6 lg:grid-cols-4">
					{#each facts as fact, i (fact.label)}
						<li
							class="flex items-center gap-4 py-5 {i % 2 === 1 ? 'border-l border-line pl-5' : ''} {i >= 2
								? 'border-t border-line lg:border-t-0'
								: ''} {i === 2 ? 'lg:border-l lg:pl-5' : ''}"
						>
							<span class="w-12 shrink-0 text-center text-3xl font-medium text-fg tabular-nums">{fact.value}</span>
							<span class="text-sm leading-snug text-muted">{fact.label}</span>
						</li>
					{/each}
				</ul>
			</div>
		</section>

		<!-- Features -->
		<section id="features" class="scroll-mt-20 py-20 sm:py-28">
			<div class="mx-auto max-w-6xl px-4 sm:px-6">
				<p class="eyebrow">Features</p>
				<h2 class="headline mt-3 max-w-3xl text-4xl text-fg sm:text-5xl">
					Everything on the page is yours to move
				</h2>
				<p class="mt-5 max-w-2xl text-base leading-relaxed text-muted">
					Generation gets you a first draft. The editor is where the page becomes yours.
				</p>

				<!-- Laid out like a manga page: paper, gutters, panels -->
				<div class="mt-12 bg-fg p-2 sm:p-3">
					<ul class="grid gap-2 sm:gap-3 md:grid-cols-6">
						{#each features as feature (feature.title)}
							<li class="flex flex-col gap-5 bg-ink p-6 sm:flex-row sm:items-start sm:p-7 {feature.span}">
								{@render glyphArt(feature.glyph)}
								<div>
									<h3 class="text-lg font-semibold text-fg">{feature.title}</h3>
									<p class="mt-2 text-sm leading-relaxed text-muted">{feature.body}</p>
								</div>
							</li>
						{/each}
					</ul>
				</div>
			</div>
		</section>

		<!-- How it works -->
		<section id="how-it-works" class="scroll-mt-20 border-y border-line bg-surface py-20 sm:py-28">
			<div class="mx-auto max-w-6xl px-4 sm:px-6">
				<p class="eyebrow">How it works</p>
				<h2 class="headline mt-3 max-w-3xl text-4xl text-fg sm:text-5xl">
					Three steps to a finished page
				</h2>

				<ol class="mt-12 grid gap-6 lg:grid-cols-3">
					{#each steps as step, i (step.n)}
						<li class="flex flex-col rounded-2xl border border-line bg-ink p-6 sm:p-7">
							<p class="font-mono text-sm text-faint tabular-nums" aria-hidden="true">{step.n}</p>
							<h3 class="mt-3 text-xl font-semibold text-fg">{step.title}</h3>
							<p class="mt-2 text-sm leading-relaxed text-muted">{step.body}</p>

							<div class="mt-auto pt-7">
								{#if i === 0}
									<div class="flex items-end gap-3" aria-hidden="true">
										<LayoutThumb layout={2} class="h-auto w-16 opacity-60" />
										<LayoutThumb layout={8} accent={0} class="h-auto w-20 ring-2 ring-brand-hover ring-offset-2 ring-offset-ink" />
										<LayoutThumb layout={5} class="h-auto w-16 opacity-60" />
									</div>
								{:else if i === 1}
									<div class="rounded-lg border border-line bg-surface-2 p-3 text-sm leading-relaxed text-fg" aria-hidden="true">
										<p class="text-xs font-medium text-faint">Story</p>
										<p class="mt-1">
											Midnight. Aiko is still inking. Her editor calls: the pages are due at nine.<span
												class="ml-0.5 inline-block h-4 w-0.5 translate-y-0.5 bg-brand-hover"
											></span>
										</p>
									</div>
								{:else}
									<ul class="flex flex-wrap gap-2" aria-label="Export formats">
										{#each formats as format (format)}
											<li class="rounded-md border-2 border-fg px-2.5 py-1 text-xs font-bold tracking-wide text-fg">
												{format}
											</li>
										{/each}
									</ul>
								{/if}
							</div>
						</li>
					{/each}
				</ol>
			</div>
		</section>

		<!-- Layouts and bubbles -->
		<section id="styles" class="scroll-mt-20 py-20 sm:py-28">
			<div class="mx-auto max-w-6xl px-4 sm:px-6">
				<p class="eyebrow">Layouts and bubbles</p>
				<h2 class="headline mt-3 max-w-3xl text-4xl text-fg sm:text-5xl">
					Twelve layouts and a bubble for every line
				</h2>

				<h3 class="mt-12 text-sm font-semibold text-fg">Page layouts</h3>
				<ul class="mt-4 grid grid-cols-4 gap-3 sm:grid-cols-6 lg:grid-cols-12">
					{#each PAGE_LAYOUTS as layout (layout.id)}
						<li>
							<LayoutThumb layout={layout.id} accent={layout.id % 3 === 1 ? 0 : -1} class="h-auto w-full" />
							<p class="mt-2 text-center text-xs text-faint tabular-nums">
								<span class="sr-only">{layout.name}, layout </span>{String(layout.id + 1).padStart(2, '0')}
							</p>
						</li>
					{/each}
				</ul>

				<h3 class="mt-14 text-sm font-semibold text-fg">Bubble shapes</h3>
				<ul class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
					{#each bubbles as bubble (bubble.label)}
						<li class="rounded-xl border border-line bg-surface p-3">
							<svg viewBox="0 0 140 104" class="h-auto w-full" aria-hidden="true" focusable="false">
								{#if bubble.kind === 'path'}
									<path d={bubble.d} fill="#edf3f5" />
									<path d="M42 40 H98 M50 52 H90" stroke="#0b0f12" stroke-width="4" stroke-linecap="round" />
								{:else if bubble.kind === 'thought'}
									<path d={bubble.d} fill="#edf3f5" />
									<circle cx="34" cy="88" r="6.500" fill="#edf3f5" />
									<circle cx="20" cy="98" r="3.500" fill="#edf3f5" />
									<path d="M46 38 H94 M54 50 H86" stroke="#0b0f12" stroke-width="4" stroke-linecap="round" />
								{:else if bubble.kind === 'burst'}
									<polygon points={bubble.d} fill="#0f766e" />
									<path d="M48 46 H92 M56 58 H84" stroke="#fff" stroke-width="4" stroke-linecap="round" />
								{:else if bubble.kind === 'box'}
									<rect x="14" y="20" width="112" height="56" rx="3" fill="#edf3f5" />
									<path d="M28 38 H112 M28 50 H112 M28 62 H80" stroke="#0b0f12" stroke-width="4" stroke-linecap="round" />
								{:else}
									<path d={bubble.d} fill="#edf3f5" />
									<path d="M78 22 V68 M62 22 V54" stroke="#0b0f12" stroke-width="4" stroke-linecap="round" />
								{/if}
							</svg>
							<p class="mt-1 text-center text-xs font-medium text-muted">{bubble.label}</p>
						</li>
					{/each}
				</ul>

				<div class="mt-14 grid items-center gap-6 rounded-2xl border border-line bg-surface p-6 sm:grid-cols-[auto_1fr_auto] sm:p-8">
					<svg viewBox="0 0 96 72" class="h-[4.5rem] w-24" aria-hidden="true" focusable="false">
						<g fill="#3b4952">
							{#each Array.from({ length: 6 }) as _, row (row)}
								{#each Array.from({ length: 8 }) as __, col (col)}
									<circle cx={6 + col * 12} cy={6 + row * 12} r="1.300" />
								{/each}
							{/each}
						</g>
						<rect x="8" y="10" width="34" height="26" fill="#edf3f5" transform="rotate(-6 25 23)" />
						<rect x="48" y="30" width="38" height="30" fill="#0f766e" transform="rotate(5 67 45)" />
						<rect x="22" y="44" width="20" height="16" fill="none" stroke="#edf3f5" stroke-width="2.500" />
					</svg>
					<div>
						<h3 class="text-lg font-semibold text-fg">Not making pages? Open an infinite canvas.</h3>
						<p class="mt-1.5 text-sm leading-relaxed text-muted">
							A second kind of workspace with no page edge, for free-form work that does not fit a comic page.
						</p>
					</div>
					<a href={user ? '/editor?type=INFINITE' : '/auth'} data-sveltekit-preload-data="off" class="btn btn-ghost">
						{user ? 'New canvas' : 'Try it'}
					</a>
				</div>
			</div>
		</section>

		<!-- FAQ -->
		<section id="faq" class="scroll-mt-20 border-t border-line bg-surface py-20 sm:py-28">
			<div class="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 lg:grid-cols-[0.8fr_1.2fr]">
				<div>
					<p class="eyebrow">FAQ</p>
					<h2 class="headline mt-3 text-4xl text-fg sm:text-5xl">
						Straight answers
					</h2>
					<p class="mt-5 max-w-sm text-base leading-relaxed text-muted">
						Including the parts that are not finished yet.
					</p>
				</div>
				<div class="grid gap-3">
					{#each faqs as faq (faq.q)}
						<details class="group rounded-xl border border-line bg-ink open:border-line-strong">
							<summary
								class="flex cursor-pointer list-none items-center justify-between gap-4 rounded-xl px-5 py-4 text-base font-semibold text-fg [&::-webkit-details-marker]:hidden"
							>
								{faq.q}
								<svg viewBox="0 0 16 16" class="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-45" aria-hidden="true">
									<path d="M8 2 V14 M2 8 H14" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
								</svg>
							</summary>
							<p class="px-5 pb-5 text-sm leading-relaxed text-muted">{faq.a}</p>
						</details>
					{/each}
				</div>
			</div>
		</section>

		<!-- Closing call to action -->
		<section class="relative overflow-hidden border-t border-line bg-surface">
			<svg
				viewBox="0 0 1200 340"
				preserveAspectRatio="xMidYMid slice"
				class="absolute inset-0 h-full w-full opacity-[0.06]"
				aria-hidden="true"
				focusable="false"
			>
				{#each closingLines as points, i (i)}
					<polygon {points} fill="#edf3f5" />
				{/each}
			</svg>
			<div class="relative mx-auto max-w-4xl px-4 py-20 text-center sm:px-6 sm:py-24">
				<h2 class="headline text-4xl text-fg sm:text-6xl">Page one starts with a sentence</h2>
				<p class="mx-auto mt-5 max-w-xl text-lg leading-relaxed text-muted">
					Open a comic, pick a layout and write what happens first.
				</p>
				<div class="mt-9 flex flex-wrap justify-center gap-3">
					<a href={startHref} class="btn btn-primary px-6 py-3 text-base">
						{startLabel}
						<ArrowRight size={18} aria-hidden="true" />
					</a>
					<a href="/pricing" class="btn btn-ghost px-6 py-3 text-base">
						See pricing
					</a>
				</div>
			</div>
		</section>
	</main>

	<SiteFooter {user} />
</div>
