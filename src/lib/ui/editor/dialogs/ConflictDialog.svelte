<script lang="ts">
	/** Shown when a save is refused because the stored copy is newer than this one (spec 9.2). */
	import { goto } from '$app/navigation';
	import { getEditorSession } from '../session.svelte';
	import Modal from '../shell/Modal.svelte';
	import { errorMessage } from '../shell/util';

	type Choice = 'reload' | 'overwrite' | 'copy';

	const session = getEditorSession();

	let busy = $state<Choice | null>(null);
	let problem = $state('');

	function close(): void {
		if (!busy) session.dialog = null;
	}

	async function resolve(choice: Choice): Promise<void> {
		if (busy) return;
		busy = choice;
		problem = '';
		try {
			const result = await session.saver.resolveConflict(choice);
			session.name = session.saver.name;
			session.dialog = null;
			if (choice === 'reload') session.toast('info', 'Loaded the newer copy.');
			else if (choice === 'overwrite') session.toast('success', 'Saved your version.');
			if (result.redirectTo) await goto(result.redirectTo);
		} catch (err) {
			problem = errorMessage(err, 'That did not work. Check your connection and try again.');
		} finally {
			busy = null;
		}
	}
</script>

<Modal title="A newer copy of this workspace exists" onclose={close} width="max-w-lg" dismissable={!busy}>
	<div class="space-y-3 leading-relaxed text-muted">
		<p>
			This workspace was saved somewhere else after you opened it here, most likely in another tab or on another device. Saving now would
			replace that newer copy, so nothing has been written yet.
		</p>
		<p>Choose which version to keep. Your changes stay on this screen until you decide.</p>
	</div>

	<ul class="mt-4 space-y-2">
		<li class="flex items-center justify-between gap-4 rounded-xl border border-line bg-surface-2 p-3">
			<div class="min-w-0">
				<p class="font-medium text-fg">Reload theirs</p>
				<p class="text-xs text-faint">Open the newer copy. The changes you made here are discarded.</p>
			</div>
			<button type="button" class="btn btn-ghost btn-sm shrink-0" disabled={!!busy} onclick={() => resolve('reload')}>
				{busy === 'reload' ? 'Loading…' : 'Reload theirs'}
			</button>
		</li>
		<li class="flex items-center justify-between gap-4 rounded-xl border border-line bg-surface-2 p-3">
			<div class="min-w-0">
				<p class="font-medium text-fg">Overwrite with mine</p>
				<p class="text-xs text-faint">Replace the newer copy with what is on this screen.</p>
			</div>
			<button type="button" class="btn btn-danger btn-sm shrink-0" disabled={!!busy} onclick={() => resolve('overwrite')}>
				{busy === 'overwrite' ? 'Saving…' : 'Overwrite with mine'}
			</button>
		</li>
		<li class="flex items-center justify-between gap-4 rounded-xl border border-line bg-surface-2 p-3">
			<div class="min-w-0">
				<p class="font-medium text-fg">Save mine as a copy</p>
				<p class="text-xs text-faint">Keep both. This version becomes a new workspace and opens in its place.</p>
			</div>
			<button type="button" class="btn btn-primary btn-sm shrink-0" data-autofocus disabled={!!busy} onclick={() => resolve('copy')}>
				{busy === 'copy' ? 'Copying…' : 'Save as a copy'}
			</button>
		</li>
	</ul>

	{#if problem}
		<p class="mt-3 text-sm text-danger" role="alert">{problem}</p>
	{/if}

	{#snippet footer()}
		<button type="button" class="btn btn-quiet btn-sm" disabled={!!busy} onclick={close}>Decide later</button>
	{/snippet}
</Modal>
