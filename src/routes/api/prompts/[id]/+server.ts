import type { OkResponse } from '#lib/api/pages.ts';
import { api, readJson, reply, requireUser } from '#lib/server/http.ts';
import { deletePrompt, getPrompt, promptPatchSchema, updatePrompt } from '#lib/server/library.ts';
import type { RequestHandler } from './$types';

/** GET /api/prompts/{id} */
export const GET: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	return reply(await getPrompt(user.id, event.params.id));
});

const update: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const patch = await readJson(event, promptPatchSchema);
	return reply(await updatePrompt(user.id, event.params.id, patch));
});

/** PUT or PATCH /api/prompts/{id} — change any of name, prompt, negativePrompt. */
export const PUT = update;
export const PATCH = update;

/** DELETE /api/prompts/{id} */
export const DELETE: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	await deletePrompt(user.id, event.params.id);
	const body: OkResponse = { ok: true };
	return reply(body);
});
