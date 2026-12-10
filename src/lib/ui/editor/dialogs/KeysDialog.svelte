<script lang="ts">
	import ApiKeysPanel from '../../site/ApiKeysPanel.svelte';
	import { getEditorSession } from '../session.svelte';
	import Modal from '../shell/Modal.svelte';

	const session = getEditorSession();
</script>

<Modal title="API keys for image generation" onclose={() => (session.dialog = null)} width="max-w-2xl">
	<ApiKeysPanel compact onsaved={() => session.keysChanged()} />
</Modal>
