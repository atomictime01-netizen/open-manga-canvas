import { handleGeneration } from '#lib/server/generation.ts';
import { api } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** POST /api/diffusion/txt2img — `Txt2ImgRequest`; replies with a stream of `StreamMessage` lines. */
export const POST: RequestHandler = api((event) => handleGeneration(event, 'txt2img'));
