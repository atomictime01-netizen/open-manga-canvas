import type { ComicPresetsResponse } from '#lib/api/contract.ts';
import { api, readJson, reply, requireUser } from '#lib/server/http.ts';
import { createPreset, listPresets, presetInputSchema } from '#lib/server/library.ts';
import type { RequestHandler } from './$types';

/** GET /api/comic-presets — the built-in presets, then the user's own. */
export const GET: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const body: ComicPresetsResponse = { presets: await listPresets(user.id) };
	return reply(body);
});

/** POST /api/comic-presets `ComicPresetInput` — create one; answers with the new `ComicPreset`. */
export const POST: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const input = await readJson(event, presetInputSchema);
	return reply(await createPreset(user.id, input), 201);
});
