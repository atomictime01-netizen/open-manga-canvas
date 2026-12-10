/**
 * Story to page (spec section 10): a story is planned into one entry per panel by the server,
 * then every panel gets a picture and its dialogue as speech bubbles.
 *
 * Beyond the plain flow, bubbles are moved next to the face they belong to once the picture has
 * arrived (the recommended fix in sections 10 and 12), instead of staying stacked in the corner.
 */
import { ApiFailure, api } from '../../api/client';
import {
	ROUTES,
	STORY_TIMEOUT_MS,
	type ComicPreset,
	type ModelFamily,
	type ModelInfo,
	type StoryRequest,
	type StoryResponse
} from '../../api/contract';
import { sortFacesReadingOrder } from '../../ml/face';
import { CompositeCommand, ReplaceClippedCommand } from '../commands';
import { worldScaleOf, worldToLocal } from '../geometry';
import { isLocalImageId } from '../image';
import { type Layer, createTextLayer } from '../layers';
import { storyPanels } from '../panels';
import type { PageState } from '../state';
import { aimTailAt, faceWorldCenter, facesOf } from '../tails';
import { DEFAULT_BUBBLE_STYLE, THOUGHT_BUBBLE_STYLE, breakJapanese, containsKana, fitTextLayer, wrapByChars } from '../text';
import type {
	Character,
	DialogueKind,
	GenerationReceipt,
	ImageLayerData,
	PanelLayerData,
	Rect,
	Size,
	StoryPanelPlan,
	TextLayerData,
	Vec
} from '../types';
import type { GenerationManager, PromptParams } from './index';

export interface StoryOptions {
	story: string;
	model: string;
	preset: ComicPreset | null;
	characters: Character[];
	/** Page-level references (style, setting). */
	referenceImageIds: string[];
	writeDialogue: boolean;
	/** Let the image model draw the lettering instead of adding bubbles. */
	embedDialogue: boolean;
	/** One picture of the entire page instead of one per panel. */
	wholePage: boolean;
	language?: string;
	negativePrompt?: string;
	steps?: number;
	guidance?: number;
	qualityTags?: boolean;
}

export interface StoryResult {
	ok: boolean;
	/** How many panels received a picture. */
	panels: number;
	error?: string;
}

/* ---------- reference images ---------- */

/** How many reference pictures each model family accepts per request. */
export const FAMILY_REFERENCE_LIMITS: Record<ModelFamily, number> = { gpt: 8, 'nano-banana': 14, sdxl: 4, flux: 0 };

/** Families that can draw legible lettering into a picture. */
const LETTERING_FAMILIES: ModelFamily[] = ['gpt', 'nano-banana'];

export function referenceLimitFor(model: ModelInfo, limit?: number): number {
	let n = FAMILY_REFERENCE_LIMITS[model.family] ?? 0;
	if (Number.isFinite(model.referenceLimit)) n = Math.min(n, Math.max(0, Math.floor(model.referenceLimit)));
	if (limit !== undefined && Number.isFinite(limit)) n = Math.min(n, Math.max(0, Math.floor(limit)));
	return n;
}

const listNames = (items: string[]): string =>
	items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/**
 * Chooses the reference pictures for one request, round-robin: one per character first, then the
 * page-level references, then the characters' remaining pictures in turn. The legend is a sentence
 * for the prompt saying which numbered reference is which character.
 */
