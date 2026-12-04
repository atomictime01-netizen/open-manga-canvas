/**
 * The canvas renderer: layers, whole frames, selection chrome, pose skeletons and sketch strokes.
 */
export { renderLayer, renderRoot } from './layer';
export { renderScene, renderToCanvas } from './scene';
export type { RenderToCanvasOptions } from './scene';
export { drawSelectionChrome } from './chrome';
export { drawPoseSkeleton } from './pose';
export type { PoseDrawOptions } from './pose';
export { getSketchCanvas } from './sketch';
export type { RenderContext } from './types';
