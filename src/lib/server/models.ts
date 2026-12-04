/**
 * The model catalogue, the LoRA list and the price table.
 *
 * The four `family` tags are what the editor uses for its capability rules. The names, ids,
 * defaults and prices here are examples; map each id to a real model in your image
 * provider (see ./providers/http.ts).
 */
import type { LoraInfo, ModelFamily, ModelInfo, ModelsResponse } from '../api/contract';

interface FamilyRules {
	supportsNegativePrompt: boolean;
	supportsLoras: boolean;
	referenceLimit: number;
	canEdit: boolean;
}

export const FAMILY_RULES: Record<ModelFamily, FamilyRules> = {
	sdxl: { supportsNegativePrompt: true, supportsLoras: true, referenceLimit: 4, canEdit: false },
	flux: { supportsNegativePrompt: false, supportsLoras: false, referenceLimit: 0, canEdit: false },
	gpt: { supportsNegativePrompt: false, supportsLoras: false, referenceLimit: 8, canEdit: true },
	'nano-banana': { supportsNegativePrompt: false, supportsLoras: false, referenceLimit: 14, canEdit: true }
};

function model(
	id: string,
	name: string,
	family: ModelFamily,
	description: string,
	defaultSteps: number,
	defaultGuidance: number,
	cost: number,
	slow = false
): ModelInfo {
	return { id, name, family, description, defaultSteps, defaultGuidance, cost, slow, ...FAMILY_RULES[family] };
}

export const MODELS: ModelInfo[] = [
	model('omc-anime-xl', 'Anime XL', 'sdxl', 'All-round colour anime art. Takes tags, negative prompts and LoRAs.', 28, 6, 4),
	model('omc-ink', 'Ink', 'sdxl', 'Black-and-white manga linework with screentone shading.', 30, 7, 4),
	model('omc-pastel-xl', 'Pastel XL', 'sdxl', 'Soft colours and gentle light for quiet, everyday scenes.', 26, 5.5, 4),
	model('omc-flux-fast', 'Flux Fast', 'flux', 'Quick drafts from plain sentences. Good for blocking out a page.', 4, 1, 3),
	model('omc-flux-detail', 'Flux Detail', 'flux', 'Slower, with richer backgrounds and cleaner hands.', 24, 3.5, 8, true),
	model('omc-director', 'Director', 'gpt', 'Follows long written directions and keeps characters consistent across up to 8 reference images.', 1, 1, 12, true),
	model('omc-sketchbook', 'Sketchbook', 'nano-banana', 'Fast instruction edits and reference-driven panels, with up to 14 reference images.', 1, 1, 8),
	model('omc-sketchbook-pro', 'Sketchbook Pro', 'nano-banana', 'The most faithful edits and the sharpest lettering drawn into the art.', 1, 1, 16, true)
];

export const LORAS: LoraInfo[] = [
	{ id: 'lora-screentone', name: 'Screentone Shading', triggerWords: ['screentone shading'], family: 'sdxl' },
	{ id: 'lora-speedlines', name: 'Speed Lines', triggerWords: ['speed lines', 'motion streaks'], family: 'sdxl' },
	{ id: 'lora-chibi', name: 'Chibi Proportions', triggerWords: ['chibi'], family: 'sdxl' },
	{ id: 'lora-watercolour', name: 'Watercolour Wash', triggerWords: ['watercolour wash', 'paper texture'], family: 'sdxl' }
];

export const DEFAULT_MODEL = 'omc-anime-xl';
export const DEFAULT_EDIT_MODEL = 'omc-sketchbook';

/** Charges that do not depend on a model. */
export const FIXED_COSTS = {
	erase: 2,
	upscale2x: 2,
	upscale4x: 4,
	backgroundRemove: 2,
	backgroundReplace: 4,
	story: 2
} as const;

export function modelsResponse(): ModelsResponse {
	return { models: MODELS, loras: LORAS, defaultModel: DEFAULT_MODEL, defaultEditModel: DEFAULT_EDIT_MODEL };
}

export function findModel(id: string): ModelInfo | undefined {
	return MODELS.find((m) => m.id === id);
}

export function findLora(id: string): LoraInfo | undefined {
	return LORAS.find((l) => l.id === id);
}
