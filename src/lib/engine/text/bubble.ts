/**
 * Bubble geometry (spec 5.2, 5.3). Everything is in layer-local coordinates: the layer box is
 * (0,0)..(size.width,size.height) and the procedural ellipse exactly fills it.
 *
 * Angles are ellipse PARAMETER angles in radians with y pointing down, so pi/2 is the bottom of
 * the bubble and the default tail angle pi/4 is the lower right.
 */
import { TAIL_LENGTH_MAX } from '../constants';
import { clamp, normalizeAngle } from '../math';
import type { Size, TextLayerData, Vec } from '../types';
import { type BubbleStyle, getBubbleStyle } from './styles';

const TAU = Math.PI * 2;

type Wobble = Pick<TextLayerData, 'wobbleAmplitude' | 'wobbleFrequency' | 'wobblePhase'>;
type Tail = Wobble & Pick<TextLayerData, 'hasTail' | 'tailAngle' | 'tailGap' | 'tailLength'>;

/** Ripples per turn. Whole numbers only, so the outline closes on itself. */
const ripples = (d: Wobble): number => (d.wobbleAmplitude ? Math.round(Math.abs(d.wobbleFrequency || 0)) : 0);

/** Point on the bubble outline at parameter angle `theta`, wobble included. */
export function ellipsePoint(size: Size, d: Wobble, theta: number): Vec {
	const rx = size.width / 2;
	const ry = size.height / 2;
	const c = Math.cos(theta);
	const s = Math.sin(theta);
	const amp = d.wobbleAmplitude || 0;
	const w = amp ? amp * Math.sin(ripples(d) * theta + (d.wobblePhase || 0)) : 0;
	return { x: rx + rx * c + w * c, y: ry + ry * s + w * s };
}

/** Unit outward normal of the plain (un-wobbled) ellipse. Zero for a degenerate box. */
export function ellipseNormal(size: Size, theta: number): Vec {
	const rx = size.width / 2;
	const ry = size.height / 2;
	if (!(rx > 0) || !(ry > 0)) return { x: 0, y: 0 };
	const x = Math.cos(theta) / rx;
	const y = Math.sin(theta) / ry;
	const l = Math.hypot(x, y);
	return l === 0 ? { x: 0, y: 0 } : { x: x / l, y: y / l };
}

/**
 * The tail's three points. The opening spans 2 x tailGap of parameter angle, and the tip hangs
 * off the LEFT gap point along the outline's normal there, which gives the tail its lean.
 */
export function tailGeometry(size: Size, d: Tail): { gapL: Vec; gapR: Vec; tip: Vec } {
	const aL = d.tailAngle - d.tailGap;
	const aR = d.tailAngle + d.tailGap;
	const gapL = ellipsePoint(size, d, aL);
	const gapR = ellipsePoint(size, d, aR);
	const n = ellipseNormal(size, aL);
	return { gapL, gapR, tip: { x: gapL.x + d.tailLength * n.x, y: gapL.y + d.tailLength * n.y } };
}

/** Parameter angle of the point on the plain ellipse nearest to `p`. */
export function nearestEllipseAngle(size: Size, p: Vec): number {
	const rx = size.width / 2;
	const ry = size.height / 2;
	const d2 = (t: number): number => {
		const dx = rx + rx * Math.cos(t) - p.x;
		const dy = ry + ry * Math.sin(t) - p.y;
		return dx * dx + dy * dy;
	};
	// Coarse scan, then narrow down inside the best bracket.
	const steps = 360;
	const step = TAU / steps;
	let best = 0;
	let bestD = Infinity;
	for (let i = 0; i < steps; i++) {
		const v = d2(i * step);
		if (v < bestD) {
			bestD = v;
			best = i * step;
		}
	}
	let lo = best - step;
	let hi = best + step;
	for (let i = 0; i < 48; i++) {
		const m1 = lo + (hi - lo) / 3;
		const m2 = hi - (hi - lo) / 3;
		if (d2(m1) < d2(m2)) hi = m2;
		else lo = m1;
	}
	return normalizeAngle((lo + hi) / 2);
}

/**
 * Inverse of tailGeometry for dragging the tip (spec 5.3): the tail angle and length that put
 * the tip at `local`. The gap is not changed by dragging.
 */
export function tailFromPointer(size: Size, d: Tail, local: Vec): { tailAngle: number; tailLength: number } {
	const phi = nearestEllipseAngle(size, local);
	const foot = ellipsePoint(size, d, phi);
	const n = ellipseNormal(size, phi);
	const along = (local.x - foot.x) * n.x + (local.y - foot.y) * n.y;
	return {
		tailAngle: normalizeAngle(phi + d.tailGap),
		tailLength: Math.round(clamp(along, 0, TAIL_LENGTH_MAX))
	};
}

