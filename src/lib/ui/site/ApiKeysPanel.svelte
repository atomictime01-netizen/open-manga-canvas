<script lang="ts">
	/**
	 * The user's own API keys: one field per service, a test button, where the keys are kept, and a
	 * live table of which service will draw each workflow. Used on the dashboard and in the editor.
	 */
	import { onMount } from 'svelte';
	import Check from 'lucide-svelte/icons/check';
	import ExternalLink from 'lucide-svelte/icons/external-link';
	import Eye from 'lucide-svelte/icons/eye';
	import EyeOff from 'lucide-svelte/icons/eye-off';
	import Info from 'lucide-svelte/icons/info';
	import TriangleAlert from 'lucide-svelte/icons/triangle-alert';
	import { api } from '../../api/client';
	import { clearKeys, loadKeys, saveKeys, type StoredKeys } from '../../api/byok';
	import {
		IMAGE_PROVIDER_IDS,
		KEY_PATTERN,
		SERVICES,
		WORKFLOWS,
		providerName,
		routeFor,
		serviceInfo,
		type ProviderChoice,
		type ProviderStatusResponse,
		type ServiceId
	} from '../../api/providers';

	interface Props {
		/** Called after the keys are saved or cleared. */
		onsaved?: () => void;
		/** Tighter layout for the editor dialog. */
		compact?: boolean;
	}

	let { onsaved, compact = false }: Props = $props();
	const uid = $props.id();

	const initial = loadKeys();
	let draft = $state<StoredKeys>({ provider: initial.provider, remember: initial.remember, keys: { ...initial.keys } });
	let shown = $state<Partial<Record<ServiceId, boolean>>>({});
	let checks = $state<Partial<Record<ServiceId, { busy: boolean; ok?: boolean; message?: string }>>>({});
	let status = $state<ProviderStatusResponse | null>(null);
	let statusError = $state('');
	let savedNote = $state('');

	onMount(async () => {
		try {
			status = await api.providerStatus();
		} catch (error) {
			statusError = error instanceof Error ? error.message : 'Could not read the server settings.';
		}
	});

	const snapshot = (k: StoredKeys) => JSON.stringify({ provider: k.provider, remember: k.remember, keys: cleanKeys(k.keys) });
	let saved = $state(snapshot(initial));
	const dirty = $derived(snapshot(draft) !== saved);

	function cleanKeys(keys: StoredKeys['keys']): StoredKeys['keys'] {
		const out: StoredKeys['keys'] = {};
		for (const [id, key] of Object.entries(keys)) if (key?.trim()) out[id as ServiceId] = key.trim();
		return out;
	}

	function warning(id: ServiceId, key: string | undefined): string {
		const value = key?.trim();
		if (!value) return '';
		if (!KEY_PATTERN.test(value)) return 'Keys have no spaces and are at least 8 characters.';
		const prefix = serviceInfo(id).keyPrefix;
		if (prefix && !value.startsWith(prefix)) return `${serviceInfo(id).name} keys usually start with "${prefix}".`;
		if (id === 'openai' && value.startsWith('sk-ant-')) return 'This looks like an Anthropic key.';
		return '';
	}

	function save(): void {
		saveKeys({ provider: draft.provider, remember: draft.remember, keys: cleanKeys(draft.keys) });
		saved = snapshot(draft);
		savedNote = draft.remember ? 'Saved in this browser.' : 'Saved for this tab. They are forgotten when it closes.';
		onsaved?.();
	}

	function clearAll(): void {
		clearKeys();
		draft = { provider: 'auto', remember: false, keys: {} };
		checks = {};
		saved = snapshot(draft);
		savedNote = 'All keys removed from this browser.';
		onsaved?.();
	}

	async function test(id: ServiceId): Promise<void> {
		// The check reads the saved keys, so save first.
		if (dirty) save();
		checks[id] = { busy: true };
		try {
			const reply = await api.checkProviderKey(id);
			checks[id] = { busy: false, ok: reply.ok, message: reply.message };
		} catch (error) {
			checks[id] = { busy: false, ok: false, message: error instanceof Error ? error.message : 'The check failed.' };
		}
	}

	const routes = $derived.by(() => {
		if (!status) return [];
		const byok = { provider: draft.provider, keys: cleanKeys(draft.keys) };
		return WORKFLOWS.map((w) => {
			const route = routeFor(w.id, byok, status!);
			if ('error' in route) return { ...w, error: route.error, who: '', billing: 'none' as const, note: undefined };
			const cloud = (IMAGE_PROVIDER_IDS as string[]).includes(route.provider);
			const note = cloud ? serviceInfo(route.provider as ServiceId).notes?.[w.id] : undefined;
			return { ...w, error: '', who: providerName(route.provider), billing: route.billing, note };
		});
	});

	const serverLine = $derived.by(() => {
		if (!status) return '';
		const d = status.serverDefault;
		if (d === 'placeholder') return 'Without your own key this server draws placeholder storyboard pictures. It is a prototype: no real images are generated on it.';
		if (d === 'http') return 'Without your own key this server sends jobs to its own image service and charges in-app credits.';
		return `Without your own key this server draws with ${providerName(d)} and charges in-app credits.`;
	});

	const choices: { id: ProviderChoice; label: string }[] = [
		{ id: 'auto', label: 'Automatic: the best service I have a key for' },
		...IMAGE_PROVIDER_IDS.map((id) => ({ id: id as ProviderChoice, label: `Prefer ${serviceInfo(id).name}` })),
		{ id: 'server', label: "Ignore my keys and use the server's service" }
	];
