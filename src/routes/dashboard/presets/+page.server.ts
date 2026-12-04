import type { PresetsPageData } from '#lib/api/pages.ts';
import { requirePageUser } from '#lib/server/http.ts';
import { listPresets } from '#lib/server/library.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event): Promise<PresetsPageData> => {
	const user = requirePageUser(event);
	return { presets: await listPresets(user.id) };
};
