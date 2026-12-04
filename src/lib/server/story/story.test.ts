import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StoryRequest } from '../../api/contract';
import { getBalance, grantCredits } from '../credits';
import { FIXED_COSTS } from '../models';
import { useTempDataDir } from '../testing';
import { planStory } from './index';
import { createLlmPlanner, requestPlanFromClaude } from './llm';
import { extractDialogue, planStoryLocally, splitIntoBeats } from './local';

const STORY = [
	'Mira climbs the clock tower at dawn.',
	'"We are late," says Mira.',
	'Tobi wonders, "Did I lock the door?"',
	'CRASH! The gears give way and the whole floor shakes.',
	'Mira grabs the rope. *Do not look down.*',
	'They swing across the gap and land in the hay cart below.'
].join(' ');

function request(overrides: Partial<StoryRequest> = {}): StoryRequest {
	return {
		story: STORY,
		panelCount: 4,
		model: 'omc-anime-xl',
		writeDialogue: true,
		embedDialogue: false,
		wholePage: false,
		characters: [
			{ id: 'c1', name: 'Mira', description: 'a clockmaker with short red hair', imageIds: [] },
			{ id: 'c2', name: 'Tobi', description: 'a tall apprentice in a green coat', imageIds: [] }
		],
		...overrides
	};
}

describe('local story planner', () => {
	it.each([1, 2, 3, 4, 6, 9, 16])('returns exactly %i panels', (panelCount) => {
		const panels = planStoryLocally(request({ panelCount }));
		expect(panels).toHaveLength(panelCount);
		for (const panel of panels) {
			expect(panel.prompt.trim().length).toBeGreaterThan(0);
			expect(panel.description.trim().length).toBeGreaterThan(0);
			// The kinds are left out for a silent panel, and otherwise there is one per line.
			expect(panel.dialogueLineKinds ?? []).toHaveLength(panel.dialogue.length);
		}
	});

	it('still fills every panel when the story is one short sentence', () => {
		const panels = planStoryLocally(request({ story: 'A cat sleeps.', panelCount: 5 }));
		expect(panels).toHaveLength(5);
		expect(panels.every((panel) => panel.prompt.trim().length > 0)).toBe(true);
	});

	it('splits a story into the number of beats asked for', () => {
		expect(splitIntoBeats(STORY, 3)).toHaveLength(3);
		expect(splitIntoBeats(STORY, 12)).toHaveLength(12);
	});

	it('classifies speech, thought and sound effects', () => {
		expect(extractDialogue('"We are late," says Mira.').lines).toEqual([{ text: 'We are late', kind: 'speech' }]);
		expect(extractDialogue('Tobi wonders, "Did I lock the door?"').lines).toEqual([{ text: 'Did I lock the door?', kind: 'thought' }]);
		expect(extractDialogue('Mira grabs the rope. *Do not look down.*').lines).toEqual([{ text: 'Do not look down.', kind: 'thought' }]);
		expect(extractDialogue('CRASH! The gears give way.').lines).toEqual([{ text: 'CRASH!', kind: 'sfx' }]);
		// Capitals that are not a sound stay in the narration.
		expect(extractDialogue('The NASA badge shines.').lines).toEqual([]);
	});

	it('takes the dialogue out of the narration', () => {
		const { narration } = extractDialogue('Mira turns around. "We are late," she says. BANG!');
		expect(narration).not.toContain('We are late');
		expect(narration).not.toContain('BANG');
		expect(narration).toContain('Mira turns around');
	});

	it('carries every kind of line into the plan, with matching kinds', () => {
		const panels = planStoryLocally(request({ panelCount: 6 }));
		const lines = panels.flatMap((panel) => panel.dialogue.map((text, i) => ({ text, kind: panel.dialogueLineKinds?.[i] })));
		expect(lines).toContainEqual({ text: 'We are late', kind: 'speech' });
		expect(lines).toContainEqual({ text: 'Did I lock the door?', kind: 'thought' });
		expect(lines).toContainEqual({ text: 'Do not look down.', kind: 'thought' });
		expect(lines).toContainEqual({ text: 'CRASH!', kind: 'sfx' });
	});

	it('names the characters that appear in a panel', () => {
		const panels = planStoryLocally(request({ panelCount: 6 }));
		expect(panels[0].charactersPresent).toContain('Mira');
		expect(panels.some((panel) => panel.charactersPresent.includes('Tobi'))).toBe(true);
		expect(panels[0].prompt).toContain('short red hair');
	});

	it('writes no dialogue when it is switched off', () => {
		const panels = planStoryLocally(request({ writeDialogue: false }));
		expect(panels.every((panel) => panel.dialogue.length === 0)).toBe(true);
	});
});

