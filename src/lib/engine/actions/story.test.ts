import { afterEach, describe, expect, it, vi } from 'vitest';
import { ROUTES, type ComicPreset, type StoryResponse } from '../../api/contract';
import { MAX_PARALLEL_GENERATIONS } from '../constants';
import { worldToLocal } from '../geometry';
import { type Layer, createImageLayer, createTextLayer } from '../layers';
import { storyPanels } from '../panels';
import { faceWorldCenter } from '../tails';
import { tailGeometry } from '../text/bubble';
import { THOUGHT_BUBBLE_STYLE } from '../text';
import type { Character, FaceBox, ImageLayerData, Rect, StoryPanelPlan, TextLayerData } from '../types';
import { GenerationManager } from './index';
import {
	type StoryOptions,
	buildBubbleStack,
	buildDialogueBubble,
	buildPanelPrompt,
	dialogueLines,
	generateStoryPage,
	placeBesideFaces,
	planReferences,
	referenceLimitFor
} from './story';
import { MODELS, fakeServer, hangUntilAborted, jsonResponse, makeEditor, modelNamed, promptParams } from './testkit';

const AIKO: Character = { id: 'a', name: 'Aiko', description: 'short black hair', imageIds: ['a1', 'a2', 'a3'] };
const REN: Character = { id: 'b', name: 'Ren', description: 'tall, glasses', imageIds: ['b1', 'b2'] };
const MIO: Character = { id: 'c', name: 'Mio', description: 'no pictures yet', imageIds: [] };

describe('planReferences', () => {
	it('goes round-robin: one per character, then page references, then the rest in turn', () => {
		const plan = planReferences(modelNamed('banana-a'), [AIKO, REN, MIO], ['p1', 'p2']);
		expect(plan.ids).toEqual(['a1', 'b1', 'p1', 'p2', 'a2', 'b2', 'a3']);
		expect(plan.legend).toContain('Reference images 1, 5 and 7 show Aiko');
		expect(plan.legend).toContain('reference images 2 and 6 show Ren');
		expect(plan.legend).toContain('reference images 3 and 4 are guides for the art style and setting');
		expect(plan.legend).not.toContain('Mio');
	});

	it('limits by model family: 8 for gpt, 14 for nano-banana, 4 for sdxl, none for the others', () => {
		const many: Character[] = [
			{ ...AIKO, imageIds: Array.from({ length: 10 }, (_, i) => `a${i}`) },
			{ ...REN, imageIds: Array.from({ length: 10 }, (_, i) => `b${i}`) }
		];
		expect(planReferences(modelNamed('gpt-a'), many, ['p1']).ids).toHaveLength(8);
		expect(planReferences(modelNamed('banana-a'), many, ['p1']).ids).toHaveLength(14);
		expect(planReferences(modelNamed('sdxl-a'), many, ['p1']).ids).toEqual(['a0', 'b0', 'p1', 'a1']);
		expect(planReferences(modelNamed('flux-a'), many, ['p1'])).toEqual({ ids: [], legend: '' });
		expect(referenceLimitFor(modelNamed('gpt-a'))).toBe(8);
	});

	it('is capped further by the workspace limit, never raised by it', () => {
		const gpt = modelNamed('gpt-a');
		expect(planReferences(gpt, [AIKO, REN], ['p1'], 3).ids).toEqual(['a1', 'b1', 'p1']);
		expect(planReferences(gpt, [AIKO, REN], ['p1'], 1).ids).toEqual(['a1']);
		expect(planReferences(modelNamed('sdxl-a'), [AIKO, REN], ['p1'], 50).ids).toHaveLength(4);
		expect(planReferences({ ...gpt, referenceLimit: 2 }, [AIKO, REN], ['p1']).ids).toEqual(['a1', 'b1']);
		expect(planReferences(gpt, [AIKO], [], 0)).toEqual({ ids: [], legend: '' });
	});

	it('skips duplicates and pictures that only exist on this device', () => {
		const twin: Character = { id: 't', name: 'Twin', description: '', imageIds: ['a1', 'local:zzz', 't2'] };
		const plan = planReferences(modelNamed('gpt-a'), [AIKO, twin], ['a2', 'local:page', 'p1']);
		expect(plan.ids).toEqual(['a1', 't2', 'a2', 'p1', 'a3']);
		// a2 was taken as a page reference before Aiko's second turn came.
		expect(plan.legend).toContain('Reference images 1 and 5 show Aiko');
		expect(plan.legend).toContain('reference image 2 shows Twin');
	});

	it('writes a legend for page references alone, and none without pictures', () => {
		const only = planReferences(modelNamed('gpt-a'), [], ['p1']);
		expect(only.ids).toEqual(['p1']);
		expect(only.legend).toBe('Reference image 1 is a guide for the art style and setting.');
		expect(planReferences(modelNamed('gpt-a'), [MIO], [])).toEqual({ ids: [], legend: '' });
	});
});

