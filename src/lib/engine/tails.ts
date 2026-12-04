/**
 * Aiming bubble tails at faces (spec 5.7).
 */
import { worldCenter, worldMatrix, worldScaleOf } from './geometry';
import type { Layer } from './layers';
import { clamp, dist, matApply, normalizeAngle } from './math';
import { TAIL_LENGTH_MAX } from './constants';
import type { FaceBox, ImageLayerData, TextLayerData, Vec } from './types';

/** World-space centre of a face box on an image layer. */
export function faceWorldCenter(image: Layer<ImageLayerData>, face: FaceBox): Vec {
	const ow = image.originalSize.width || image.width || 1;
	const oh = image.originalSize.height || image.height || 1;
	const [x, y, w, h] = face.bbox;
	return matApply(worldMatrix(image), {
		x: ((x + w / 2) * image.width) / ow,
		y: ((y + h / 2) * image.height) / oh
	});
}

/** Faces stored for the image layer's current variation. */
export function facesOf(image: Layer<ImageLayerData>): FaceBox[] {
	const id = image.imageId;
	return (id && image.data.faceStore[id]) || [];
}

/**
 * Points a bubble's tail at a world position. The polar angle is converted to the ellipse
 * parameter angle so the tip lies on the centre-to-target line even for flat bubbles, and the
 * tail is shortened so the tip stops short of the target.
 */
export function aimTailAt(bubble: Layer<TextLayerData>, target: Vec, opts: { setLength?: boolean; margin?: number } = {}): void {
	const c = worldCenter(bubble);
	const dx = target.x - c.x;
	const dy = target.y - c.y;
	if (dx === 0 && dy === 0) return;
	const rx = Math.max(1, bubble.width / 2);
	const ry = Math.max(1, bubble.height / 2);
	// Rotate the direction into the bubble's own frame, then convert polar -> parameter angle.
	const rot = -bubble.transform.rotation;
	const lx = dx * Math.cos(rot) - dy * Math.sin(rot);
	const ly = dx * Math.sin(rot) + dy * Math.cos(rot);
	const theta = Math.atan2(ly / ry, lx / rx);
	bubble.data.tailAngle = normalizeAngle(theta + bubble.data.tailGap);
	if (opts.setLength) {
		const scale = worldScaleOf(bubble) || 1;
		const edge = Math.hypot(rx * Math.cos(theta), ry * Math.sin(theta)) * scale;
		const gap = dist(c, target) - edge - (opts.margin ?? 0);
		bubble.data.tailLength = clamp(gap / scale, 12, Math.min(TAIL_LENGTH_MAX, 220));
	}
	bubble.touch();
}

/** Re-aims every pinned bubble under `root` at its target face. Returns how many were aimed. */
export function aimPinnedTails(root: Layer): number {
	let n = 0;
	for (const l of root.walk()) {
		if (!l.isText() || !l.data.pinToFace || !l.data.tailTargetLayerId) continue;
		const target = root.find(l.data.tailTargetLayerId);
		if (!target || !target.isImage()) continue;
		const faces = facesOf(target);
		if (!faces.length) continue;
		const face = faces[(l.data.tailTargetFaceIdx ?? 0) % faces.length];
		aimTailAt(l, faceWorldCenter(target, face));
		n++;
	}
	return n;
}
