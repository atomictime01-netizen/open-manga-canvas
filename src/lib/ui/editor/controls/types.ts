import type TypeIcon from 'lucide-svelte/icons/type';

/** Any lucide icon component. */
export type IconComponent = typeof TypeIcon;

/** One choice of a Segmented control. */
export interface Option<T> {
	value: T;
	label: string;
	icon?: IconComponent;
	/** Tooltip. Defaults to the label. */
	title?: string;
}

export const clampNumber = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/** How many decimal places a step such as 0.05 needs (at most 4). */
export function decimalsOf(step: number): number {
	if (!Number.isFinite(step) || step <= 0) return 2;
	const text = String(step);
	if (text.includes('e-')) return Math.min(4, Number(text.split('e-')[1]) || 0);
	const dot = text.indexOf('.');
	return dot === -1 ? 0 : Math.min(4, text.length - dot - 1);
}

export function roundTo(v: number, decimals: number): number {
	const k = 10 ** decimals;
	return Math.round(v * k) / k;
}

/** '#abc', 'abc', '#aabbcc' or '#aabbccdd' as '#aabbcc'. Null when it is not a hex colour. */
export function parseHex(input: string): string | null {
	const s = input.trim().toLowerCase().replace(/^#/, '');
	if (/^[0-9a-f]{3}$/.test(s)) return `#${s[0]}${s[0]}${s[1]}${s[1]}${s[2]}${s[2]}`;
	if (/^[0-9a-f]{6}$/.test(s)) return `#${s}`;
	if (/^[0-9a-f]{8}$/.test(s)) return `#${s.slice(0, 6)}`;
	return null;
}

export const RAD_TO_DEG = 180 / Math.PI;
export const DEG_TO_RAD = Math.PI / 180;
