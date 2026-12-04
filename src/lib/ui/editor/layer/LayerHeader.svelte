<script lang="ts">
	/** The top row of the Layer tab: what kind of layer this is, its name, and lock and visibility. */
	import Eye from 'lucide-svelte/icons/eye';
	import EyeOff from 'lucide-svelte/icons/eye-off';
	import Frame from 'lucide-svelte/icons/frame';
	import ImageIcon from 'lucide-svelte/icons/image';
	import Layers2 from 'lucide-svelte/icons/layers-2';
	import Lock from 'lucide-svelte/icons/lock';
	import LockOpen from 'lucide-svelte/icons/lock-open';
	import Pencil from 'lucide-svelte/icons/pencil';
	import PersonStanding from 'lucide-svelte/icons/person-standing';
	import Type from 'lucide-svelte/icons/type';
	import type { Layer } from '../../../engine/layers';
	import type { LayerType } from '../../../engine/types';
	import IconToggle from '../controls/IconToggle.svelte';
	import type { IconComponent } from '../controls/types';
	import { getEditorSession } from '../session.svelte';

	let { layer }: { layer: Layer } = $props();

	const session = getEditorSession();
	const editor = session.editor;

	const KINDS: Record<LayerType, { icon: IconComponent; label: string }> = {
		TEXT: { icon: Type, label: 'Text' },
		IMAGE: { icon: ImageIcon, label: 'Image' },
		PANEL: { icon: Frame, label: 'Panel' },
		POSE: { icon: PersonStanding, label: 'Pose' },
		SKETCH: { icon: Pencil, label: 'Sketch' },
		GROUP: { icon: Layers2, label: 'Group' }
	};

	const head = $derived(session.read(() => ({ name: layer.name, locked: layer.locked, visible: layer.visible, type: layer.type })));
	const kind = $derived(KINDS[head.type]);

	let draft = $state<string | null>(null);

	function commit(): void {
		if (draft === null) return;
		const next = draft;
		draft = null;
		editor.rename(layer.id, next);
	}
</script>

<div class="flex items-center gap-2 border-b border-line px-3 py-2.5">
	<span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted" title="{kind.label} layer">
		<kind.icon size={16} aria-hidden="true" />
	</span>
	<div class="min-w-0 flex-1">
		<input
			type="text"
			class="h-7 w-full rounded-md border border-transparent bg-transparent px-1.5 text-sm font-semibold text-fg hover:border-line focus:border-brand-hover focus:bg-surface-2 focus:outline-none"
			aria-label="Layer name"
			title="Rename this layer"
			maxlength="80"
			autocomplete="off"
			spellcheck="false"
			value={draft ?? head.name}
			oninput={(e) => (draft = e.currentTarget.value)}
			onblur={commit}
			onkeydown={(e) => {
				if (e.key === 'Enter') e.currentTarget.blur();
				else if (e.key === 'Escape') {
					draft = null;
					e.currentTarget.blur();
				}
			}}
		/>
		<span class="block px-1.5 text-[11px] text-faint">{kind.label} layer</span>
	</div>
	<IconToggle label={head.locked ? 'Unlock layer' : 'Lock layer'} pressed={head.locked} onclick={() => editor.setLocked(layer.id, !head.locked)}>
		{#if head.locked}<Lock size={16} aria-hidden="true" />{:else}<LockOpen size={16} aria-hidden="true" />{/if}
	</IconToggle>
	<IconToggle label={head.visible ? 'Hide layer' : 'Show layer'} pressed={!head.visible} onclick={() => editor.setVisible(layer.id, !head.visible)}>
		{#if head.visible}<Eye size={16} aria-hidden="true" />{:else}<EyeOff size={16} aria-hidden="true" />{/if}
	</IconToggle>
</div>
