import type { StoryResponse } from '#lib/api/contract.ts';
import { api, readJson, reply, requireUser } from '#lib/server/http.ts';
import { planStory, storyRequestSchema } from '#lib/server/story/index.ts';
import type { RequestHandler } from './$types';

/** POST /api/story_gen — `StoryRequest` in, one plan per panel out. */
export const POST: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const request = await readJson(event, storyRequestSchema);
	const body: StoryResponse = await planStory(user.id, request, undefined, event.request.signal);
	return reply(body);
});
