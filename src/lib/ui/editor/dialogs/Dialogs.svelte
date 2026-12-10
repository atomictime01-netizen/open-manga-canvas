<script lang="ts">
	/** Mounts whichever editor dialog the session asks for. */
	import { getEditorSession } from '../session.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import ConflictDialog from './ConflictDialog.svelte';
	import ExportDialog from './ExportDialog.svelte';
	import HelpDialog from './HelpDialog.svelte';
	import KeysDialog from './KeysDialog.svelte';
	import SettingsDialog from './SettingsDialog.svelte';

	const session = getEditorSession();
</script>

{#if session.dialog === 'export'}
	<ExportDialog />
{:else if session.dialog === 'conflict'}
	<ConflictDialog />
{:else if session.dialog === 'confirm' && session.confirmRequest}
	<ConfirmDialog request={session.confirmRequest} />
{:else if session.dialog === 'help'}
	<HelpDialog />
{:else if session.dialog === 'settings'}
	<SettingsDialog />
{:else if session.dialog === 'keys'}
	<KeysDialog />
{/if}
