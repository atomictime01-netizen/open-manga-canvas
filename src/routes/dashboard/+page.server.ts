import type { DashboardPageData } from '#lib/api/pages.ts';
import { requirePageUser } from '#lib/server/http.ts';
import { listWorkspaces } from '#lib/server/workspaces.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event): Promise<DashboardPageData> => {
	const user = requirePageUser(event);
	return { workspaces: await listWorkspaces(user.id) };
};
