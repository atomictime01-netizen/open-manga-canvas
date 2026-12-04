import type { OkResponse } from '#lib/api/pages.ts';
import { api, readJson, reply, requireUser } from '#lib/server/http.ts';
import { deletePreset, getPreset, presetPatchSchema, updatePreset } from '#lib/server/library.ts';
import type { RequestHandler } from './$types';

/** GET /api/comic-presets/{id} — works for built-in presets too. */
export const GET: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	return reply(await getPreset(user.id, event.params.id));
});

const update: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const patch = await readJson(event, presetPatchSchema);
	return reply(await updatePreset(user.id, event.params.id, patch));
});

/** PUT or PATCH /api/comic-presets/{id} — 403 `forbidden` for a built-in preset. */
export const PUT = update;
export const PATCH = update;

/** DELETE /api/comic-presets/{id} — 403 `forbidden` for a built-in preset. */
export const DELETE: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	await deletePreset(user.id, event.params.id);
	const body: OkResponse = { ok: true };
	return reply(body);
});