describe('buildDialogueBubble', () => {
	it('English speech: wrapped at 15 characters, procedural bubble with a tail', () => {
		const { patch, widthFactor } = buildDialogueBubble('  Where did everybody go this morning?  ', 'speech');
		expect(patch.text).toBe('Where did\neverybody go\nthis morning?');
		for (const line of patch.text!.split('\n')) expect(line.length).toBeLessThanOrEqual(15);
		expect(patch).toMatchObject({
			backgroundType: 'SPEECH_BUBBLE',
			bubbleStyle: 'b0',
			hasTail: true,
			pinToFace: true,
			fontSize: 32,
			tailLength: 38,
			textPaddingHorizontal: 4,
			textPaddingVertical: 3,
			textAlign: 'center',
			vertical: false
		});
		expect(patch.fontBold).toBeUndefined();
		expect(widthFactor).toBe(1);
	});

	it('keeps a single long word whole', () => {
		expect(buildDialogueBubble('Supercalifragilistic day', 'speech').patch.text).toBe('Supercalifragilistic\nday');
	});

	it('thought: the cloud style, no tail', () => {
		const { patch, widthFactor } = buildDialogueBubble('I should not have come here', 'thought');
		expect(patch).toMatchObject({ backgroundType: 'SPEECH_BUBBLE', bubbleStyle: THOUGHT_BUBBLE_STYLE, hasTail: false, pinToFace: false, fontSize: 32 });
		expect(widthFactor).toBe(1);
	});

	it('sound effect: bold, no background, no tail, larger', () => {
		const { patch, widthFactor } = buildDialogueBubble('CRASH!', 'sfx');
		expect(patch).toMatchObject({ text: 'CRASH!', backgroundType: 'NONE', fontBold: true, hasTail: false, pinToFace: false, fontSize: 37, vertical: false });
		expect(widthFactor).toBe(1);
	});

	it('Japanese: broken after punctuation, vertical, larger, twice as wide', () => {
		const { patch, widthFactor } = buildDialogueBubble('おはよう、みんな。今日はどこへ行く？', 'speech');
		expect(patch.text).toBe('おはよう、\nみんな。\n今日はどこへ行く？');
		expect(patch).toMatchObject({ vertical: true, fontSize: 38, tailLength: 44, hasTail: true, backgroundType: 'SPEECH_BUBBLE', textPaddingHorizontal: 4, textPaddingVertical: 3 });
		expect(widthFactor).toBe(2);

		const thought = buildDialogueBubble('まさか、そんな。', 'thought');
		expect(thought.patch).toMatchObject({ vertical: true, fontSize: 38, bubbleStyle: THOUGHT_BUBBLE_STYLE, hasTail: false });
		expect(thought.widthFactor).toBe(2);
	});

	it('Japanese sound effects stay horizontal at size 40', () => {
		const { patch, widthFactor } = buildDialogueBubble('ドカーン', 'sfx');
		expect(patch).toMatchObject({ text: 'ドカーン', vertical: false, fontSize: 40, fontBold: true, backgroundType: 'NONE', hasTail: false });
		expect(widthFactor).toBe(1);
	});

	it('text in kanji only (no kana) is not treated as Japanese', () => {
		expect(buildDialogueBubble('你好 世界', 'speech').patch).toMatchObject({ vertical: false, fontSize: 32 });
	});
});