export function planReferences(model: ModelInfo, characters: Character[], pageRefs: string[], limit?: number): { ids: string[]; legend: string } {
	const max = referenceLimitFor(model, limit);
	const ids: string[] = [];
	const owners: (Character | null)[] = [];
	if (max <= 0) return { ids, legend: '' };

	const usable = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && !isLocalImageId(id);
	const take = (id: string, owner: Character | null): boolean => {
		if (ids.length >= max || ids.includes(id)) return false;
		ids.push(id);
		owners.push(owner);
		return true;
	};
	const queues = characters.map((character) => ({ character, ids: (character.imageIds ?? []).filter(usable) }));

	// 1. One picture per character.
	for (const q of queues) {
		while (ids.length < max && q.ids.length) if (take(q.ids.shift()!, q.character)) break;
	}
	// 2. Page-level references.
	for (const id of pageRefs ?? []) if (usable(id)) take(id, null);
	// 3. Whatever the characters have left, one each per round.
	while (ids.length < max && queues.some((q) => q.ids.length)) {
		for (const q of queues) {
			while (ids.length < max && q.ids.length) if (take(q.ids.shift()!, q.character)) break;
		}
	}
	if (!ids.length) return { ids, legend: '' };

	const parts: string[] = [];
	const numbersOf = (owner: Character | null) => owners.map((o, i) => (o === owner ? i + 1 : 0)).filter((n) => n > 0);
	for (const q of queues) {
		const numbers = numbersOf(q.character);
		if (!numbers.length) continue;
		const name = q.character.name.trim() || 'a character';
		parts.push(numbers.length === 1 ? `reference image ${numbers[0]} shows ${name}` : `reference images ${listNames(numbers.map(String))} show ${name}`);
	}
	const shared = numbersOf(null);
	if (shared.length) {
		parts.push(
			shared.length === 1
				? `reference image ${shared[0]} is a guide for the art style and setting`
				: `reference images ${listNames(shared.map(String))} are guides for the art style and setting`
		);
	}
	let legend = parts.join('; ');
	legend = `${legend.charAt(0).toUpperCase()}${legend.slice(1)}.`;
	if (owners.some((o) => o !== null)) legend += ' Keep every character looking the same as in their reference: face, hair and clothing.';
	return { ids, legend };
}

/* ---------- dialogue bubbles ---------- */

const WRAP_CHARS = 15;
const STACK_ORIGIN = 48;
const STACK_GAP = 32;

/**
 * The text-layer settings for one line of dialogue (spec section 10, step 8). `widthFactor`
 * multiplies the width computed from the text (vertical Japanese bubbles are doubled).
 */
export function buildDialogueBubble(line: string, kind: DialogueKind): { patch: Partial<TextLayerData>; widthFactor: number } {
	const source = (line ?? '').trim();
	const japanese = containsKana(source);
	const sfx = kind === 'sfx';
	const patch: Partial<TextLayerData> = {
		text: japanese ? breakJapanese(source) : wrapByChars(source, WRAP_CHARS),
		textPaddingHorizontal: 4,
		textPaddingVertical: 3,
		textAlign: 'center',
		fontSize: japanese ? (sfx ? 40 : 38) : sfx ? 37 : 32,
		tailLength: japanese ? 44 : 38,
		// Sound effects stay horizontal even in Japanese.
		vertical: japanese && !sfx
	};
	if (sfx) {
		Object.assign(patch, {
			backgroundType: 'NONE',
			fontBold: true,
			hasTail: false,
			pinToFace: false,
			// A light outline keeps the letters readable on top of the art.
			fontStroke: true,
			fontStrokeColor: '#ffffff',
			fontStrokeSize: 6
		} satisfies Partial<TextLayerData>);
	} else if (kind === 'thought') {
		Object.assign(patch, {
			backgroundType: 'SPEECH_BUBBLE',
			bubbleStyle: THOUGHT_BUBBLE_STYLE,
			hasTail: false,
			pinToFace: false
		} satisfies Partial<TextLayerData>);
	} else {
		Object.assign(patch, {
			backgroundType: 'SPEECH_BUBBLE',
			bubbleStyle: DEFAULT_BUBBLE_STYLE,
			hasTail: true,
			pinToFace: true
		} satisfies Partial<TextLayerData>);
	}
	return { patch, widthFactor: japanese && !sfx ? 2 : 1 };
}

interface Line {
	text: string;
	kind: DialogueKind;
}

const KINDS: DialogueKind[] = ['speech', 'thought', 'sfx'];

