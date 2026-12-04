/**
 * Pose skeletons: the 18-point OpenPose body drawn as coloured limbs and joints. Used on the
 * canvas (editor only) and to build pose control images for generation.
 */
import { POSE_BONES } from '../constants';
import type { Layer } from '../layers';
import type { PoseLayerData } from '../types';
import type { RenderContext } from './types';

/** The usual OpenPose rainbow: limb i and joint i share colour i. */
const POSE_COLOURS: [number, number, number][] = [
	[255, 0, 0],
	[255, 85, 0],
	[255, 170, 0],
	[255, 255, 0],
	[170, 255, 0],
	[85, 255, 0],
	[0, 255, 0],
	[0, 255, 85],
	[0, 255, 170],
	[0, 255, 255],
	[0, 170, 255],
	[0, 85, 255],
	[0, 0, 255],
	[85, 0, 255],
	[170, 0, 255],
	[255, 0, 255],
	[255, 0, 170],
	[255, 0, 85]
];

const colour = (i: number, alpha = 1): string => {
	const [r, g, b] = POSE_COLOURS[i % POSE_COLOURS.length];
	return alpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha})`;
};

export interface PoseDrawOptions {
	/** Limb thickness in layer units. Default 4. */
	lineWidth?: number;
	/** Joint radius in layer units. Default twice the line width. */
	jointRadius?: number;
	/** Fill the layer box first (black for control images). Null or omitted = transparent. */
	background?: string | null;
	/** A dark edge under limbs and joints so the figure reads on white paper. Editor only. */
	halo?: boolean;
}

/**
 * Draws the skeleton in the layer's local space: (0,0)..(width,height), joints at their stored
 * coordinates. Joints stored as negative coordinates, or missing from a person's row, are skipped.
 */
export function drawPoseSkeleton(ctx: RenderContext, layer: Layer<PoseLayerData>, opts: PoseDrawOptions = {}): void {
	const body = layer.data?.body;
	if (opts.background) {
		ctx.fillStyle = opts.background;
		ctx.fillRect(0, 0, layer.width, layer.height);
	}
	if (!body?.candidate?.length) return;
	const lineWidth = opts.lineWidth ?? 4;
	const radius = opts.jointRadius ?? lineWidth * 2;
	const pts = body.candidate;
	// No rows: treat the points as one person in joint order.
	const people = body.subset?.length ? body.subset : [pts.map((_, i) => i)];
	const point = (row: number[], joint: number): [number, number] | null => {
		const idx = row[joint];
		if (idx === undefined || idx < 0) return null;
		const p = pts[idx];
		if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || (p[0] < 0 && p[1] < 0)) return null;
		return p;
	};

	ctx.save();
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';
	for (const row of people) {
		const limbs: { a: [number, number]; b: [number, number]; i: number }[] = [];
		POSE_BONES.forEach(([ja, jb], i) => {
			const a = point(row, ja);
			const b = point(row, jb);
			if (a && b) limbs.push({ a, b, i });
		});
		const joints: { p: [number, number]; i: number }[] = [];
		for (let j = 0; j < 18; j++) {
			const p = point(row, j);
			if (p) joints.push({ p, i: j });
		}

		if (opts.halo) {
			ctx.strokeStyle = 'rgba(15,23,42,0.55)';
			ctx.fillStyle = 'rgba(15,23,42,0.55)';
			ctx.lineWidth = lineWidth + 2.5;
			ctx.beginPath();
			for (const l of limbs) {
				ctx.moveTo(l.a[0], l.a[1]);
				ctx.lineTo(l.b[0], l.b[1]);
			}
			ctx.stroke();
			ctx.beginPath();
			for (const j of joints) {
				ctx.moveTo(j.p[0] + radius + 1.25, j.p[1]);
				ctx.arc(j.p[0], j.p[1], radius + 1.25, 0, Math.PI * 2);
			}
			ctx.fill();
		}

		ctx.lineWidth = lineWidth;
		for (const l of limbs) {
			ctx.strokeStyle = colour(l.i, opts.halo ? 0.95 : 0.6);
			ctx.beginPath();
			ctx.moveTo(l.a[0], l.a[1]);
			ctx.lineTo(l.b[0], l.b[1]);
			ctx.stroke();
		}
		for (const j of joints) {
			ctx.fillStyle = colour(j.i);
			ctx.beginPath();
			ctx.arc(j.p[0], j.p[1], radius, 0, Math.PI * 2);
			ctx.fill();
		}
	}
	ctx.restore();
}
