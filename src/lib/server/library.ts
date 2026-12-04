/**
 * The user's library: characters, comic style presets and saved prompts.
 */
import { z } from 'zod';
import type { ComicPreset, SavedPrompt } from '../api/contract';
import type { Character } from '../engine/types';
import { fail } from './errors';
import { ownedImageIds } from './images';
import { getStore, isSafeId, newId, type CharacterRecord, type PresetRecord, type PromptRecord } from './store';

/* ---------- request shapes ---------- */

const characterFields = {
	name: z.string().trim().min(1).max(80),
	description: z.string().trim().max(2000),
	imageIds: z.array(z.string().max(80)).max(24)
};
export const characterInputSchema = z.object({
	name: characterFields.name,
	description: characterFields.description.default(''),
	imageIds: characterFields.imageIds.default([])
});
/** For PUT and PATCH: any subset of the fields. */
export const characterPatchSchema = z.object(characterFields).partial();
export type CharacterInput = z.input<typeof characterInputSchema>;

const presetFields = {
	name: z.string().trim().min(1).max(80),
	basePrompt: z.string().trim().max(2000),
	tags: z.string().trim().max(1000),
	negativePrompt: z.string().trim().max(1000),
	model: z.string().trim().min(1).max(80),
	loras: z.array(z.object({ id: z.string().max(80), weight: z.number().min(-2).max(2) })).max(8)
};
export const presetInputSchema = z.object({
	name: presetFields.name,
	basePrompt: presetFields.basePrompt.default(''),
	tags: presetFields.tags.default(''),
	negativePrompt: presetFields.negativePrompt.default(''),
	model: presetFields.model,
	loras: presetFields.loras.default([])
});
export const presetPatchSchema = z.object(presetFields).partial();
export type ComicPresetInput = z.input<typeof presetInputSchema>;

const promptFields = {
	name: z.string().trim().min(1).max(80),
	prompt: z.string().trim().min(1).max(4000),
	negativePrompt: z.string().trim().max(2000)
};
export const promptInputSchema = z.object({
	name: promptFields.name,
	prompt: promptFields.prompt,
	negativePrompt: promptFields.negativePrompt.default('')
});
export const promptPatchSchema = z.object(promptFields).partial();
export type SavedPromptInput = z.input<typeof promptInputSchema>;

/* ---------- characters ---------- */

const toCharacter = (r: CharacterRecord): Character => ({
	id: r.id,
	name: r.name,
	description: r.description,
	imageIds: r.imageIds
});

export async function listCharacters(userId: string): Promise<Character[]> {
	const rows = await getStore().characters.filter((c) => c.ownerId === userId);
	rows.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
	return rows.map(toCharacter);
}

export async function getCharacter(userId: string, id: string): Promise<Character> {
	const row = isSafeId(id) ? await getStore().characters.get(id) : undefined;
	if (!row || row.ownerId !== userId) fail(404, 'not_found', 'Character not found.');
	return toCharacter(row);
}

export async function createCharacter(userId: string, input: z.output<typeof characterInputSchema>): Promise<Character> {
	const row: CharacterRecord = {
		id: newId(),
		ownerId: userId,
		name: input.name,
		description: input.description,
		// Reference pictures must be the user's own stored images.
		imageIds: await ownedImageIds(userId, input.imageIds),
		createdAt: new Date().toISOString()
	};
	await getStore().characters.put(row);
	return toCharacter(row);
}

export async function updateCharacter(
	userId: string,
	id: string,
	input: Partial<z.output<typeof characterInputSchema>>
): Promise<Character> {
	await getCharacter(userId, id);
	const patch: Partial<CharacterRecord> = {};
	if (input.name !== undefined) patch.name = input.name;
	if (input.description !== undefined) patch.description = input.description;
	if (input.imageIds !== undefined) patch.imageIds = await ownedImageIds(userId, input.imageIds);
	const next = await getStore().characters.update(id, patch);
	if (!next) fail(404, 'not_found', 'Character not found.');
	return toCharacter(next);
}

export async function deleteCharacter(userId: string, id: string): Promise<void> {
	await getCharacter(userId, id);
	await getStore().characters.delete(id);
}

/* ---------- comic presets ---------- */

