/**
 * The built-in story planner. It uses no network and always gives the same answer for the same
 * story: it cuts the text into beats, one per panel, and reads the dialogue out of each beat.
 * It does not translate; the `language` field of the request is ignored here.
 */
import type { StoryRequest } from '../../api/contract';
import type { Character, DialogueKind, StoryPanelPlan } from '../../engine/types';
import { MAX_LINES_PER_PANEL, type StoryPlanner } from './types';

const TERMINATORS = '.!?。！？…';
const CJK_TERMINATORS = '。！？';
const CLOSERS = '"\'”’」』)';
const ABBREVIATION = /\b(?:Mr|Mrs|Ms|Dr|Prof|St|Sr|Jr|vs|etc)\.$/;

/** Split a story into sentences. Text inside quotation marks or *asterisks* is never cut. */
export function splitSentences(story: string): string[] {
	const out: string[] = [];
	let current = '';
	let inQuote = false;
	let inStars = false;
	const flush = () => {
		const sentence = current.replace(/\s+/g, ' ').trim();
		if (sentence) out.push(sentence);
		current = '';
	};
	const nextVisible = (from: number) => {
		let j = from;
		while (j < story.length && /[ \t]/.test(story[j])) j++;
		return story[j] ?? '';
	};

	for (let i = 0; i < story.length; i++) {
		const c = story[i];
		if (c === '\n' || c === '\r') {
			flush();
			inQuote = false;
			inStars = false;
			continue;
		}
		current += c;
		if (c === '*') {
			inStars = !inStars;
			continue;
		}
		if (inStars) continue;
		if (c === '“' || c === '「' || c === '『') {
			inQuote = true;
			continue;
		}
		const closesQuote = c === '”' || c === '」' || c === '』' || (c === '"' && inQuote);
		if (c === '"' && !inQuote) {
			inQuote = true;
			continue;
		}
		if (closesQuote) {
			inQuote = false;
			// `"Go." Then he left.` is two sentences; `"Go!" she yelled.` is one.
			const endedInside = TERMINATORS.includes(story[i - 1] ?? '');
			const next = nextVisible(i + 1);
			if (endedInside && (next === '' || /[\p{Lu}"“「『*]/u.test(next))) flush();
			continue;
		}
		if (inQuote || !TERMINATORS.includes(c)) continue;
		// Take any further terminators and closing marks with this sentence.
		while (i + 1 < story.length && (TERMINATORS + CLOSERS).includes(story[i + 1]) && !(story[i + 1] === '"' && !inQuote)) {
			current += story[++i];
		}
		const next = story[i + 1] ?? '';
		const boundary = next === '' || /\s/.test(next) || CJK_TERMINATORS.includes(c);
		if (boundary && !ABBREVIATION.test(current)) flush();
	}
	flush();
	return out;
}

/** Cut a sentence at its clause breaks (outside quotes), for stories shorter than the page. */
function splitClauses(sentence: string): string[] {
	const parts: string[] = [];
	let current = '';
	let inQuote = false;
	for (let i = 0; i < sentence.length; i++) {
		const c = sentence[i];
		current += c;
		if ('"“”「」『』*'.includes(c)) inQuote = c === '"' || c === '*' ? !inQuote : '“「『'.includes(c);
		if (inQuote) continue;
		const rest = sentence.slice(i + 1);
		const breakHere =
			((c === ';' || c === '—' || c === '、') && rest.trim().length > 0) ||
			(c === ',' && /^\s+(?:and|but|then|while|so|as)\b/i.test(rest));
		if (breakHere && current.trim().split(/\s+/).length >= 3 && rest.trim().split(/\s+/).length >= 3) {
			parts.push(current.replace(/[;,—、]\s*$/, '').trim());
			current = '';
		}
	}
	if (current.trim()) parts.push(current.trim());
	return parts.length > 1 ? parts : [sentence];
}

interface Beat {
	text: string;
	/** True when the story ran out and this panel repeats the beat before it from a new angle. */
	echo: boolean;
}

/** Spread the story over `count` panels: whole sentences grouped evenly, in order. */
export function splitIntoBeats(story: string, count: number): Beat[] {
	let units = splitSentences(story);
	if (units.length === 0) units = [story.trim() || 'A quiet moment'];

	// Too few sentences: cut the longest ones at clause breaks until there are enough.
	while (units.length < count) {
		let best = -1;
		let bestParts: string[] = [];
		units.forEach((unit, index) => {
			const parts = splitClauses(unit);
			if (parts.length > 1 && (best < 0 || unit.length > units[best].length)) {
				best = index;
				bestParts = parts;
			}
		});
		if (best < 0) break;
		units.splice(best, 1, ...bestParts);
	}

	const n = units.length;
	if (n >= count) {
		return Array.from({ length: count }, (_, i) => ({
			text: units.slice(Math.floor((i * n) / count), Math.floor(((i + 1) * n) / count)).join(' '),
			echo: false
		}));
	}
	// Still too few: some panels show the same beat again as a reaction or detail shot.
	let previous = -1;
	return Array.from({ length: count }, (_, i) => {
		const index = Math.floor((i * n) / count);
		const beat = { text: units[index], echo: index === previous };
		previous = index;
		return beat;
	});
}

export interface DialogueLine {
	text: string;
	kind: DialogueKind;
}

const QUOTED = /"([^"\n]{1,400})"|“([^”\n]{1,400})”|「([^」\n]{1,400})」|『([^』\n]{1,400})』/g;
const STARRED = /\*([^*\n]{1,400})\*/g;
const LOUD_WORD = /(?<![\p{L}\p{N}])[A-Z]{2,}(?:[- ][A-Z]{2,}){0,2}!*(?![\p{Ll}])/gu;
const THINKING_BEFORE = /\b(?:thinks?|thought|thinking|wonders?|wondered|wondering|muses?|mused)\b[^.!?]*$/i;
const THINKING_AFTER = /^[\s,]*(?:[\p{L}'’-]+\s+){0,3}(?:thinks?|thought|wonders?|wondered|muses?|mused)\b/iu;

const ONOMATOPOEIA = new Set(
	'BANG BOOM CRASH SMASH THUD WHAM POW ZAP WHOOSH SWOOSH SLAM CLANG CLICK CRACK SNAP SPLASH THUMP RUMBLE ROAR BUZZ HISS SCREECH KABOOM KNOCK RING DING BEEP CREAK DRIP GASP SIGH GROWL WHACK ZOOM FWOOSH TAP CRUNCH POP SLASH CLASH BAM'.split(' ')
);
const NOT_SOUNDS = new Set('USA NASA FBI CIA DNA CEO UFO NYC LED USB GPS ATM DIY FAQ VIP THE AND'.split(' '));

function isSoundEffect(token: string): boolean {
	const words = token.replace(/!+$/, '').split(/[- ]/);
	if (words.some((w) => NOT_SOUNDS.has(w))) return false;
	if (token.endsWith('!')) return words.some((w) => w.length >= 3);
	// Without an exclamation mark, only known sounds and stretched ones (BOOOM, RRRING) count.
	return words.every((w) => ONOMATOPOEIA.has(w) || /(.)\1\1/.test(w));
}

/**
 * Pull the spoken lines out of a beat.
 *   "quoted text"                         -> speech
 *   *text in asterisks*, or a quote next to "thinks" / "thought" / "wonders" -> thought
 *   BANG!  CRASH  (capitals, outside quotes) -> sfx
 * Returns the lines in reading order and the beat with the lines taken out.
 */
export function extractDialogue(text: string): { lines: DialogueLine[]; narration: string } {
	const found: Array<DialogueLine & { start: number; end: number }> = [];

	let previousEnd = 0;
	for (const match of text.matchAll(QUOTED)) {
		const start = match.index;
		const end = start + match[0].length;
		const inner = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? '').trim().replace(/,$/, '');
		if (inner) {
			const before = text.slice(Math.max(previousEnd, start - 60), start);
			const after = text.slice(end, end + 48);
			const thought = THINKING_BEFORE.test(before) || THINKING_AFTER.test(after);
			found.push({ text: inner, kind: thought ? 'thought' : 'speech', start, end });
		}
		previousEnd = end;
	}
	for (const match of text.matchAll(STARRED)) {
		const inner = match[1].trim();
		if (inner) found.push({ text: inner, kind: 'thought', start: match.index, end: match.index + match[0].length });
	}

	// Blank out what was found (keeping positions), then look for sound effects in the rest.
	const blank = (from: string, start: number, end: number) => from.slice(0, start) + ' '.repeat(end - start) + from.slice(end);
	let rest = text;
	for (const line of found) rest = blank(rest, line.start, line.end);
	for (const match of rest.matchAll(LOUD_WORD)) {
		if (isSoundEffect(match[0])) {
			found.push({ text: match[0], kind: 'sfx', start: match.index, end: match.index + match[0].length });
		}
	}
	for (const line of found) if (line.kind === 'sfx') rest = blank(rest, line.start, line.end);

	found.sort((a, b) => a.start - b.start);
	const narration = rest
		.replace(/\s+/g, ' ')
		.replace(/\s+([,.;:!?])/g, '$1')
		.replace(/([,;:])(?:\s*[,;:.])+/g, '$1')
		.replace(/^[\s,;:.!?-]+|[\s,;:-]+$/g, '')
		.trim();

	return { lines: found.slice(0, MAX_LINES_PER_PANEL).map(({ text: t, kind }) => ({ text: t, kind })), narration };
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The characters whose name (or first name) appears in the text. */
export function charactersIn(text: string, characters: Character[]): Character[] {
	return characters.filter((character) => {
		const name = character.name.trim();
		if (!name) return false;
		const first = name.split(/\s+/)[0];
		return [name, first].some((candidate) => {
			if (candidate.length < 2) return false;
			// Word boundaries only mean something for scripts that use spaces.
			return /^[\p{Script=Latin}\p{N}\s'’.-]+$/u.test(candidate)
				? new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(candidate)}(?![\\p{L}\\p{N}])`, 'iu').test(text)
				: text.includes(candidate);
		});
	});
}

const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);
const lowerFirst = (text: string) => (/^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text);

const MIDDLE_SHOTS = ['medium shot', 'over-the-shoulder shot', 'low-angle shot', 'three-quarter view'];
const ECHO_SHOTS = ['reaction close-up', 'detail insert shot', 'silent wide shot'];

function chooseShot(index: number, total: number, beat: Beat, lines: DialogueLine[]): string {
	if (beat.echo) return ECHO_SHOTS[index % ECHO_SHOTS.length];
	if (lines.some((line) => line.kind === 'sfx')) return 'dynamic action shot, dramatic angle';
	if (index === 0 && total > 1) return 'wide establishing shot';
	if (lines.filter((line) => line.kind === 'speech').length >= 2) return 'two-shot, medium framing';
	if (lines.some((line) => line.kind === 'thought')) return 'close-up, pensive expression';
	if (index === total - 1 && total > 2) return 'close-up, closing beat';
	return MIDDLE_SHOTS[index % MIDDLE_SHOTS.length];
}

function letteringNote(line: DialogueLine): string {
	if (line.kind === 'sfx') return `sound effect lettering "${line.text}"`;
	return `${line.kind === 'thought' ? 'thought' : 'speech'} bubble reading "${line.text}"`;
}

/** Plan each panel of a page. */
function planPanels(request: StoryRequest, count: number): StoryPanelPlan[] {
	const characters = request.characters ?? [];
	const beats = splitIntoBeats(request.story, count);
	let carried: Character[] = [];

	return beats.map((beat, index) => {
		const { lines, narration } = extractDialogue(beat.text);
		let present = charactersIn(beat.text, characters);
		if (present.length === 0 && /\b(?:he|she|they|him|her|them|his|their)\b/i.test(beat.text)) present = carried;
		if (present.length > 0) carried = present;

		const names = present.map((c) => c.name);
		const action = narration || (names.length ? `${names.join(' and ')} talking` : 'the characters talking');
		const note = request.panelDescriptions?.[index]?.trim();
		const parts = [chooseShot(index, count, beat, lines)];
		if (note) parts.push(clip(note, 200));
		parts.push(clip(lowerFirst(action.replace(/[.!?。]+$/, '')), 260));
		for (const character of present) {
			const look = character.description.trim();
			parts.push(look ? `${character.name} (${clip(look, 90)})` : character.name);
		}
		const spoken = request.writeDialogue && !beat.echo ? lines : [];
		if (request.embedDialogue) for (const line of spoken) parts.push(letteringNote(line));

		const plan: StoryPanelPlan = {
			prompt: parts.join(', '),
			description: clip(narration || spoken[0]?.text || beat.text, 160),
			charactersPresent: names,
			dialogue: spoken.map((line) => line.text)
		};
		if (spoken.length) plan.dialogueLineKinds = spoken.map((line) => line.kind);
		return plan;
	});
}

/** One entry that describes the whole page as a single picture. */
function planWholePage(request: StoryRequest): StoryPanelPlan {
	const sentences = splitSentences(request.story).length;
	const count = request.panelCount > 1 ? request.panelCount : Math.min(6, Math.max(1, sentences >= 3 ? sentences : 3));
	const panels = planPanels({ ...request, embedDialogue: request.embedDialogue }, count);
	const order = request.readingOrder === 'RIGHT_TO_LEFT' ? 'right to left' : 'left to right';
	const names = [...new Set(panels.flatMap((panel) => panel.charactersPresent))];
	const dialogue: string[] = [];
	const kinds: DialogueKind[] = [];
	for (const panel of panels) {
		panel.dialogue.forEach((line, i) => {
			if (dialogue.length >= MAX_LINES_PER_PANEL * 2) return;
			dialogue.push(line);
			kinds.push(panel.dialogueLineKinds?.[i] ?? 'speech');
		});
	}
	const plan: StoryPanelPlan = {
		prompt: [
			`full comic page with ${count} panels separated by clean gutters, read ${order}`,
			...panels.map((panel, i) => `panel ${i + 1}: ${panel.prompt}`)
		].join('; '),
		description: clip(panels.map((panel) => panel.description).join(' / '), 240),
		charactersPresent: names,
		dialogue
	};
	if (dialogue.length) plan.dialogueLineKinds = kinds;
	return plan;
}

/** Plan a story without any outside service. */
export function planStoryLocally(request: StoryRequest): StoryPanelPlan[] {
	if (request.wholePage) return [planWholePage(request)];
	return planPanels(request, Math.max(1, Math.floor(request.panelCount)));
}

export const localPlanner: StoryPlanner = {
	name: 'local',
	plan: async (request) => planStoryLocally(request)
};
