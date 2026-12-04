/**
 * Layout state of the editor shell that several shell components share: whether the screen is
 * narrow (sidebars become bottom drawers) and which drawer is open.
 */
import { getContext, setContext } from 'svelte';
import type { Character } from '../../../engine/types';
import type {
	ComicPreset,
	CreditsResponse,
	ModelsResponse,
	SessionUser,
	WorkspaceRecord
} from '../../../api/contract';

/** What the editor route's server load returns. */
export interface EditorPageData {
	workspace: WorkspaceRecord;
	user?: SessionUser | null;
	credits: number | CreditsResponse | null | undefined;
	models: ModelsResponse;
	presets: ComicPreset[];
	characters: Character[];
}

/** Below this width the sidebars become drawers. */
export const NARROW_QUERY = '(max-width: 639px)';

export type DrawerSide = 'left' | 'right';

const KEY = Symbol('openmangacanvas-shell-ui');

export class ShellUi {
	narrow = $state(false);
	drawer = $state<DrawerSide | null>(null);

	toggleDrawer(side: DrawerSide): void {
		this.drawer = this.drawer === side ? null : side;
	}

	/** Opens the right-hand panel when it lives in a drawer. No effect on wide screens. */
	revealRight(): void {
		if (this.narrow) this.drawer = 'right';
	}
}

export function setShellUi(ui: ShellUi): ShellUi {
	setContext(KEY, ui);
	return ui;
}

export function getShellUi(): ShellUi {
	const ui = getContext<ShellUi | undefined>(KEY);
	if (!ui) throw new Error('Shell UI state is not set. Render this component inside EditorShell.');
	return ui;
}
