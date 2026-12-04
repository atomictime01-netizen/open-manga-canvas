import type { SavedPromptsResponse } from '#lib/api/contract.ts';
import { api, readJson, reply, requireUser } from '#lib/server/http.ts';
import { createPrompt, listPrompts, promptInputSchema } from '#lib/server/library.ts';
import type { RequestHandler } from './$types';

/** GET /api/prompts — the user's saved prompts, newest first. */
export const GET: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const body: SavedPromptsResponse = { prompts: await listPrompts(user.id) };
	return reply(body);
});

/** POST /api/prompts `SavedPromptInput` — save one; answers with the new `SavedPrompt`. */
export const POST: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const input = await readJson(event, promptInputSchema);
	return reply(await createPrompt(user.id, input), 201);
});
