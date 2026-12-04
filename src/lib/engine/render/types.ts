import type { Mat } from '../math';

/** Any 2D context the renderer can paint on. */
export type RenderContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Multiplies the context's current transform by an engine matrix. */
export const applyMatrix = (ctx: RenderContext, m: Mat): void => ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
