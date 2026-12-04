/**
 * Selection chrome (spec 3.4): outline, corner discs, edge bars, rotation handle, tail handle and
 * pose joints. Drawn in world space from the same handle list the tools hit-test, with every
 * size divided by the zoom so it stays the same on screen.
 */
import { CHROME } from '../constants';
import { panelWorldVertices, worldCorners } from '../geometry';
import { type Handle, edgeBarLength, layerHandles } from '../handles';
import type { RenderOptions } from '../host';
import type { Layer } from '../layers';
import { dist, mid } from '../math';
import type { Vec } from '../types';
import type { RenderContext } from './types';

const HANDLE_FILL = '#ffffff';
const HANDLE_SHADOW = 'rgba(15,23,42,0.28)';

function disc(ctx: RenderContext, at: Vec, radius: number, fill: string, stroke: string, strokeWidth: number, px: number): void {
	// A soft offset copy underneath keeps white handles visible on white paper.
	ctx.beginPath();
	ctx.arc(at.x + px, at.y + px, radius, 0, Math.PI * 2);
	ctx.fillStyle = HANDLE_SHADOW;
	ctx.fill();
	ctx.beginPath();
	ctx.arc(at.x, at.y, radius, 0, Math.PI * 2);
	ctx.fillStyle = fill;
	ctx.fill();
	ctx.lineWidth = strokeWidth;
	ctx.strokeStyle = stroke;
	ctx.stroke();
}

function bar(ctx: RenderContext, at: Vec, angle: number, length: number, thickness: number, px: number): void {
	const r = thickness / 2;
	const trace = (dx: number, dy: number): void => {
		const x0 = -length / 2 + dx;
		const y0 = -r + dy;
		ctx.beginPath();
		ctx.moveTo(x0 + r, y0);
		ctx.lineTo(x0 + length - r, y0);
		ctx.arc(x0 + length - r, y0 + r, r, -Math.PI / 2, Math.PI / 2);
		ctx.lineTo(x0 + r, y0 + thickness);
		ctx.arc(x0 + r, y0 + r, r, Math.PI / 2, (Math.PI * 3) / 2);
		ctx.closePath();
	};
	ctx.save();
	ctx.translate(at.x, at.y);
	ctx.rotate(angle);
	trace(px, px);
	ctx.fillStyle = HANDLE_SHADOW;
	ctx.fill();
	trace(0, 0);
	ctx.fillStyle = HANDLE_FILL;
	ctx.fill();
	ctx.lineWidth = px;
	ctx.strokeStyle = CHROME.color;
	ctx.stroke();
	ctx.restore();
}

/**
 * Draws the chrome of one (selected) layer. The context must be in world space. Locked and
 * hidden layers get the outline only.
 */
export function drawSelectionChrome(ctx: RenderContext, layer: Layer, opts: RenderOptions): void {
	if (!opts.showUi || layer.type === 'GROUP') return;
	const zoom = opts.zoom > 0 ? opts.zoom : 1;
	const px = 1 / zoom;
	const outline: Vec[] = layer.type === 'PANEL' ? panelWorldVertices(layer) : worldCorners(layer);
	if (outline.length < 3) return;

	ctx.save();
	ctx.setLineDash([]);
	ctx.globalAlpha = 1;
	ctx.lineJoin = 'miter';

	ctx.beginPath();
	outline.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
	ctx.closePath();
	ctx.lineWidth = CHROME.lineWidth * px;
	ctx.strokeStyle = CHROME.color;
	ctx.stroke();

	const handles = layerHandles(layer, zoom);
	const byKind = (kind: Handle['kind']): Handle[] => handles.filter((h) => h.kind === kind);

	// Edge bars, turned to lie along their side.
	for (const h of handles) {
		if (h.kind !== 'edge' && h.kind !== 'panel-edge') continue;
		const a = outline[h.index];
		const b = outline[(h.index + 1) % outline.length];
		bar(ctx, h.world, Math.atan2(b.y - a.y, b.x - a.x), edgeBarLength(dist(a, b), zoom), CHROME.edgeBarThickness * px, px);
	}

	// Rotation handle on a stalk above the top centre.
	for (const h of byKind('rotate')) {
		const top = mid(outline[0], outline[1]);
		ctx.beginPath();
		ctx.moveTo(top.x, top.y);
		ctx.lineTo(h.world.x, h.world.y);
		ctx.lineWidth = px;
		ctx.strokeStyle = CHROME.color;
		ctx.stroke();
		disc(ctx, h.world, CHROME.rotationHandleRadius * px, HANDLE_FILL, CHROME.color, 1.5 * px, px);
	}

	for (const h of handles) {
		if (h.kind === 'corner' || h.kind === 'vertex') disc(ctx, h.world, CHROME.cornerRadius * px, HANDLE_FILL, CHROME.color, 1.5 * px, px);
	}

	// Pose joints: a ring round each joint the skeleton already shows.
	for (const h of byKind('joint')) {
		ctx.beginPath();
		ctx.arc(h.world.x, h.world.y, 7 * px, 0, Math.PI * 2);
		ctx.lineWidth = 3 * px;
		ctx.strokeStyle = CHROME.color;
		ctx.stroke();
		ctx.lineWidth = 1.5 * px;
		ctx.strokeStyle = '#ffffff';
		ctx.stroke();
	}

	// Tail tip of a speech bubble: the one blue handle.
	for (const h of byKind('tail')) disc(ctx, h.world, 7 * px, CHROME.color, '#ffffff', 2 * px, px);

	ctx.restore();
}