/** A panel's lines with their kinds. The kinds count only when there is exactly one per line. */
export function dialogueLines(plan: Pick<StoryPanelPlan, 'dialogue' | 'dialogueLineKinds'>): Line[] {
	const dialogue = Array.isArray(plan.dialogue) ? plan.dialogue : [];
	const kinds = Array.isArray(plan.dialogueLineKinds) && plan.dialogueLineKinds.length === dialogue.length ? plan.dialogueLineKinds : null;
	return dialogue
		.map((text, i): Line => ({ text: String(text ?? '').trim(), kind: kinds && KINDS.includes(kinds[i]) ? kinds[i] : 'speech' }))
		.filter((l) => l.text.length > 0);
}

const BUBBLE_NAMES: Record<DialogueKind, string> = { speech: 'Speech', thought: 'Thought', sfx: 'Sound effect' };

/** One sized bubble per line, stacked in a column from the panel's top-left corner. */
export function buildBubbleStack(lines: Line[]): Layer<TextLayerData>[] {
	const out: Layer<TextLayerData>[] = [];
	let y = STACK_ORIGIN;
	for (const line of lines) {
		const { patch, widthFactor } = buildDialogueBubble(line.text, line.kind);
		const layer = createTextLayer(STACK_ORIGIN, y, patch, BUBBLE_NAMES[line.kind]);
		fitTextLayer(layer, { force: true, anchor: 'topLeft' });
		if (widthFactor !== 1) {
			layer.transform.size = { width: layer.width * widthFactor, height: layer.height };
			layer.touch();
		}
		out.push(layer);
		y += layer.height + STACK_GAP;
	}
	return out;
}

/* ---------- placing bubbles by faces ---------- */

const overlap = (a: Rect, b: Rect): number =>
	Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/**
 * Finds a place for each bubble beside its face: left, right or above (below as a last resort),
 * preferring the side with more room, kept inside the panel and off faces and other bubbles.
 *
 * Everything is in the panel's own space. `bubbles[i].face` is an index into `faces`.
 * `fixed` are boxes that must be avoided but are not moved. Returns one top-left corner per bubble.
 */
