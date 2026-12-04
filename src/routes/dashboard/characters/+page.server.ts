import type { CharactersPageData } from '#lib/api/pages.ts';
import { requirePageUser } from '#lib/server/http.ts';
import { listCharacters } from '#lib/server/library.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event): Promise<CharactersPageData> => {
	const user = requirePageUser(event);
	return { characters: await listCharacters(user.id) };
};