describe('dialogue lines and the bubble stack', () => {
	it('uses the kinds only when there is one per line', () => {
		expect(dialogueLines({ dialogue: ['Hi', 'Hm', 'BANG'], dialogueLineKinds: ['speech', 'thought', 'sfx'] }).map((l) => l.kind)).toEqual(['speech', 'thought', 'sfx']);
		expect(dialogueLines({ dialogue: ['Hi', 'Hm', 'BANG'], dialogueLineKinds: ['thought', 'sfx'] }).map((l) => l.kind)).toEqual(['speech', 'speech', 'speech']);
		expect(dialogueLines({ dialogue: ['Hi', '  ', 'BANG'], dialogueLineKinds: ['speech', 'thought', 'sfx'] })).toEqual([
			{ text: 'Hi', kind: 'speech' },
			{ text: 'BANG', kind: 'sfx' }
		]);
		expect(dialogueLines({ dialogue: ['Hi'] })).toEqual([{ text: 'Hi', kind: 'speech' }]);
	});

	it('stacks sized bubbles in one column from (48, 48) with 32 between them', () => {
		const stack = buildBubbleStack([
			{ text: 'Where did everybody go?', kind: 'speech' },
			{ text: 'BANG', kind: 'sfx' },
			{ text: 'おはよう、みんな。', kind: 'speech' }
		]);
		expect(stack).toHaveLength(3);
		expect(stack.map((l) => l.transform.x)).toEqual([48, 48, 48]);
		expect(stack[0].transform.y).toBe(48);
		expect(stack[1].transform.y).toBeCloseTo(48 + stack[0].height + 32);
		expect(stack[2].transform.y).toBeCloseTo(stack[1].transform.y + stack[1].height + 32);
		// Sized to the text, not left at the default box.
		const plain = createTextLayer(0, 0);
		expect(stack[0].width).not.toBe(plain.width);
		expect(stack.map((l) => l.type)).toEqual(['TEXT', 'TEXT', 'TEXT']);
		expect(stack.map((l) => l.textRuntime?.userResized)).toEqual([false, false, false]);
	});
});

describe('buildPanelPrompt', () => {
	const lines = [
		{ text: 'Wait for me!', kind: 'speech' as const },
		{ text: 'BANG', kind: 'sfx' as const }
	];

	it('is base prompt, comma, panel prompt, then the legend and the no-text instruction', () => {
		const prompt = buildPanelPrompt({
			base: 'manga, monochrome,',
			tags: 'screentone',
			panelPrompt: 'two_friends running to school, cherry blossoms',
			legend: 'Reference image 1 shows Aiko.',
			lines,
			embedDialogue: false
		});
		expect(prompt.startsWith('manga, monochrome, two friends running to school, cherry blossoms, screentone. Reference image 1 shows Aiko. ')).toBe(true);
		expect(prompt).toMatch(/no lettering, captions, sound effects or speech bubbles\.$/);
		expect(prompt).not.toContain('Wait for me!');
	});

	it('puts the lines into the prompt when the lettering is drawn by the model', () => {
		const prompt = buildPanelPrompt({ base: '', tags: '', panelPrompt: 'a door slams', legend: '', lines, embedDialogue: true });
		expect(prompt.startsWith('a door slams. ')).toBe(true);
		expect(prompt).toContain('(1) a speech bubble reading "Wait for me!"');
		expect(prompt).toContain('(2) a hand-drawn sound effect reading "BANG"');
		expect(prompt).not.toMatch(/free of any text/);
		// Nothing to letter: still keep stray text out.
		expect(buildPanelPrompt({ base: '', tags: '', panelPrompt: 'a door', legend: '', lines: [], embedDialogue: true })).toMatch(/free of any text/);
	});
});

const overlapArea = (a: Rect, b: Rect): number =>
	Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

