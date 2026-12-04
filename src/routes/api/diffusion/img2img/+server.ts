import { handleGeneration } from '#lib/server/generation.ts';
import { api } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** POST /api/diffusion/img2img — `Img2ImgRequest`; replies with a stream of `StreamMessage` lines. */
export const POST: RequestHandler = api((event) => handleGeneration(event, 'img2img'));
