import type { CharactersResponse } from '#lib/api/contract.ts';
import { api, readJson, reply, requireUser } from '#lib/server/http.ts';
import { characterInputSchema, createCharacter, listCharacters } from '#lib/server/library.ts';
import type { RequestHandler } from './$types';

/** GET /api/characters — the user's characters, oldest first. */
export const GET: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const body: CharactersResponse = { characters: await listCharacters(user.id) };
	return reply(body);
});

/** POST /api/characters `CharacterInput` — create one; answers with the new `Character`. */
export const POST: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const input = await readJson(event, characterInputSchema);
	return reply(await createCharacter(user.id, input), 201);
});