describe('Claude story planner', () => {
	const reply = (body: unknown, status = 200): typeof fetch =>
		vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;

	const panel = (n: number) => ({
		prompt: `panel ${n} prompt`,
		description: `panel ${n}`,
		charactersPresent: ['Mira'],
		dialogue: n === 1 ? ['Hello'] : [],
		dialogueLineKinds: n === 1 ? ['speech'] : []
	});

	afterEach(() => vi.restoreAllMocks());

	it('sends one Messages request and reads the structured answer', async () => {
		const fetchMock = reply({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ panels: [1, 2, 3, 4].map(panel) }) }] });
		const panels = await requestPlanFromClaude(request(), { apiKey: 'test-key', baseUrl: 'http://claude.test/', fetch: fetchMock });
		expect(panels).toHaveLength(4);
		expect(panels[0]).toMatchObject({ dialogue: ['Hello'], dialogueLineKinds: ['speech'] });

		const [url, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
		expect(url).toBe('http://claude.test/v1/messages');
		const headers = init.headers as Record<string, string>;
		expect(headers['x-api-key']).toBe('test-key');
		expect(headers['anthropic-version']).toBeTruthy();
		const body = JSON.parse(String(init.body)) as { model: string; output_config: { format: { type: string } }; messages: unknown[] };
		expect(body.model).toBe('claude-fable-5-2');
		expect(body.output_config.format.type).toBe('json_schema');
		expect(body.messages).toHaveLength(1);
	});

	it('pads or trims the answer to the number of panels asked for', async () => {
		const tooFew = reply({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ panels: [1, 2].map(panel) }) }] });
		expect(await requestPlanFromClaude(request(), { apiKey: 'k', fetch: tooFew })).toHaveLength(4);
		const tooMany = reply({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ panels: [1, 2, 3, 4, 5, 6].map(panel) }) }] });
		expect(await requestPlanFromClaude(request(), { apiKey: 'k', fetch: tooMany })).toHaveLength(4);
	});

	it('falls back to the local planner on an error status, a refusal or a broken answer', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		const local = planStoryLocally(request());
		const cases: Array<typeof fetch> = [
			reply({ type: 'error', error: { type: 'overloaded_error', message: 'busy' } }, 529),
			reply({ stop_reason: 'refusal', content: [] }),
			reply({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"panels":[' }] }),
			reply({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'this is not JSON' }] }),
			vi.fn(async () => {
				throw new TypeError('fetch failed');
			}) as unknown as typeof fetch
		];
		for (const fetchMock of cases) {
			const planner = createLlmPlanner({ apiKey: 'k', fetch: fetchMock });
			expect(await planner.plan(request())).toEqual(local);
		}
	});
});

describe('planStory', () => {
	useTempDataDir();

	it('charges the fixed price and returns the plan', async () => {
		await grantCredits('writer', 10, 'Test grant');
		const result = await planStory('writer', request(), { name: 'test', plan: async (r) => planStoryLocally(r) });
		expect(result.panels).toHaveLength(4);
		expect(result.cost).toBe(FIXED_COSTS.story);
		expect(await getBalance('writer')).toBe(10 - FIXED_COSTS.story);
	});

	it('gives the credits back when planning fails', async () => {
		await grantCredits('writer', 10, 'Test grant');
		const broken = { name: 'broken', plan: async () => Promise.reject(new Error('no plan today')) };
		await expect(planStory('writer', request(), broken)).rejects.toMatchObject({ status: 502, code: 'story_failed' });
		expect(await getBalance('writer')).toBe(10);
	});

	it('refuses without charging when the balance is too low', async () => {
		await expect(planStory('writer', request(), { name: 'test', plan: async (r) => planStoryLocally(r) })).rejects.toMatchObject({ status: 402 });
		expect(await getBalance('writer')).toBe(0);
	});
});
