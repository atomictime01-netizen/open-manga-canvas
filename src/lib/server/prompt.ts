/**
 * Prompt assembly: turns what the user typed into what the image model receives.
 * Tag models (sdxl) get short tag lists; sentence models get one closing sentence.
 */
import type { LoraRef } from '../engine/types';
import type { ModelFamily, ModelInfo } from '../api/contract';
import { findLora } from './models';

const QUALITY_PREFIX: Partial<Record<ModelFamily, string>> = {
	sdxl: 'best quality, clean lineart, detailed illustration'
};

const QUALITY_SUFFIX: Partial<Record<ModelFamily, string>> = {
	flux: 'Drawn as a finished comic illustration with confident linework and a clear focal point.',
	gpt: 'Render it as a polished comic panel with clean linework and consistent character designs.',
	'nano-banana': 'Render it as a polished comic panel with clean linework and consistent character designs.'
};

export const DEFAULT_NEGATIVE_PROMPT =
	'blurry, low resolution, compression artifacts, extra fingers, malformed hands, duplicate limbs, watermark, signature, stray text';

export interface PromptInput {
	prompt: string;
	negativePrompt?: string;
	qualityTags?: boolean;
	loras?: LoraRef[];
}

export interface AssembledPrompt {
	prompt: string;
	/** Empty for models without negative prompts. */
	negativePrompt: string;
	/** The LoRAs that apply to this model, weights clamped. */
	loras: LoraRef[];
}

const tidy = (text: string) => text.replace(/\s+/g, ' ').replace(/\s+,/g, ',').trim();

function joinSentence(prompt: string, sentence: string): string {
	if (!prompt) return sentence;
	return `${/[.!?]$/.test(prompt) ? prompt : `${prompt}.`} ${sentence}`;
}

export function assemblePrompt(model: Pick<ModelInfo, 'family' | 'supportsLoras' | 'supportsNegativePrompt'>, input: PromptInput): AssembledPrompt {
	let prompt = tidy(input.prompt);

	const loras: LoraRef[] = [];
	if (model.supportsLoras) {
		for (const ref of input.loras ?? []) {
			const lora = findLora(ref.id);
			if (!lora || lora.family !== model.family || loras.some((l) => l.id === ref.id)) continue;
			loras.push({ id: ref.id, weight: Math.min(2, Math.max(-1, Number.isFinite(ref.weight) ? ref.weight : 1)) });
			const lower = prompt.toLowerCase();
			const missing = lora.triggerWords.filter((word) => !lower.includes(word.toLowerCase()));
			if (missing.length) prompt = [prompt, ...missing].filter(Boolean).join(', ');
		}
	}

	if (input.qualityTags) {
		const prefix = QUALITY_PREFIX[model.family];
		const suffix = QUALITY_SUFFIX[model.family];
		if (prefix) prompt = [prefix, prompt].filter(Boolean).join(', ');
		if (suffix) prompt = joinSentence(prompt, suffix);
	}

	let negativePrompt = '';
	if (model.supportsNegativePrompt) {
		negativePrompt = tidy(input.negativePrompt ?? '') || DEFAULT_NEGATIVE_PROMPT;
	}

	return { prompt, negativePrompt, loras };
}
