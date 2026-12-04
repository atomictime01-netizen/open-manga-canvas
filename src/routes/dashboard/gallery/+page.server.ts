import type { GalleryPageData } from '#lib/api/pages.ts';
import { requirePageUser } from '#lib/server/http.ts';
import { listGallery } from '#lib/server/images.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event): Promise<GalleryPageData> => {
	const user = requirePageUser(event);
	return listGallery(user.id, null);
};
