<script lang="ts">
	import { getEditorSession, type ConfirmRequest } from '../session.svelte';
	import Modal from '../shell/Modal.svelte';

	let { request }: { request: ConfirmRequest } = $props();

	const session = getEditorSession();

	function close(): void {
		session.dialog = null;
		session.confirmRequest = null;
	}

	function accept(): void {
		const run = request.onConfirm;
		close();
		run();
	}
</script>

<Modal title={request.title} onclose={close} width="max-w-sm">
	<p class="text-sm leading-relaxed text-muted">{request.message}</p>
	{#snippet footer()}
		<button type="button" class="btn btn-ghost btn-sm" data-autofocus onclick={close}>Cancel</button>
		<button type="button" class="btn btn-sm {request.danger ? 'btn-danger' : 'btn-primary'}" onclick={accept}>
			{request.confirmLabel}
		</button>
	{/snippet}
</Modal>