/** Does this text layer use the procedural ellipse (the only style with tail and wobble)? */
export function isProceduralBubble(d: Pick<TextLayerData, 'backgroundType' | 'bubbleStyle'>): boolean {
	return d.backgroundType === 'SPEECH_BUBBLE' && getBubbleStyle(d.bubbleStyle).procedural;
}

/** True when the layer shows a draggable tail. */
export function hasBubbleTail(d: Pick<TextLayerData, 'backgroundType' | 'bubbleStyle' | 'hasTail'>): boolean {
	return isProceduralBubble(d) && !!d.hasTail;
}

/**
 * The procedural bubble as one closed polygon: the body, and the tail when there is one.
 * With a tail the walk starts at the right gap point, goes the long way round to the left gap
 * point, out to the tip and back, so a single fill and stroke cover both without a seam.
 */
export function bubbleOutline(size: Size, d: Tail): Vec[] {
	const freq = ripples(d);
	const pts: Vec[] = [];
	const withTail = !!d.hasTail && d.tailLength > 0;
	if (!withTail) {
		const n = Math.min(2400, Math.max(96, freq * 12));
		for (let i = 0; i < n; i++) pts.push(ellipsePoint(size, d, ((i + 0.5) / n) * TAU));
		return pts;
	}
	const aL = d.tailAngle - d.tailGap;
	const aR = d.tailAngle + d.tailGap;
	const span = normalizeAngle(aL - aR) || TAU;
	const n = Math.min(2400, Math.max(96, Math.ceil((freq * 12 * span) / TAU)));
	for (let i = 0; i <= n; i++) pts.push(ellipsePoint(size, d, aR + (span * i) / n));
	pts.push(tailGeometry(size, d).tip);
	return pts;
}

/** The procedural bubble (style b0): body and tail in one path. */
export function bubblePath(size: Size, d: Tail): Path2D {
	const path = new Path2D();
	const pts = bubbleOutline(size, d);
	pts.forEach((p, i) => (i === 0 ? path.moveTo(p.x, p.y) : path.lineTo(p.x, p.y)));
	path.closePath();
	return path;
}

/** A rectangle with rounded corners. The radius is limited to half the shorter side. */
export function roundedRectPath(size: Size, rounding: number): Path2D {
	const w = size.width;
	const h = size.height;
	const r = clamp(rounding || 0, 0, Math.min(w, h) / 2);
	const path = new Path2D();
	if (r <= 0) {
		path.rect(0, 0, w, h);
		return path;
	}
	path.moveTo(r, 0);
	path.lineTo(w - r, 0);
	path.arcTo(w, 0, w, r, r);
	path.lineTo(w, h - r);
	path.arcTo(w, h, w - r, h, r);
	path.lineTo(r, h);
	path.arcTo(0, h, 0, h - r, r);
	path.lineTo(0, r);
	path.arcTo(0, 0, r, 0, r);
	path.closePath();
	return path;
}

const artCache = new Map<string, Path2D[]>();

/** The parsed paths of an art style, in its nominal box. Built on first use. */
export function artPaths(style: BubbleStyle): Path2D[] {
	let paths = artCache.get(style.id);
	if (!paths) {
		paths = style.paths.map((p) => new Path2D(p.path));
		artCache.set(style.id, paths);
	}
	return paths;
}

/**
 * The shape text is clipped to, for any background type. Null for NONE.
 * Art styles give the union of their paper shapes scaled to the box, or the whole box when the
 * style has no paper (focus lines).
 */
export function backgroundPath(size: Size, d: TextLayerData): Path2D | null {
	if (d.backgroundType === 'RECTANGLE') return roundedRectPath(size, d.rectRounding);
	if (d.backgroundType !== 'SPEECH_BUBBLE') return null;
	const style = getBubbleStyle(d.bubbleStyle);
	if (style.procedural) return bubblePath(size, d);
	const out = new Path2D();
	const paths = artPaths(style);
	const matrix = { a: size.width / style.width, b: 0, c: 0, d: size.height / style.height, e: 0, f: 0 };
	let any = false;
	style.paths.forEach((p, i) => {
		if (p.fill !== 'paper') return;
		out.addPath(paths[i], matrix);
		any = true;
	});
	if (!any) out.rect(0, 0, size.width, size.height);
	return out;
}