/** Starter styles every account sees. They cannot be changed or deleted. */
export const BUILT_IN_PRESETS: ComicPreset[] = [
	{
		id: 'builtin-shonen-action',
		name: 'Shonen Action',
		basePrompt: 'high-energy action manga page, bold black inks, dramatic foreshortening, strong silhouettes',
		tags: 'dynamic angle, speed lines, impact frames, heavy contrast, screentone shading',
		negativePrompt: 'soft focus, pastel colours, static pose, photo, 3d render',
		model: 'omc-ink',
		loras: [{ id: 'lora-speedlines', weight: 0.7 }],
		builtIn: true
	},
	{
		id: 'builtin-soft-slice-of-life',
		name: 'Soft Slice of Life',
		basePrompt: 'gentle everyday comic, warm afternoon light, rounded shapes, relaxed expressions',
		tags: 'soft colours, clean thin lineart, cosy interior, shallow depth, calm mood',
		negativePrompt: 'harsh shadows, gore, heavy black fills, gritty texture',
		model: 'omc-pastel-xl',
		loras: [],
		builtIn: true
	},
	{
		id: 'builtin-noir-ink',
		name: 'Noir Ink',
		basePrompt: 'black and white crime comic, deep pools of shadow, rain-slick streets, hard rim light',
		tags: 'monochrome, high contrast, venetian blind shadows, low camera, cigarette smoke haze',
		negativePrompt: 'colour, bright daylight, cute style, pastel',
		model: 'omc-ink',
		loras: [{ id: 'lora-screentone', weight: 0.6 }],
		builtIn: true
	},
	{
		id: 'builtin-pastel-fantasy',
		name: 'Pastel Fantasy',
		basePrompt: 'storybook fantasy comic, floating islands and glowing flora, airy pastel palette',
		tags: 'watercolour texture, sparkling light, flowing fabric, wide scenic view, gentle gradients',
		negativePrompt: 'dark palette, horror, harsh inks, modern city',
		model: 'omc-anime-xl',
		loras: [{ id: 'lora-watercolour', weight: 0.8 }],
		builtIn: true
	}
];

const toPreset = (r: PresetRecord): ComicPreset => ({
	id: r.id,
	name: r.name,
	basePrompt: r.basePrompt,
	tags: r.tags,
	negativePrompt: r.negativePrompt,
	model: r.model,
	loras: r.loras,
	builtIn: false
});

const isBuiltIn = (id: string) => BUILT_IN_PRESETS.some((p) => p.id === id);

/** Built-in presets first, then the user's own in the order they were made. */
export async function listPresets(userId: string): Promise<ComicPreset[]> {
	const rows = await getStore().presets.filter((p) => p.ownerId === userId);
	rows.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
	return [...BUILT_IN_PRESETS, ...rows.map(toPreset)];
}

export async function getPreset(userId: string, id: string): Promise<ComicPreset> {
	const builtIn = BUILT_IN_PRESETS.find((p) => p.id === id);
	if (builtIn) return builtIn;
	const row = isSafeId(id) ? await getStore().presets.get(id) : undefined;
	if (!row || row.ownerId !== userId) fail(404, 'not_found', 'Preset not found.');
	return toPreset(row);
}

export async function createPreset(userId: string, input: z.output<typeof presetInputSchema>): Promise<ComicPreset> {
	const row: PresetRecord = { id: newId(), ownerId: userId, ...input, createdAt: new Date().toISOString() };
	await getStore().presets.put(row);
	return toPreset(row);
}

function refuseBuiltIn(id: string): void {
	if (isBuiltIn(id)) fail(403, 'forbidden', 'Built-in presets cannot be changed. Save a copy instead.');
}

export async function updatePreset(
	userId: string,
	id: string,
	input: Partial<z.output<typeof presetInputSchema>>
): Promise<ComicPreset> {
	refuseBuiltIn(id);
	await getPreset(userId, id);
	const next = await getStore().presets.update(id, input);
	if (!next) fail(404, 'not_found', 'Preset not found.');
	return toPreset(next);
}

export async function deletePreset(userId: string, id: string): Promise<void> {
	refuseBuiltIn(id);
	await getPreset(userId, id);
	await getStore().presets.delete(id);
}

/* ---------- saved prompts ---------- */

const toPrompt = (r: PromptRecord): SavedPrompt => ({
	id: r.id,
	name: r.name,
	prompt: r.prompt,
	negativePrompt: r.negativePrompt,
	createdAt: r.createdAt
});

/** Newest first. */
export async function listPrompts(userId: string): Promise<SavedPrompt[]> {
	const rows = await getStore().prompts.filter((p) => p.ownerId === userId);
	rows.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
	return rows.map(toPrompt);
}

export async function getPrompt(userId: string, id: string): Promise<SavedPrompt> {
	const row = isSafeId(id) ? await getStore().prompts.get(id) : undefined;
	if (!row || row.ownerId !== userId) fail(404, 'not_found', 'Saved prompt not found.');
	return toPrompt(row);
}

export async function createPrompt(userId: string, input: z.output<typeof promptInputSchema>): Promise<SavedPrompt> {
	const row: PromptRecord = { id: newId(), ownerId: userId, ...input, createdAt: new Date().toISOString() };
	await getStore().prompts.put(row);
	return toPrompt(row);
}

export async function updatePrompt(
	userId: string,
	id: string,
	input: Partial<z.output<typeof promptInputSchema>>
): Promise<SavedPrompt> {
	await getPrompt(userId, id);
	const next = await getStore().prompts.update(id, input);
	if (!next) fail(404, 'not_found', 'Saved prompt not found.');
	return toPrompt(next);
}

export async function deletePrompt(userId: string, id: string): Promise<void> {
	await getPrompt(userId, id);
	await getStore().prompts.delete(id);
}
