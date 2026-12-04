<script lang="ts">
	import Dialog from './Dialog.svelte';

	interface Props {
		open: boolean;
		title: string;
		message: string;
		confirmLabel?: string;
		/** Red confirm button, for deletions. */
		danger?: boolean;
		busy?: boolean;
		error?: string;
		onconfirm: () => void;
		onclose?: () => void;
	}

	let {
		open = $bindable(false),
		title,
		message,
		confirmLabel = 'Confirm',
		danger = false,
		busy = false,
		error = '',
		onconfirm,
		onclose
	}: Props = $props();
</script>

<Dialog bind:open {title} size="sm" {onclose}>
	<p class="text-sm leading-relaxed text-muted">{message}</p>
	{#if error}
		<p class="mt-3 text-sm text-danger" role="alert">{error}</p>
	{/if}
	{#snippet footer()}
		<button type="button" class="btn btn-ghost" onclick={() => (open = false)} disabled={busy}>Cancel</button>
		<button type="button" class="btn {danger ? 'btn-primary' : 'btn-light'}" onclick={onconfirm} disabled={busy}>
			{busy ? 'Working…' : confirmLabel}
		</button>
	{/snippet}
</Dialog>
