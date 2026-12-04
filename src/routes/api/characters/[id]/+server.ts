import type { OkResponse } from '#lib/api/pages.ts';
import { api, readJson, reply, requireUser } from '#lib/server/http.ts';
import { characterPatchSchema, deleteCharacter, getCharacter, updateCharacter } from '#lib/server/library.ts';
import type { RequestHandler } from './$types';

/** GET /api/characters/{id} */
export const GET: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	return reply(await getCharacter(user.id, event.params.id));
});

const update: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const patch = await readJson(event, characterPatchSchema);
	return reply(await updateCharacter(user.id, event.params.id, patch));
});

/** PUT or PATCH /api/characters/{id} — change any of name, description, imageIds. */
export const PUT = update;
export const PATCH = update;

/** DELETE /api/characters/{id} */
export const DELETE: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	await deleteCharacter(user.id, event.params.id);
	const body: OkResponse = { ok: true };
	return reply(body);
});
