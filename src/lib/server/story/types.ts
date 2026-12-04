import type { StoryRequest } from '../../api/contract';
import type { StoryPanelPlan } from '../../engine/types';

/** Turns a story into one plan per panel. */
export interface StoryPlanner {
	readonly name: string;
	/**
	 * Returns exactly `request.panelCount` entries in reading order, or exactly one entry when
	 * `request.wholePage` is set. The prompts hold only what is specific to each panel: the
	 * client adds the style preset's base prompt and tags itself.
	 */
	plan(request: StoryRequest, signal?: AbortSignal): Promise<StoryPanelPlan[]>;
}

/** Most dialogue lines one panel may carry. */
export const MAX_LINES_PER_PANEL = 3;
