/**
 * The editor's catalogue models are styles, not real checkpoints. On a hosted service each one
 * becomes a real model plus a short style phrase, so choosing "Ink" still gives black-and-white
 * manga linework on Flux or GPT Image.
 */
export interface StyleHint {
	/** Added to the end of the prompt on services that do not have a matching checkpoint. */
	phrase: string;
	/** Stability AI's style_preset for this look. */
	stabilityPreset?: string;
	/** Fast models where speed matters more than detail. */
	fast?: boolean;
}

export const STYLE_HINTS: Record<string, StyleHint> = {
	'omc-anime-xl': { phrase: 'anime illustration, vibrant colour, clean cel shading', stabilityPreset: 'anime' },
	'omc-ink': { phrase: 'black and white manga ink drawing, screentone shading, no colour', stabilityPreset: 'line-art' },
	'omc-pastel-xl': { phrase: 'soft pastel anime illustration, gentle light, muted colours', stabilityPreset: 'anime' },
	'omc-flux-fast': { phrase: 'comic illustration', stabilityPreset: 'comic-book', fast: true },
	'omc-flux-detail': { phrase: 'detailed comic illustration, rich background', stabilityPreset: 'comic-book' },
	'omc-director': { phrase: 'polished comic panel', stabilityPreset: 'comic-book' },
	'omc-sketchbook': { phrase: 'comic panel', stabilityPreset: 'comic-book', fast: true },
	'omc-sketchbook-pro': { phrase: 'polished comic panel', stabilityPreset: 'comic-book' }
};

export function styleOf(model: string): StyleHint {
	return STYLE_HINTS[model] ?? { phrase: '' };
}

/** The prompt with the catalogue model's style phrase, unless the prompt already says it. */
export function styledPrompt(prompt: string, model: string): string {
	const phrase = styleOf(model).phrase;
	if (!phrase || prompt.toLowerCase().includes(phrase.split(',')[0].toLowerCase())) return prompt;
	return prompt.trim() ? `${prompt.trim().replace(/[.,;\s]+$/, '')}. ${phrase}` : phrase;
}

/** Instruction used when a pose skeleton is passed to a model as a picture. */
export const POSE_INSTRUCTION =
	'The picture of coloured lines on black is an OpenPose skeleton: the lines join the joints (head, shoulders, elbows, wrists, hips, knees, ankles). Draw the character in exactly that pose, placed and framed the same way. Do not draw the skeleton itself.';

export const SKETCH_INSTRUCTION =
	'The black-on-white drawing is a rough sketch. Keep its composition, shapes and placement, and turn it into finished art. Do not copy the rough lines.';

export const ERASE_PROMPT = 'empty background that continues the surrounding scene seamlessly, nothing in the masked area';