export function placeBesideFaces(panel: Size, faces: Rect[], bubbles: { size: Size; face: number }[], fixed: Rect[] = [], margin = 16): Vec[] {
	const placed: Rect[] = [...fixed];
	const out: Vec[] = [];
	const fit = (v: number, size: number, extent: number): number => {
		const lo = margin;
		const hi = extent - margin - size;
		return hi < lo ? (extent - size) / 2 : Math.min(hi, Math.max(lo, v));
	};
	for (const bubble of bubbles) {
		const { width: w, height: h } = bubble.size;
		const f = faces[bubble.face];
		if (!f) {
			out.push({ x: fit(STACK_ORIGIN, w, panel.width), y: fit(STACK_ORIGIN, h, panel.height) });
			continue;
		}
		const gap = Math.max(10, Math.min(f.width, f.height) * 0.3);
		const fcx = f.x + f.width / 2;
		const fcy = f.y + f.height / 2;
		const unit = Math.sqrt(Math.max(1, w * h));
		const rooms = {
			left: f.x - margin - (w + gap),
			right: panel.width - margin - (f.x + f.width) - (w + gap),
			above: f.y - margin - (h + gap),
			below: panel.height - margin - (f.y + f.height) - (h + gap)
		};
		const candidates: { x: number; y: number; side: keyof typeof rooms }[] = [];
		// Beside the face, a little above eye level, level with it, or up at the corner.
		for (const y of [fcy - h * 0.75, fcy - h / 2, f.y - h, fcy - h * 0.25]) {
			candidates.push({ x: f.x - gap - w, y, side: 'left' }, { x: f.x + f.width + gap, y, side: 'right' });
		}
		for (const x of [fcx - w / 2, fcx - w * 0.85, fcx - w * 0.15]) {
			candidates.push({ x, y: f.y - gap - h, side: 'above' }, { x, y: f.y + f.height + gap, side: 'below' });
		}
		const blocked = (box: Rect): number => {
			let area = 0;
			for (const face of faces) area += 2 * overlap(box, face);
			for (const other of placed) area += overlap(box, other);
			return area;
		};
		let best: Vec = { x: fit(candidates[0].x, w, panel.width), y: fit(candidates[0].y, h, panel.height) };
		let bestScore = Infinity;
		let bestBlocked = Infinity;
		for (const c of candidates) {
			const x = fit(c.x, w, panel.width);
			const y = fit(c.y, h, panel.height);
			const covered = blocked({ x, y, width: w, height: h });
			// Covering a face or another bubble is far worse than anything else.
			let score = covered * 10;
			// Being pushed back into the panel means the spot did not really fit.
			score += Math.hypot(x - c.x, y - c.y) * unit * 0.05;
			// More room on that side is better; below the face usually covers the body.
			score -= Math.max(-200, Math.min(200, rooms[c.side])) * unit * 0.02;
			if (c.side === 'below') score += w * h * 0.25;
			if (score < bestScore) {
				bestScore = score;
				bestBlocked = covered;
				best = { x, y };
			}
		}
		if (bestBlocked > 0) {
			// None of the usual spots is free: take the free spot nearest to the face, wherever it is.
			const step = Math.max(8, Math.min(w, h) / 6);
			const maxX = panel.width - margin - w;
			const maxY = panel.height - margin - h;
			let gridScore = bestBlocked * 10;
			for (let y = margin; y <= maxY; y += step) {
				for (let x = margin; x <= maxX; x += step) {
					const covered = blocked({ x, y, width: w, height: h });
					if (covered * 10 >= gridScore) continue;
					const score = covered * 10 + Math.hypot(x + w / 2 - fcx, y + h / 2 - fcy) * 0.001;
					if (score < gridScore) {
						gridScore = score;
						best = { x, y };
					}
				}
			}
		}
		out.push(best);
		placed.push({ x: best.x, y: best.y, width: w, height: h });
	}
	return out;
}

/**
 * Once a panel's picture is there: bubble k belongs to face `k mod faceCount` in reading order.
 * Each bubble is moved beside its face and speech tails are aimed at it. Bubbles the user has
 * already moved or resized are left alone. Returns true when anything changed.
 */
export function arrangeBubbles(
	panel: Layer<PanelLayerData>,
	image: Layer<ImageLayerData>,
	bubbles: Layer<TextLayerData>[],
	order: 'LEFT_TO_RIGHT' | 'RIGHT_TO_LEFT'
): boolean {
	const stored = facesOf(image);
	if (!stored.length || !bubbles.length) return false;
	const sorted = sortFacesReadingOrder(stored, order);
	const ow = image.originalSize.width || image.width || 1;
	const oh = image.originalSize.height || image.height || 1;
	const faceRects = sorted.map((face): Rect => {
		const c = worldToLocal(panel, faceWorldCenter(image, face));
		const width = (face.bbox[2] * image.width) / ow;
		const height = (face.bbox[3] * image.height) / oh;
		return { x: c.x - width / 2, y: c.y - height / 2, width, height };
	});

	const movable: { layer: Layer<TextLayerData>; face: number }[] = [];
	const fixed: Rect[] = [];
	bubbles.forEach((layer, k) => {
		if (layer.container !== panel) return;
		if (layer.textRuntime?.userPositioned || layer.textRuntime?.userResized) {
			fixed.push({ x: layer.transform.x, y: layer.transform.y, width: layer.width, height: layer.height });
			return;
		}
		movable.push({ layer, face: k % sorted.length });
	});
	if (!movable.length) return false;

	const spots = placeBesideFaces(
		{ width: panel.width, height: panel.height },
		faceRects,
		movable.map((m) => ({ size: { width: m.layer.width, height: m.layer.height }, face: m.face })),
		fixed
	);
	movable.forEach(({ layer, face }, i) => {
		layer.transform.x = spots[i].x;
		layer.transform.y = spots[i].y;
		if (layer.data.hasTail) {
			const target = sorted[face];
			layer.data.tailTargetLayerId = image.id;
			// The stored index, as that is what later re-aiming reads.
			layer.data.tailTargetFaceIdx = stored.indexOf(target);
			layer.data.pinToFace = true;
			// Stop the tip at the edge of the face rather than on the nose.
			const reach = Math.min(faceRects[face].width, faceRects[face].height) * 0.45;
			aimTailAt(layer, faceWorldCenter(image, target), { setLength: true, margin: (12 + reach) * (worldScaleOf(panel) || 1) });
		}
		layer.touch();
	});
	return true;
}

