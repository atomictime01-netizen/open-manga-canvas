/**
 * State of the Page tab that has to outlive the tab itself: the tab is unmounted whenever another
 * tab is shown, but a half-written story, the chosen switches and a running generation must stay.
 */

/** Story text by page uuid. */
export const storyDrafts = new Map<string, string>();

export const storyPrefs = $state({
	writeDialogue: true,
	embedDialogue: false,
	wholePage: false,
	/** Empty = same language as the story. */
	language: ''
});

/** Uuids of the pages a story is being generated for right now. */
export const storyRuns = $state<{ pages: string[] }>({ pages: [] });

export const STORY_LANGUAGES = ['English', 'Japanese', 'Korean', 'Chinese', 'Spanish', 'French', 'German', 'Portuguese', 'Indonesian'];