describe('placeBesideFaces', () => {
	const panel = { width: 700, height: 1000 };
	const size = { width: 220, height: 130 };

	it('puts a bubble on the side of the face with more room', () => {
		const leftFace: Rect = { x: 80, y: 400, width: 120, height: 120 };
		const rightFace: Rect = { x: 500, y: 400, width: 120, height: 120 };
		const [a] = placeBesideFaces(panel, [leftFace], [{ size, face: 0 }]);
		expect(a.x).toBeGreaterThanOrEqual(leftFace.x + leftFace.width);
		const [b] = placeBesideFaces(panel, [rightFace], [{ size, face: 0 }]);
		expect(b.x + size.width).toBeLessThanOrEqual(rightFace.x);
	});

	it('keeps bubbles inside the panel, off the faces and off each other', () => {
		const faces: Rect[] = [
			{ x: 120, y: 300, width: 130, height: 130 },
			{ x: 430, y: 380, width: 130, height: 130 }
		];
		const bubbles = [0, 1, 0, 1].map((face) => ({ size, face }));
		const spots = placeBesideFaces(panel, faces, bubbles);
		const boxes = spots.map((p) => ({ ...p, ...size }));
		for (const box of boxes) {
			expect(box.x).toBeGreaterThanOrEqual(16);
			expect(box.y).toBeGreaterThanOrEqual(16);
			expect(box.x + box.width).toBeLessThanOrEqual(panel.width - 16);
			expect(box.y + box.height).toBeLessThanOrEqual(panel.height - 16);
			for (const face of faces) expect(overlapArea(box, face)).toBe(0);
		}
		for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlapArea(boxes[i], boxes[j])).toBe(0);
	});

	it('avoids boxes that are already taken and copes with a bubble wider than the panel', () => {
		const face: Rect = { x: 300, y: 450, width: 100, height: 100 };
		const [free] = placeBesideFaces(panel, [face], [{ size, face: 0 }]);
		const [moved] = placeBesideFaces(panel, [face], [{ size, face: 0 }], [{ ...free, ...size }]);
		expect(overlapArea({ ...moved, ...size }, { ...free, ...size })).toBe(0);

		const [wide] = placeBesideFaces(panel, [face], [{ size: { width: 900, height: 100 }, face: 0 }]);
		expect(wide.x).toBe(-100);
	});
});

/* ---------- the whole flow ---------- */

const PRESET: ComicPreset = {
	id: 'p1',
	name: 'Ink',
	basePrompt: 'manga, black and white ink',
	tags: 'screentone',
	negativePrompt: 'colour',
	model: 'sdxl-a',
	loras: [{ id: 'lora-ink', weight: 0.8 }],
	builtIn: true
};

const plan = (i: number, patch: Partial<StoryPanelPlan> = {}): StoryPanelPlan => ({
	prompt: `scene_${i + 1}, two friends`,
	description: `Scene ${i + 1}`,
	charactersPresent: ['Aiko', 'Ren'],
	dialogue: ['Are you coming?', 'In a minute.'],
	dialogueLineKinds: ['speech', 'speech'],
	...patch
});

const storyOptions = (patch: Partial<StoryOptions> = {}): StoryOptions => ({
	story: 'Two friends are late for school.',
	model: 'sdxl-a',
	preset: PRESET,
	characters: [AIKO, REN],
	referenceImageIds: ['page-ref'],
	writeDialogue: true,
	embedDialogue: false,
	wholePage: false,
	...patch
});

/** Two faces per picture, stored right-hand face first. */
const TWO_FACES: FaceBox[] = [{ bbox: [560, 300, 130, 130] }, { bbox: [140, 340, 130, 130] }];

function storySetup(
	opts: { presetId?: number | null; plans?: StoryPanelPlan[]; faces?: FaceBox[] | null; on?: Parameters<typeof fakeServer>[0]; storyStatus?: number } = {}
) {
	const kit = makeEditor(opts.faces === null ? {} : { faces: () => opts.faces ?? TWO_FACES });
	if (opts.presetId !== null) kit.editor.applyPreset(opts.presetId ?? 2);
	const reply: StoryResponse = { panels: opts.plans ?? [0, 1, 2, 3].map((i) => plan(i)), cost: 2 };
	const server = fakeServer((call, n) => {
		if (call.url === ROUTES.story) {
			return opts.storyStatus ? jsonResponse({ error: 'The planner is down.', code: 'server' }, opts.storyStatus) : jsonResponse(reply);
		}
		return opts.on?.(call, n);
	});
	vi.stubGlobal('fetch', server.fetchFn);
	const credits = vi.fn();
	const manager = new GenerationManager(kit.editor, { workspaceId: 'ws1', models: MODELS, onCreditsChanged: credits });
	return { ...kit, ...server, manager, credits, state: kit.editor.state, panels: () => storyPanels(kit.editor.state.panels()) };
}

