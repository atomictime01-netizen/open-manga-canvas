import type { StoryResponse } from '#lib/api/contract.ts';
import { api, readJson, reply, requireUser } from '#lib/server/http.ts';
import { readUserKeys } from '#lib/server/providers/keys.ts';
import { planStory, storyRequestSchema, userStoryPlanner } from '#lib/server/story/index.ts';
import type { RequestHandler } from './$types';

/**
 * POST /api/story_gen — `StoryRequest` in, one plan per panel out.
 * With the user's own Anthropic key (BYOK header) Claude plans on their account at no credit cost.
 */
export const POST: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const request = await readJson(event, storyRequestSchema);
	const byok = readUserKeys(event);
	const own = byok && byok.provider !== 'server' ? userStoryPlanner(byok.keys.anthropic) : null;
	const body: StoryResponse = await planStory(user.id, request, own ?? undefined, event.request.signal, { userKey: !!own });
	return reply(body);
});
