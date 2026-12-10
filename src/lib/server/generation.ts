/**
 * The seven paid image routes. Each one validates its request, prices it, checks the text,
 * loads the input images and hands a job to the shared runner (./jobs.ts), which charges the
 * credits and streams the progress.
 */
import type { RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import { COST_HEADER, DEBIT_HEADER, type ImageInput, type ModelInfo } from '../api/contract';
import { fail } from './errors';
import { readJson, requireUser } from './http';
import { ownedImageIds, resolveImageInput, readImageBytes, getOwnedImage, type ResolvedImage } from './images';
import { startJob, type JobSpec } from './jobs';
import { FIXED_COSTS, findModel } from './models';
import { moderate } from './moderation';
import { assemblePrompt } from './prompt';
import { providerName, type BringYourOwnKeys } from '../api/providers';
import { providerForRoute, type JobOp } from './providers';
import { readUserKeys, resolveRoute, workflowOf, type ResolvedRoute } from './providers/keys';

/* ---------- request shapes ---------- */

const MAX_SIDE = 2048;
const MAX_PIXELS = 2048 * 2048;
/** Largest side an upscale may produce. */
const MAX_UPSCALED_SIDE = 4096;
/** Largest source picture an operation accepts, in pixels. */
const MAX_SOURCE_PIXELS = 4096 * 4096;

const imageInput = z.union([
	z.object({ id: z.string().min(1).max(80) }),
	z.object({ dataUrl: z.string().min(16) })
]) satisfies z.ZodType<ImageInput>;

// Sizes may arrive with a fraction (a scaled layer); they are rounded before the range check.
const side = z.number().transform((n) => Math.round(n)).pipe(z.number().int().min(64).max(MAX_SIDE));
const workspaceId = z.string().max(80).nullish();

const generationBase = z.object({
	model: z.string().min(1).max(80),
	prompt: z.string().max(4000),
	negativePrompt: z.string().max(2000).optional(),
	width: side,
	height: side,
	// Out-of-range steps, guidance and seed are brought into range in buildSpec, not refused:
	// a client that sends 0 or -1 for "use the default" still gets a picture.
	steps: z.number().optional(),
	guidance: z.number().optional(),
	seed: z.number().optional(),
	count: z.number().int().min(1).max(4).optional(),
	loras: z.array(z.object({ id: z.string().max(80), weight: z.number().min(-2).max(2) })).max(8).optional(),
	referenceImageIds: z.array(z.string().max(80)).max(32).optional(),
	qualityTags: z.boolean().optional(),
	workspaceId
});

const schemas = {
	txt2img: generationBase.extend({ controlImage: imageInput.optional(), controlType: z.enum(['pose', 'sketch']).optional() }),
	img2img: generationBase.extend({ image: imageInput, strength: z.number().min(0).max(1) }),
	inpaint: generationBase.extend({ image: imageInput, mask: imageInput, strength: z.number().min(0).max(1).optional() }),
	erase: z.object({ image: imageInput, mask: imageInput, workspaceId }),
	upscale: z.object({ image: imageInput, scale: z.union([z.literal(2), z.literal(4)]).optional(), workspaceId }),
	edit: z.object({
		image: imageInput,
		instruction: z.string().trim().min(1).max(4000),
		model: z.string().min(1).max(80),
		referenceImageIds: z.array(z.string().max(80)).max(32).optional(),
		count: z.number().int().min(1).max(4).optional(),
		workspaceId
	}),
	background: z.object({
		image: imageInput,
		mode: z.enum(['remove', 'replace']),
		prompt: z.string().max(4000).optional(),
		workspaceId
	})
};

/* ---------- helpers ---------- */

function requireModel(id: string): ModelInfo {
	const model = findModel(id);
	if (!model) fail(400, 'invalid', `Unknown model "${id}".`);
	return model;
}

async function checkText(...texts: Array<string | undefined>): Promise<void> {
	const verdict = await moderate(...texts);
	if (!verdict.ok) fail(400, 'blocked', verdict.reason);
}

function checkPixels(width: number, height: number): void {
	if (width * height > MAX_PIXELS) fail(400, 'invalid', 'The requested size is too large.');
}

const randomSeed = () => Math.floor(Math.random() * 0x100000000);

/** The seed the client asked for, or a random one when it sent none or a negative number. */
const seedFrom = (seed: number | undefined) => (seed !== undefined && seed >= 0 ? Math.floor(seed) % 0x100000000 : randomSeed());
/** Steps from 1 to 60, or the model's own when the client sent none. */
const stepsFrom = (steps: number | undefined, fallback: number) => (steps !== undefined && steps >= 1 ? Math.min(60, Math.round(steps)) : fallback);
/** Guidance from 0 to 30, or the model's own when the client sent none. */
const guidanceFrom = (guidance: number | undefined, fallback: number) => (guidance !== undefined && guidance >= 0 ? Math.min(30, guidance) : fallback);

/** Load the reference pictures the model may use: the user's own, up to the family's limit. */
async function loadReferences(userId: string, ids: string[] | undefined, limit: number): Promise<Uint8Array[]> {
	if (!ids?.length || limit <= 0) return [];
	const out: Uint8Array[] = [];
	for (const id of (await ownedImageIds(userId, ids)).slice(0, limit)) {
		const record = await getOwnedImage(userId, id);
		const bytes = record ? await readImageBytes(record) : null;
		if (bytes) out.push(bytes);
	}
	return out;
}

/** Sizes for operations that follow the source image, kept inside what a job may draw. */
function sizeFromSource(source: ResolvedImage): { width: number; height: number } {
	return { width: source.info.width, height: source.info.height };
}

/** Load a source image and refuse one too large to work on. */
async function loadSource(userId: string, input: ImageInput): Promise<ResolvedImage> {
	const source = await resolveImageInput(userId, input, 'source image');
	if (source.info.width * source.info.height > MAX_SOURCE_PIXELS) {
		fail(400, 'invalid', 'This image is too large to process. Scale it down to 4096 px or less on a side.');
	}
	return source;
}

type Input = JobSpec['input'];

/** The parts of a job that tools without a picture model (erase, upscale, background) leave empty. */
function noModel(): Pick<Input, 'steps' | 'guidance' | 'count' | 'loras' | 'references' | 'negativePrompt' | 'family'> {
	return { steps: 1, guidance: 1, count: 1, loras: [], references: [], negativePrompt: '', family: null };
}

/* ---------- one builder per operation ---------- */

async function buildSpec(op: JobOp, userId: string, event: RequestEvent): Promise<JobSpec> {
	switch (op) {
		case 'txt2img':
		case 'img2img':
		case 'inpaint': {
			const body = await readJson(event, schemas[op]);
			const model = requireModel(body.model);
			checkPixels(body.width, body.height);
			await checkText(body.prompt, body.negativePrompt);
			const assembled = assemblePrompt(model, body);
			const count = body.count ?? 1;
			const input: Input = {
				op,
				model: model.id,
				family: model.family,
				prompt: assembled.prompt,
				negativePrompt: assembled.negativePrompt,
				width: body.width,
				height: body.height,
				steps: stepsFrom(body.steps, model.defaultSteps),
				guidance: guidanceFrom(body.guidance, model.defaultGuidance),
				seed: seedFrom(body.seed),
				count,
				loras: assembled.loras,
				references: await loadReferences(userId, body.referenceImageIds, model.referenceLimit)
			};
			if ('controlImage' in body && body.controlImage) {
				input.control = (await resolveImageInput(userId, body.controlImage, 'control image')).bytes;
				input.controlType = body.controlType ?? 'pose';
			}
			if ('image' in body) {
				input.source = (await loadSource(userId, body.image)).bytes;
				input.strength = body.strength ?? 0.75;
			}
			if ('mask' in body) input.mask = (await resolveImageInput(userId, body.mask, 'mask')).bytes;
			return {
				userId,
				cost: model.cost * count,
				description: `${model.name}: ${count} image${count === 1 ? '' : 's'}`,
				prompt: body.prompt,
				workspaceId: body.workspaceId,
				input
			};
		}
		case 'erase': {
			const body = await readJson(event, schemas.erase);
			const source = await loadSource(userId, body.image);
			const mask = await resolveImageInput(userId, body.mask, 'mask');
			return {
				userId,
				cost: FIXED_COSTS.erase,
				description: 'Erase',
				prompt: '',
				workspaceId: body.workspaceId,
				input: { ...noModel(), op, model: 'omc-eraser', prompt: '', ...sizeFromSource(source), seed: randomSeed(), source: source.bytes, mask: mask.bytes }
			};
		}
		case 'upscale': {
			const body = await readJson(event, schemas.upscale);
			const scale = body.scale ?? 2;
			const source = await loadSource(userId, body.image);
			if (Math.max(source.info.width, source.info.height) * scale > MAX_UPSCALED_SIDE) {
				fail(400, 'invalid', `This image is too large to upscale ${scale}x (the result may be at most ${MAX_UPSCALED_SIDE} px on a side).`);
			}
			return {
				userId,
				cost: scale === 4 ? FIXED_COSTS.upscale4x : FIXED_COSTS.upscale2x,
				description: `Upscale ${scale}x`,
				prompt: '',
				workspaceId: body.workspaceId,
				input: { ...noModel(), op, model: 'omc-upscaler', prompt: '', ...sizeFromSource(source), seed: randomSeed(), source: source.bytes, scale }
			};
		}
		case 'edit': {
			const body = await readJson(event, schemas.edit);
			const model = requireModel(body.model);
			if (!model.canEdit) fail(400, 'invalid', `${model.name} cannot edit images from an instruction.`);
			await checkText(body.instruction);
			const source = await loadSource(userId, body.image);
			const count = body.count ?? 1;
			return {
				userId,
				cost: model.cost * count,
				description: `${model.name}: edit`,
				prompt: body.instruction,
				workspaceId: body.workspaceId,
				input: {
					op,
					model: model.id,
					family: model.family,
					prompt: body.instruction,
					negativePrompt: '',
					...sizeFromSource(source),
					steps: model.defaultSteps,
					guidance: model.defaultGuidance,
					seed: randomSeed(),
					count,
					loras: [],
					source: source.bytes,
					references: await loadReferences(userId, body.referenceImageIds, model.referenceLimit)
				}
			};
		}
		case 'background': {
			const body = await readJson(event, schemas.background);
			await checkText(body.prompt);
			const source = await loadSource(userId, body.image);
			const replace = body.mode === 'replace';
			return {
				userId,
				cost: replace ? FIXED_COSTS.backgroundReplace : FIXED_COSTS.backgroundRemove,
				description: replace ? 'Replace background' : 'Remove background',
				prompt: body.prompt ?? '',
				workspaceId: body.workspaceId,
				input: {
					...noModel(),
					op,
					model: 'omc-matte',
					prompt: body.prompt ?? '',
					...sizeFromSource(source),
					seed: randomSeed(),
					source: source.bytes,
					mode: body.mode
				}
			};
		}
	}
}

/**
 * Choose the service that draws the job and who pays for it. With the user's own key the job
 * costs no in-app credits (the service bills the user directly); the history line says whose
 * key paid.
 */
export function routeSpec(spec: JobSpec, byok: BringYourOwnKeys | null): ResolvedRoute {
	const workflow = workflowOf(spec.input.op, { controlType: spec.input.controlType, mode: spec.input.mode });
	const route = resolveRoute(workflow, byok);
	spec.provider ??= providerForRoute(route);
	if (route.billing === 'user') {
		spec.cost = 0;
		spec.description = `${spec.description} · your ${providerName(route.provider)} key`;
	} else if (route.billing === 'server' && route.provider !== 'http') {
		spec.description = `${spec.description} · ${providerName(route.provider)}`;
	}
	return route;
}

/**
 * Handle one generation request. Replies at once with a newline-delimited JSON stream; the
 * job itself is detached and finishes even when the browser disconnects.
 * Errors before the charge (400, 402, 404, 429) are plain JSON `ApiError` replies.
 */
export async function handleGeneration(event: RequestEvent, op: JobOp): Promise<Response> {
	const user = requireUser(event);
	const spec = await buildSpec(op, user.id, event);
	routeSpec(spec, readUserKeys(event));
	const job = await startJob(spec);
	return new Response(job.stream, {
		headers: {
			'content-type': 'application/x-ndjson; charset=utf-8',
			'cache-control': 'no-store',
			// Ask reverse proxies not to hold the stream back.
			'x-accel-buffering': 'no',
			[COST_HEADER]: String(job.cost),
			[DEBIT_HEADER]: job.debitId
		}
	});
}