/* ---------- prompts ---------- */

const NO_TEXT_SENTENCE = 'Leave the picture free of any text: no lettering, captions, sound effects or speech bubbles.';
const NO_TEXT_NEGATIVE = 'text, lettering, speech bubble, caption, watermark, signature';

function letteringSentence(lines: Line[]): string {
	if (!lines.length) return NO_TEXT_SENTENCE;
	const label: Record<DialogueKind, string> = { speech: 'a speech bubble', thought: 'a thought bubble', sfx: 'a hand-drawn sound effect' };
	const parts = lines.map((l, i) => `(${i + 1}) ${label[l.kind]} reading "${l.text.replace(/"/g, "'")}"`);
	return `Draw the dialogue into the picture as comic lettering, clearly legible and spelled exactly as written, in reading order: ${parts.join('; ')}. Add no other text.`;
}

const joinSentences = (head: string, sentences: string[]): string => {
	const body = head.trim().replace(/[,\s]+$/, '');
	const tail = sentences.filter(Boolean).join(' ');
	if (!tail) return body;
	if (!body) return tail;
	return `${body}${/[.!?]$/.test(body) ? '' : '.'} ${tail}`;
};

/** The image prompt for one panel (spec section 10, step 6). */
export function buildPanelPrompt(o: { base: string; tags: string; panelPrompt: string; legend: string; lines: Line[]; embedDialogue: boolean }): string {
	const head = [o.base.trim(), o.panelPrompt.replace(/_/g, ' ').trim(), o.tags.trim()]
		.map((part) => part.replace(/^[,\s]+|[,\s]+$/g, ''))
		.filter(Boolean)
		.join(', ');
	return joinSentences(head, [o.legend, o.embedDialogue ? letteringSentence(o.lines) : NO_TEXT_SENTENCE]);
}

function castOf(plan: StoryPanelPlan, characters: Character[]): Character[] {
	if (!Array.isArray(plan.charactersPresent)) return characters;
	// The planner says nobody from the list is in this panel.
	if (!plan.charactersPresent.length) return [];
	const names = new Set(plan.charactersPresent.map((n) => String(n).trim().toLowerCase()));
	const cast = characters.filter((c) => names.has(c.name.trim().toLowerCase()));
	return cast.length ? cast : characters;
}

function normalisePlan(raw: Partial<StoryPanelPlan> | null | undefined): StoryPanelPlan {
	const plan: StoryPanelPlan = {
		prompt: typeof raw?.prompt === 'string' ? raw.prompt : '',
		description: typeof raw?.description === 'string' ? raw.description : '',
		charactersPresent: Array.isArray(raw?.charactersPresent) ? raw.charactersPresent.map(String) : [],
		dialogue: Array.isArray(raw?.dialogue) ? raw.dialogue.map(String) : []
	};
	if (Array.isArray(raw?.dialogueLineKinds)) plan.dialogueLineKinds = [...raw.dialogueLineKinds];
	return plan;
}

function describeFailure(err: unknown): string {
	if (err instanceof ApiFailure) {
		switch (err.code) {
			case 'timeout':
				return 'Planning the story took too long. Nothing was changed; try again, or shorten the story.';
			case 'network':
				return 'The server could not be reached. Check your connection and try again.';
			case 'insufficient_credits':
				return 'You do not have enough credits to plan a story.';
			case 'unauthorized':
				return 'You are signed out. Sign in again and retry.';
			default:
				return err.message || 'The story could not be planned.';
		}
	}
	return err instanceof Error && err.message ? err.message : 'The story could not be planned.';
}