const imagesIn = (panel: Layer) => panel.clippedLayers.filter((l) => l.isImage()) as Layer<ImageLayerData>[];
const bubblesIn = (panel: Layer) => panel.clippedLayers.filter((l) => l.isText()) as Layer<TextLayerData>[];
const boxOf = (l: Layer): Rect => ({ x: l.transform.x, y: l.transform.y, width: l.width, height: l.height });

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('generateStoryPage', () => {
	it('asks for a layout when the page has no panels', async () => {
		const t = storySetup({ presetId: null });
		for (const p of t.state.panels()) p.detach();
		const result = await generateStoryPage(t.manager, storyOptions());
		expect(result.ok).toBe(false);
		expect(result.panels).toBe(0);
		expect(t.calls).toHaveLength(0);
		expect(t.notices).toHaveLength(1);
		expect(t.notices[0].message).toMatch(/layout/i);
	});

	it('plans the story, fills every panel and letters it', async () => {
		const t = storySetup();
		const panels = t.panels();
		expect(panels).toHaveLength(4);
		// Something that was there before.
		panels[0].addClipped(createImageLayer({ x: 0, y: 0, width: 10, height: 10, imageIds: ['old'] }));

		const result = await generateStoryPage(t.manager, storyOptions());
		expect(result).toEqual({ ok: true, panels: 4 });
		expect(t.notices.filter((n) => n.kind === 'error')).toEqual([]);

		// The story request.
		const storyCalls = t.to(ROUTES.story);
		expect(storyCalls).toHaveLength(1);
		expect(storyCalls[0].body).toMatchObject({
			story: 'Two friends are late for school.',
			panelCount: 4,
			model: 'sdxl-a',
			basePrompt: 'manga, black and white ink',
			tags: 'screentone',
			loras: [{ id: 'lora-ink', weight: 0.8 }],
			referenceImageIds: ['page-ref'],
			writeDialogue: true,
			embedDialogue: false,
			wholePage: false,
			readingOrder: 'LEFT_TO_RIGHT'
		});
		expect(storyCalls[0].body.characters.map((c: Character) => c.name)).toEqual(['Aiko', 'Ren']);

		// One picture request per panel, at the panel's preferred size.
		const pictureCalls = t.to(ROUTES.txt2img);
		expect(pictureCalls).toHaveLength(4);
		pictureCalls.forEach((call, i) => {
			expect(call.body.prompt.startsWith(`manga, black and white ink, scene ${i + 1}, two friends, screentone. Reference images 1 and 4 show Aiko; reference image 2 shows Ren; reference image 3 is a guide for the art style and setting. Keep every character`)).toBe(true);
			expect(call.body.prompt).toMatch(/free of any text/);
			expect(call.body.prompt).not.toContain('Are you coming?');
			// SDXL takes four references: one per character, the page reference, then Aiko's second.
			expect(call.body.referenceImageIds).toEqual(['a1', 'b1', 'page-ref', 'a2']);
			expect(call.body.negativePrompt).toMatch(/^colour, text, lettering, speech bubble/);
			expect(call.body.loras).toEqual([{ id: 'lora-ink', weight: 0.8 }]);
			expect(call.body.count).toBe(1);
			expect(call.body.width / call.body.height).toBeLessThan(1);
		});

		for (const panel of panels) {
			// The old content is gone; the art sits below the lettering.
			expect(panel.clippedLayers.map((l) => l.type)).toEqual(['IMAGE', 'TEXT', 'TEXT']);
			const [image] = imagesIn(panel);
			const bubbles = bubblesIn(panel);
			expect(image.locked).toBe(true);
			expect(image.data.variations).toHaveLength(1);
			expect(image.data.variations[0]).not.toBe('old');
			const stored = image.data.faceStore[image.imageId!];
			expect(stored).toHaveLength(2);

			// Left-to-right page: the first line belongs to the left-hand face, which is stored second.
			expect(bubbles.map((b) => b.data.text)).toEqual(['Are you coming?', 'In a minute.']);
			expect(bubbles.map((b) => b.data.tailTargetLayerId)).toEqual([image.id, image.id]);
			expect(bubbles.map((b) => b.data.tailTargetFaceIdx)).toEqual([1, 0]);
			expect(bubbles.every((b) => b.data.pinToFace && b.data.hasTail)).toBe(true);

			// No longer stacked in the corner: inside the panel, off both faces, off each other.
			const faceRects = stored.map((face): Rect => {
				const c = worldToLocal(panel, faceWorldCenter(image, face));
				const w = (face.bbox[2] * image.width) / image.originalSize.width;
				const h = (face.bbox[3] * image.height) / image.originalSize.height;
				return { x: c.x - w / 2, y: c.y - h / 2, width: w, height: h };
			});
			expect(bubbles.map((b) => b.transform.x)).not.toEqual([48, 48]);
			for (const bubble of bubbles) {
				const box = boxOf(bubble);
				expect(box.x).toBeGreaterThanOrEqual(0);
				expect(box.y).toBeGreaterThanOrEqual(0);
				expect(box.x + box.width).toBeLessThanOrEqual(panel.width);
				expect(box.y + box.height).toBeLessThanOrEqual(panel.height);
				for (const face of faceRects) expect(overlapArea(box, face)).toBe(0);
			}
			expect(overlapArea(boxOf(bubbles[0]), boxOf(bubbles[1]))).toBe(0);

			// Each tail points at its own face and stops before the middle of it.
			bubbles.forEach((bubble, k) => {
				const face = faceRects[bubble.data.tailTargetFaceIdx!];
				const centre = { x: face.x + face.width / 2, y: face.y + face.height / 2 };
				const tip = tailGeometry({ width: bubble.width, height: bubble.height }, bubble.data).tip;
				const tipInPanel = { x: bubble.transform.x + tip.x, y: bubble.transform.y + tip.y };
				const other = faceRects[1 - bubble.data.tailTargetFaceIdx!];
				const otherCentre = { x: other.x + other.width / 2, y: other.y + other.height / 2 };
				const toOwn = Math.hypot(tipInPanel.x - centre.x, tipInPanel.y - centre.y);
				const toOther = Math.hypot(tipInPanel.x - otherCentre.x, tipInPanel.y - otherCentre.y);
				expect(toOwn, `bubble ${k}`).toBeLessThan(toOther);
				expect(toOwn).toBeGreaterThan(20);
			});
		}

		// What is kept on the page.
		const page = t.state.page;
		expect(page.generatedStory?.story).toBe('Two friends are late for school.');
		expect(page.generatedStory?.panels).toHaveLength(4);
		expect(page.generationReceipt).toMatchObject({ model: 'sdxl-a', panelCount: 4, cost: 2 + 4 * 4 });
		expect([...page.generationReceipt!.debitIds].sort()).toEqual(t.to(ROUTES.txt2img).map((_, i) => `debit-${i + 2}`));
		expect(Number.isNaN(Date.parse(page.generationReceipt!.at))).toBe(false);
		expect(t.state.dirty).toBe(true);
		expect(t.manager.jobs).toHaveLength(0);
		expect(t.state.selectedId).toBeNull();
		// Planning plus the start and end of each of the four pictures.
		expect(t.credits.mock.calls.length).toBeGreaterThanOrEqual(1 + 4 * 2);

		// Undo: the four pictures, then the lettering and the old content in one step.
		for (let i = 0; i < 4; i++) t.editor.undo();
		expect(panels.map((p) => p.clippedLayers.map((l) => l.type))).toEqual(Array(4).fill(['TEXT', 'TEXT']));
		t.editor.undo();
		expect(panels[0].clippedLayers).toHaveLength(1);
		expect((panels[0].clippedLayers[0] as Layer<ImageLayerData>).data.variations).toEqual(['old']);
		expect(panels[1].clippedLayers).toHaveLength(0);
		expect(t.state.canUndo).toBe(false);
	});

	it('aims by descending x on a right-to-left page', async () => {
		const t = storySetup();
		t.state.config.readingOrder = 'RIGHT_TO_LEFT';
		await generateStoryPage(t.manager, storyOptions());
		expect(t.to(ROUTES.story)[0].body.readingOrder).toBe('RIGHT_TO_LEFT');
		for (const panel of t.panels()) expect(bubblesIn(panel).map((b) => b.data.tailTargetFaceIdx)).toEqual([0, 1]);
	});

	it('counts every line when sharing out faces, and leaves bubbles the user moved alone', async () => {
		const lines = ['One', 'BANG', 'Three', 'Four'];
		const t = storySetup({
			presetId: 0,
			plans: [plan(0, { dialogue: lines, dialogueLineKinds: ['speech', 'sfx', 'speech', 'speech'] })],
			on: (call) => {
				if (call.url !== ROUTES.txt2img) return undefined;
				// While the picture is being drawn, the user drags the last bubble.
				const moved = bubblesIn(t.panels()[0])[3];
				moved.transform.x = 300;
				moved.transform.y = 900;
				moved.textRuntime!.userPositioned = true;
				return undefined;
			}
		});
		expect(await generateStoryPage(t.manager, storyOptions())).toEqual({ ok: true, panels: 1 });
		const [panel] = t.panels();
		const [image] = imagesIn(panel);
		const bubbles = bubblesIn(panel);
		expect(bubbles.map((b) => b.data.backgroundType)).toEqual(['SPEECH_BUBBLE', 'NONE', 'SPEECH_BUBBLE', 'SPEECH_BUBBLE']);
		// Line 0 -> left face (stored 1), line 1 (sfx) takes the right face's turn, line 2 -> left face again.
		expect(bubbles[0].data.tailTargetFaceIdx).toBe(1);
		expect(bubbles[2].data.tailTargetFaceIdx).toBe(1);
		expect(bubbles[1].data.tailTargetLayerId).toBeUndefined();
		expect(bubbles[1].data.pinToFace).toBe(false);
		// The moved one keeps its place and gets no target.
		expect(bubbles[3].transform).toMatchObject({ x: 300, y: 900 });
		expect(bubbles[3].data.tailTargetLayerId).toBeUndefined();
		for (const b of bubbles.slice(0, 3)) expect(overlapArea(boxOf(b), boxOf(bubbles[3]))).toBe(0);
		expect(image.data.faceStore[image.imageId!]).toHaveLength(2);
	});

	it('leaves the bubbles stacked when no face is found', async () => {
		const t = storySetup({ faces: [] });
		expect((await generateStoryPage(t.manager, storyOptions())).ok).toBe(true);
		for (const panel of t.panels()) {
			const bubbles = bubblesIn(panel);
			expect(bubbles.map((b) => b.transform.x)).toEqual([48, 48]);
			expect(bubbles[0].transform.y).toBe(48);
			expect(bubbles[1].transform.y).toBeCloseTo(48 + bubbles[0].height + 32);
			expect(bubbles[0].data.tailTargetLayerId).toBeUndefined();
		}
	});

	it('drops extra entries, and gives a panel no references when nobody is in it', async () => {
		const t = storySetup({
			plans: [plan(0), plan(1, { charactersPresent: [] }), plan(2, { charactersPresent: ['ren'] }), plan(3), plan(4), plan(5)]
		});
		const panels = t.panels();
		panels[3].data.position = -1; // not part of the story
		panels[3].addClipped(createImageLayer({ x: 0, y: 0, width: 10, height: 10, imageIds: ['keep'] }));

		const result = await generateStoryPage(t.manager, storyOptions({ writeDialogue: false }));
		expect(result).toEqual({ ok: true, panels: 3 });
		expect(t.to(ROUTES.story)[0].body.panelCount).toBe(3);
		const calls = t.to(ROUTES.txt2img);
		expect(calls).toHaveLength(3);
		expect(calls[0].body.referenceImageIds).toEqual(['a1', 'b1', 'page-ref', 'a2']);
		expect(calls[1].body.referenceImageIds).toEqual(['page-ref']);
		expect(calls[1].body.prompt).not.toContain('Aiko');
		expect(calls[2].body.referenceImageIds).toEqual(['b1', 'page-ref', 'b2']);
		// No dialogue was asked for: no bubbles.
		for (const panel of panels.slice(0, 3)) expect(panel.clippedLayers.map((l) => l.type)).toEqual(['IMAGE']);
		// The panel outside the story is untouched.
		expect((panels[3].clippedLayers[0] as Layer<ImageLayerData>).data.variations).toEqual(['keep']);
		expect(t.state.page.generatedStory?.panels).toHaveLength(3);
	});

	it('draws the lettering into the picture for models that can', async () => {
		const t = storySetup();
		const result = await generateStoryPage(t.manager, storyOptions({ model: 'gpt-a', embedDialogue: true }));
		expect(result.ok).toBe(true);
		expect(t.to(ROUTES.story)[0].body).toMatchObject({ embedDialogue: true, model: 'gpt-a' });
		for (const call of t.to(ROUTES.txt2img)) {
			expect(call.body.prompt).toContain('(1) a speech bubble reading "Are you coming?"');
			expect(call.body.prompt).not.toMatch(/free of any text/);
			expect(call.body.negativePrompt).toBeUndefined();
			expect(call.body.referenceImageIds).toEqual(['a1', 'b1', 'page-ref', 'a2', 'b2', 'a3']);
		}
		for (const panel of t.panels()) expect(panel.clippedLayers.map((l) => l.type)).toEqual(['IMAGE']);
	});

	it('falls back to bubbles when the model cannot draw lettering', async () => {
		const t = storySetup();
		const result = await generateStoryPage(t.manager, storyOptions({ embedDialogue: true }));
		expect(result.ok).toBe(true);
		expect(t.to(ROUTES.story)[0].body.embedDialogue).toBe(false);
		expect(t.notices.some((n) => n.kind === 'info' && /speech bubbles/.test(n.message))).toBe(true);
		for (const panel of t.panels()) expect(bubblesIn(panel)).toHaveLength(2);
	});

	it('whole page: switches to the one-panel layout and asks for a single picture', async () => {
		const t = storySetup({ plans: [plan(0, { prompt: 'a full comic page with four panels' })] });
		const result = await generateStoryPage(t.manager, storyOptions({ wholePage: true, writeDialogue: false }));
		expect(result).toEqual({ ok: true, panels: 1 });
		expect(t.to(ROUTES.story)[0].body).toMatchObject({ wholePage: true, panelCount: 4 });
		expect(t.panels()).toHaveLength(1);
		expect(t.to(ROUTES.txt2img)).toHaveLength(1);
		expect(imagesIn(t.panels()[0])).toHaveLength(1);
		expect(t.state.page.generationReceipt?.panelCount).toBe(1);
	});

	it('changes nothing when the story cannot be planned', async () => {
		const t = storySetup({ storyStatus: 500 });
		const panels = t.panels();
		panels[0].addClipped(createImageLayer({ x: 0, y: 0, width: 10, height: 10, imageIds: ['old'] }));
		const result = await generateStoryPage(t.manager, storyOptions({ wholePage: true }));
		expect(result).toEqual({ ok: false, panels: 0, error: 'The planner is down.' });
		expect(t.notices).toEqual([{ kind: 'error', message: 'The planner is down.' }]);
		expect(t.panels()).toHaveLength(4);
		expect(panels[0].clippedLayers).toHaveLength(1);
		expect(t.to(ROUTES.txt2img)).toHaveLength(0);
		expect(t.state.page.generatedStory).toBeUndefined();
		expect(t.state.canUndo).toBe(false);
	});

	it('reports how many panels are missing when a picture fails', async () => {
		let pictures = 0;
		const t = storySetup({
			on: (call) => (call.url === ROUTES.txt2img && ++pictures === 2 ? jsonResponse({ error: 'Blocked.', code: 'blocked' }, 400) : undefined)
		});
		const result = await generateStoryPage(t.manager, storyOptions());
		expect(result).toEqual({ ok: false, panels: 3, error: '1 of 4 panels did not get a picture.' });
		const panels = t.panels();
		expect(panels.map((p) => imagesIn(p).length).sort()).toEqual([0, 1, 1, 1]);
		// The lettering of the failed panel stays, stacked, ready for another try.
		const empty = panels.find((p) => imagesIn(p).length === 0)!;
		expect(bubblesIn(empty).map((b) => b.transform.x)).toEqual([48, 48]);
		expect(t.state.page.generationReceipt?.debitIds).toHaveLength(3);
		expect(t.notices.filter((n) => n.kind === 'error')).toHaveLength(1);
	});

	it('queues the pictures that do not fit under the limit of ten at once', async () => {
		let active = 0;
		let peak = 0;
		const t = storySetup({
			on: async (call) => {
				if (call.url !== ROUTES.txt2img) return undefined;
				// Requests for free layers (started below) never finish; the story's own take a moment.
				if (call.body.prompt === 'busy') return hangUntilAborted(call);
				active++;
				peak = Math.max(peak, active);
				await new Promise((resolve) => setTimeout(resolve, 5));
				active--;
				return undefined;
			}
		});
		// Eight other generations are already running: two slots are left.
		const busy = Array.from({ length: MAX_PARALLEL_GENERATIONS - 2 }, () =>
			t.manager.generate(promptParams({ prompt: 'busy' }), { panelId: null, select: false })
		);
		expect(t.manager.freeSlots).toBe(2);

		const result = await generateStoryPage(t.manager, storyOptions({ writeDialogue: false }));
		expect(result).toEqual({ ok: true, panels: 4 });
		expect(peak).toBe(2);
		expect(t.notices).toEqual([]);
		for (const panel of t.panels()) expect(imagesIn(panel)).toHaveLength(1);

		t.manager.cancelAll();
		expect(await Promise.all(busy)).toEqual(Array(MAX_PARALLEL_GENERATIONS - 2).fill(null));
	});
});
