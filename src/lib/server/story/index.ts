/**
 * Story-to-page planning: checks the request, charges the planning fee, runs the planner.
 */
import { z } from 'zod';
import type { StoryRequest, StoryResponse } from '../../api/contract';
import { debitCredits, refundDebit, settleDebit } from '../credits';
import { fail } from '../errors';
import { FIXED_COSTS } from '../models';
import { moderate } from '../moderation';
import { llmPlannerFromEnv } from './llm';
import { localPlanner } from './local';
import type { StoryPlanner } from './types';

export type { StoryPlanner } from './types';
export { localPlanner, planStoryLocally } from './local';

/** Most panels planned in one request. A page with more gets a plan for its first ones. */
export const MAX_STORY_PANELS = 24;

export const storyRequestSchema = z.object({
	story: z.string().trim().min(1).max(12000),
	panelCount: z
		.number()
		.int()
		.min(1)
		.max(200)
		.transform((count) => Math.min(count, MAX_STORY_PANELS)),
	model: z.string().max(80).default(''),
	basePrompt: z.string().max(2000).optional(),
	tags: z.string().max(1000).optional(),
	loras: z.array(z.object({ id: z.string().max(80), weight: z.number() })).max(8).optional(),
	characters: z
		.array(
			z.object({
				id: z.string().max(80),
				name: z.string().max(80),
				description: z.string().max(2000).default(''),
				imageIds: z.array(z.string().max(80)).max(24).default([])
			})
		)
		.max(16)
		.optional(),
	referenceImageIds: z.array(z.string().max(80)).max(32).optional(),
	panelDescriptions: z.array(z.string().max(1000)).max(200).optional(),
	writeDialogue: z.boolean().default(false),
	embedDialogue: z.boolean().default(false),
	wholePage: z.boolean().default(false),
	language: z.string().max(40).optional(),
	readingOrder: z.enum(['LEFT_TO_RIGHT', 'RIGHT_TO_LEFT']).optional()
}) satisfies z.ZodType<StoryRequest, unknown>;

/** Claude when ANTHROPIC_API_KEY is set, otherwise the built-in planner. */
export function getStoryPlanner(): StoryPlanner {
	return llmPlannerFromEnv() ?? localPlanner;
}

/**
 * Plan a page for a user. Blocked text is refused before any charge; if planning fails the
 * fee is returned.
 */
export async function planStory(userId: string, request: StoryRequest, planner: StoryPlanner = getStoryPlanner(), signal?: AbortSignal): Promise<StoryResponse> {
	const verdict = await moderate(request.story, request.basePrompt, ...(request.panelDescriptions ?? []));
	if (!verdict.ok) fail(400, 'blocked', verdict.reason);

	const cost = FIXED_COSTS.story;
	const debit = await debitCredits(userId, cost, 'Story planning');
	try {
		const panels = await planner.plan(request, signal);
		// Nobody is waiting for the answer any more: do not charge for it.
		if (signal?.aborted) throw new Error('The request was cancelled.');
		const wanted = request.wholePage ? 1 : request.panelCount;
		if (panels.length !== wanted) throw new Error(`The planner returned ${panels.length} panels instead of ${wanted}.`);
		await settleDebit(debit.id);
		return { panels, cost };
	} catch (error) {
		await refundDebit(debit.id, 'Refund');
		console.error('[openmangacanvas] story planning failed:', error);
		fail(502, 'story_failed', 'The story could not be planned. Your credits were returned.', { refunded: true });
	}
}