/* ---------- the whole flow ---------- */

const MAX_STORY_CHARS = 12_000;

export async function generateStoryPage(manager: GenerationManager, opts: StoryOptions): Promise<StoryResult> {
	const editor = manager.editor;
	const state = editor.state;
	const stop = (error: string, kind: 'error' | 'info' = 'error'): StoryResult => {
		editor.notify({ kind, message: error });
		return { ok: false, panels: 0, error };
	};

	const story = (opts.story ?? '').trim();
	if (!story) return stop('Write the story first.', 'info');
	if (story.length > MAX_STORY_CHARS) return stop(`The story is too long. Keep it under ${MAX_STORY_CHARS.toLocaleString('en-US')} characters.`);
	const model = manager.modelInfo(opts.model || opts.preset?.model || manager.models.defaultModel);
	if (!model) return stop('Pick a model first.');

	// 1. The panels that take part.
	const page = state.page;
	const before = storyPanels(state.panels());
	if (!before.length && !opts.wholePage) return stop('This page has no panels yet. Pick a page layout first, then generate the story.', 'info');

	const writeDialogue = !!opts.writeDialogue;
	const canLetter = LETTERING_FAMILIES.includes(model.family);
	const embedDialogue = writeDialogue && !!opts.embedDialogue && canLetter;
	if (writeDialogue && opts.embedDialogue && !canLetter) {
		editor.notify({ kind: 'info', message: `${model.name} cannot draw lettering, so the dialogue will be added as speech bubbles.` });
	}

	// 2. Ask for the plan.
	const preset = opts.preset;
	const base = (preset?.basePrompt ?? '').trim();
	const tags = (preset?.tags ?? '').trim();
	const loras = model.supportsLoras ? (preset?.loras ?? []).slice(0, 8) : [];
	const characters = (opts.characters ?? []).slice(0, 16);
	const pageRefs = (opts.referenceImageIds ?? []).filter((id) => !!id && !isLocalImageId(id));
	const request: StoryRequest = {
		story,
		panelCount: Math.max(1, before.length),
		model: model.id,
		writeDialogue,
		embedDialogue,
		wholePage: !!opts.wholePage,
		readingOrder: state.config.readingOrder
	};
	if (base) request.basePrompt = base.slice(0, 2000);
	if (tags) request.tags = tags.slice(0, 1000);
	if (loras.length) request.loras = loras;
	if (characters.length) {
		request.characters = characters.map((c) => ({
			id: c.id,
			name: c.name.slice(0, 80),
			description: (c.description ?? '').slice(0, 2000),
			imageIds: (c.imageIds ?? []).filter((id) => !isLocalImageId(id)).slice(0, 24)
		}));
	}
	if (pageRefs.length) request.referenceImageIds = pageRefs.slice(0, 32);
	if (opts.language) request.language = opts.language.slice(0, 40);
	// What the user wrote on the panels themselves, by reading order.
	const descriptions = before.map((panel) => (panel.data.description ?? '').trim().slice(0, 1000));
	if (descriptions.some(Boolean)) request.panelDescriptions = descriptions;

	let reply: StoryResponse;
	try {
		reply = await api.post<StoryResponse>(ROUTES.story, request, { timeoutMs: STORY_TIMEOUT_MS, keys: true });
	} catch (err) {
		manager.creditsChanged();
		return stop(describeFailure(err));
	}
	manager.creditsChanged();

	// 3. One entry per panel.
	const plans = (Array.isArray(reply?.panels) ? reply.panels : []).map(normalisePlan).filter((p) => p.prompt.trim() || p.description.trim());
	if (!plans.length) return stop('The story planner came back empty. Try again, or give it a little more to work with.');
	if (state.page !== page || !state.pages.includes(page)) {
		return stop('You moved to another page while the story was being planned, so nothing was placed. Go back to the page and try again.');
	}

	// Whole page: one panel that fills the page. Done only now, so a failed request changes nothing.
	if (opts.wholePage) editor.applyPreset(0);
	const panels = storyPanels(state.panels());
	if (!panels.length) return stop('This page has no panels any more. Pick a page layout first.', 'info');

	// 5. Entry i goes to the i-th panel in reading order; extra entries are dropped.
	const count = Math.min(plans.length, panels.length);
	const jobs = panels.slice(0, count).map((panel, i) => {
		const plan = plans[i];
		const lines = writeDialogue ? dialogueLines(plan) : [];
		// 8. Bubbles, unless the lettering is drawn by the model.
		const bubbles = embedDialogue ? [] : buildBubbleStack(lines);
		return { panel, plan, lines, bubbles };
	});

	// 4. Out with the old content (and in with the bubbles) as one undo step.
	state.execute(
		new CompositeCommand(
			'Story to page',
			panels.map((panel, i) => new ReplaceClippedCommand(panel.id, jobs[i]?.bubbles ?? [], 'Story to page'))
		)
	);
	const receipt: GenerationReceipt = {
		at: new Date().toISOString(),
		model: model.id,
		panelCount: count,
		cost: Number.isFinite(reply.cost) ? reply.cost : 0,
		debitIds: []
	};
	page.generatedStory = { story, panels: plans.slice(0, count) };
	page.generationReceipt = receipt;
	manager.pageChanged(page);

	// 6 and 7. One picture per panel, as many at once as the limit allows.
	const negativeBase = (opts.negativePrompt ?? preset?.negativePrompt ?? '').trim();
	const negativePrompt = !model.supportsNegativePrompt
		? ''
		: embedDialogue
			? negativeBase
			: [negativeBase, NO_TEXT_NEGATIVE].filter(Boolean).join(', ');

	let skipped = 0;
	const runPanel = async (job: (typeof jobs)[number]): Promise<boolean> => {
		const refs = planReferences(model, castOf(job.plan, characters), pageRefs, state.storyReferenceLimit);
		const params: PromptParams = {
			model: model.id,
			prompt: buildPanelPrompt({ base, tags, panelPrompt: job.plan.prompt || job.plan.description, legend: refs.legend, lines: job.lines, embedDialogue }),
			negativePrompt,
			steps: opts.steps ?? model.defaultSteps,
			guidance: opts.guidance ?? model.defaultGuidance,
			seed: -1,
			count: 1,
			loras,
			referenceImageIds: refs.ids,
			qualityTags: opts.qualityTags ?? true
		};
		const layerId = await manager.generate(params, {
			panelId: job.panel.id,
			select: false,
			onReceipt: (debitId, cost) => {
				if (debitId) receipt.debitIds.push(debitId);
				if (cost) receipt.cost += cost;
				manager.pageChanged(page);
			}
		});
		if (!layerId) return false;
		// 9. The picture is there (and its faces are known): put each bubble by its speaker.
		const image = page.root.find(layerId);
		if (image?.isImage() && arrangeBubbles(job.panel, image, job.bubbles, state.config.readingOrder)) manager.pageChanged(page);
		return true;
	};

	const running: Promise<boolean>[] = [];
	for (const job of jobs) {
		await manager.whenSlotFree();
		// Pictures can only be started on the page that is on screen.
		if (state.page !== page || state.find(job.panel.id) !== job.panel) {
			skipped++;
			continue;
		}
		running.push(runPanel(job).catch(() => false));
	}
	const done = (await Promise.all(running)).filter(Boolean).length;

	if (skipped) {
		editor.notify({
			kind: 'info',
			message: `${skipped} ${skipped === 1 ? 'panel was' : 'panels were'} left empty because the page changed while the story was being drawn.`
		});
	}
	if (done === count) return { ok: true, panels: done };
	const failed = count - done;
	return { ok: false, panels: done, error: `${failed} of ${count} ${count === 1 ? 'panel' : 'panels'} did not get a picture.` };
}
