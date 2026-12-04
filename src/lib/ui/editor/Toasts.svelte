<script lang="ts">
	import CircleAlert from 'lucide-svelte/icons/circle-alert';
	import CircleCheck from 'lucide-svelte/icons/circle-check';
	import Info from 'lucide-svelte/icons/info';
	import X from 'lucide-svelte/icons/x';
	import { getEditorSession } from './session.svelte';
	import { getShellUi } from './shell/ui.svelte';

	const session = getEditorSession();
	const ui = getShellUi();
</script>

<div
	class="pointer-events-none fixed inset-x-0 z-[300] flex flex-col items-center gap-2 px-4 {ui.narrow ? 'bottom-20' : 'bottom-6'}"
	role="status"
	aria-live="polite"
>
	{#each session.toasts as toast (toast.id)}
		<div
			class="pointer-events-auto flex max-w-md items-start gap-2.5 rounded-xl border bg-surface-2 py-2.5 pr-2 pl-3.5 text-sm text-fg shadow-pop
				{toast.kind === 'error' ? 'border-red-900' : 'border-line-strong'}"
		>
			<span class="mt-0.5 shrink-0 {toast.kind === 'error' ? 'text-danger' : toast.kind === 'success' ? 'text-ok' : 'text-muted'}">
				{#if toast.kind === 'error'}
					<CircleAlert size={16} />
				{:else if toast.kind === 'success'}
					<CircleCheck size={16} />
				{:else}
					<Info size={16} />
				{/if}
			</span>
			<p class="min-w-0 flex-1 break-words">{toast.message}</p>
			<button
				type="button"
				class="-my-1 inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-surface-3 hover:text-fg"
				aria-label="Dismiss message"
				title="Dismiss"
				onclick={() => session.dismissToast(toast.id)}
			>
				<X size={14} />
			</button>
		</div>
	{/each}
</div>
