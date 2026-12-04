import { error, redirect } from '@sveltejs/kit';
import type { EditorPageData } from '#lib/api/pages.ts';
import { getBalance } from '#lib/server/credits.ts';
import { requirePageUser } from '#lib/server/http.ts';
import { listCharacters, listPresets } from '#lib/server/library.ts';
import { modelsResponse } from '#lib/server/models.ts';
import { createWorkspace, getWorkspace } from '#lib/server/workspaces.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event): Promise<EditorPageData> => {
	const user = requirePageUser(event);
	const { workspaceId } = event.params;

	// /editor or /editor?type=INFINITE: make a new workspace and open it.
	// Link to this with data-sveltekit-preload-data="off", or hovering the link creates one.
	if (!workspaceId) {
		const type = event.url.searchParams.get('type') === 'INFINITE' ? 'INFINITE' : 'COMIC';
		const created = await createWorkspace(user.id, { type });
		redirect(303, `/editor/${created.id}`);
	}

	const workspace = await getWorkspace(user.id, workspaceId);
	if (!workspace) error(404, 'Workspace not found');

	const [balance, presets, characters] = await Promise.all([getBalance(user.id), listPresets(user.id), listCharacters(user.id)]);
	return {
		workspace,
		user,
		credits: { balance, plan: user.plan },
		models: modelsResponse(),
		presets,
		characters
	};
};