</script>

<div class="space-y-6 {compact ? 'text-sm' : ''}">
	<div class="flex gap-3 rounded-lg border border-line bg-surface-2 p-3 text-sm text-muted">
		<Info size={18} class="mt-0.5 shrink-0 text-faint" />
		<div class="space-y-1">
			<p>
				Add your own key to generate real images. The service bills you directly, so these jobs use no in-app credits.
			</p>
			<p>
				Keys stay in this browser. They are sent to this server with each generation request, passed on to the service for that
				request only, and never stored or logged on the server.
			</p>
			{#if serverLine}<p class="text-fg">{serverLine}</p>{/if}
			{#if status && !status.userKeysAllowed}
				<p class="flex items-center gap-1.5 text-warn"><TriangleAlert size={14} /> The operator of this server has turned off personal keys. Keys you add here are not used.</p>
			{/if}
			{#if statusError}<p class="text-danger">{statusError}</p>{/if}
		</div>
	</div>

	<section class="space-y-4">
		{#each SERVICES as service (service.id)}
			{@const key = draft.keys[service.id] ?? ''}
			{@const warn = warning(service.id, key)}
			{@const check = checks[service.id]}
			<div class="rounded-lg border border-line p-3">
				<div class="flex flex-wrap items-baseline justify-between gap-2">
					<label class="font-semibold text-fg" for="{uid}-{service.id}">{service.name}</label>
					<a class="inline-flex items-center gap-1 text-xs text-brand-text hover:underline" href={service.keyUrl} target="_blank" rel="noopener noreferrer">
						Get a key <ExternalLink size={12} />
					</a>
				</div>
				<p class="mt-0.5 text-xs text-faint">{service.billing}</p>
				<div class="mt-2 flex gap-2">
					<div class="relative min-w-0 flex-1">
						<input
							id="{uid}-{service.id}"
							class="field pr-9 font-mono"
							type={shown[service.id] ? 'text' : 'password'}
							autocomplete="off"
							spellcheck="false"
							placeholder={service.keyHint}
							value={key}
							oninput={(e) => {
								draft.keys[service.id] = e.currentTarget.value;
								checks[service.id] = undefined;
								savedNote = '';
							}}
						/>
						<button
							type="button"
							class="absolute top-1/2 right-1 -translate-y-1/2 rounded p-1 text-faint hover:text-fg"
							aria-label={shown[service.id] ? 'Hide key' : 'Show key'}
							title={shown[service.id] ? 'Hide key' : 'Show key'}
							onclick={() => (shown[service.id] = !shown[service.id])}
						>
							{#if shown[service.id]}<EyeOff size={15} />{:else}<Eye size={15} />{/if}
						</button>
					</div>
					<button type="button" class="btn btn-ghost btn-sm" disabled={!key.trim() || !!warn && !KEY_PATTERN.test(key.trim()) || check?.busy} onclick={() => test(service.id)}>
						{check?.busy ? 'Testing…' : 'Test'}
					</button>
				</div>
				<p class="mt-1 text-xs text-faint">Server setting: <code>{service.envVar}</code></p>
				{#if warn}<p class="mt-1 text-xs text-warn">{warn}</p>{/if}
				{#if check && !check.busy && check.message}
					<p class="mt-1 flex items-start gap-1 text-xs {check.ok ? 'text-ok' : 'text-danger'}">
						{#if check.ok}<Check size={14} class="shrink-0" />{:else}<TriangleAlert size={14} class="shrink-0" />{/if}
						{check.message}
					</p>
				{/if}
				{#if service.workflows.length}
					<div class="mt-2 flex flex-wrap gap-1">
						{#each WORKFLOWS.filter((w) => service.workflows.includes(w.id)) as w (w.id)}
							<span class="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted" title={service.notes?.[w.id] ?? w.hint}>
								{w.label}{service.notes?.[w.id] ? '*' : ''}
							</span>
						{/each}
					</div>
				{/if}
			</div>
		{/each}
	</section>

	<section class="space-y-3">
		<div>
			<label class="label" for="{uid}-provider">Which service draws</label>
			<select id="{uid}-provider" class="field" value={draft.provider} onchange={(e) => (draft.provider = e.currentTarget.value as ProviderChoice)}>
				{#each choices as c (c.id)}
					<option value={c.id}>{c.label}</option>
				{/each}
			</select>
			<p class="mt-1 text-xs text-faint">When the preferred service cannot do a job, your other keys are tried in turn.</p>
		</div>
		<label class="flex items-start gap-2 text-sm">
			<input type="checkbox" class="mt-1" checked={draft.remember} onchange={(e) => (draft.remember = e.currentTarget.checked)} />
			<span>
				Remember the keys on this device
				<span class="block text-xs text-faint">Off: the keys are forgotten when this tab closes. Leave it off on a shared computer.</span>
			</span>
		</label>
	</section>

	{#if routes.length}
		<section>
			<h3 class="label">Who draws each workflow</h3>
			<div class="overflow-hidden rounded-lg border border-line">
				<table class="w-full text-left text-xs">
					<tbody>
						{#each routes as r (r.id)}
							<tr class="border-b border-line last:border-0">
								<td class="px-3 py-1.5 text-fg" title={r.hint}>{r.label}</td>
								<td class="px-3 py-1.5">
									{#if r.error}
										<span class="text-danger">{r.error}</span>
									{:else}
										<span class="text-fg">{r.who}</span>
										<span class="text-faint">
											{r.billing === 'user' ? '· your key' : r.billing === 'server' ? '· in-app credits' : '· free, not real images'}
										</span>
										{#if r.note}<span class="block text-faint">{r.note}</span>{/if}
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="mt-1 text-xs text-faint">Based on the keys above, before you save.</p>
		</section>
	{/if}

	<div class="flex flex-wrap items-center justify-end gap-2">
		{#if savedNote}<span class="mr-auto text-xs text-ok">{savedNote}</span>{/if}
		<button type="button" class="btn btn-ghost btn-sm" onclick={clearAll}>Remove all keys</button>
		<button type="button" class="btn btn-primary btn-sm" disabled={!dirty} onclick={save}>Save keys</button>
	</div>
</div>
