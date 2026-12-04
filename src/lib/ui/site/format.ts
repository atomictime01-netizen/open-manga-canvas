/** Formatting helpers shared by the public pages and the dashboard. */
import type { CreditsResponse } from '../../api/contract';

const LOCALE = 'en-US';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function formatNumber(value: number): string {
	return Math.round(value).toLocaleString(LOCALE);
}

/** "$12" or "$4.50". */
export function formatPrice(usd: number): string {
	return Number.isInteger(usd) ? `$${usd.toLocaleString(LOCALE)}` : `$${usd.toFixed(2)}`;
}

/** "Dec 2, 2026" */
export function formatDate(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return '';
	return date.toLocaleDateString(LOCALE, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** "Dec 2, 2026, 2:41 PM" */
export function formatDateTime(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return '';
	return date.toLocaleString(LOCALE, {
		year: 'numeric',
		month: 'short',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit'
	});
}

/** "just now", "12 min ago", "3 h ago", "yesterday", "5 days ago", then a date. */
export function relativeTime(iso: string, now: number = Date.now()): string {
	const then = new Date(iso).getTime();
	if (Number.isNaN(then)) return '';
	const diff = Math.max(0, now - then);
	if (diff < MINUTE) return 'just now';
	if (diff < HOUR) return `${Math.floor(diff / MINUTE)} min ago`;
	if (diff < DAY) return `${Math.floor(diff / HOUR)} h ago`;
	if (diff < 2 * DAY) return 'yesterday';
	if (diff < 14 * DAY) return `${Math.floor(diff / DAY)} days ago`;
	return formatDate(iso);
}

export type RecencyGroup = 'Today' | 'This week' | 'Earlier';

export function recencyOf(iso: string, now: number = Date.now()): RecencyGroup {
	const then = new Date(iso).getTime();
	const startOfToday = new Date(now);
	startOfToday.setHours(0, 0, 0, 0);
	if (then >= startOfToday.getTime()) return 'Today';
	if (then >= startOfToday.getTime() - 6 * DAY) return 'This week';
	return 'Earlier';
}

/** Splits items into Today / This week / Earlier, newest first, dropping empty groups. */
export function groupByRecency<T>(
	items: readonly T[],
	dateOf: (item: T) => string,
	now: number = Date.now()
): { label: RecencyGroup; items: T[] }[] {
	const order: RecencyGroup[] = ['Today', 'This week', 'Earlier'];
	const buckets = new Map<RecencyGroup, T[]>(order.map((label) => [label, []]));
	const sorted = [...items].sort((a, b) => (dateOf(a) < dateOf(b) ? 1 : -1));
	for (const item of sorted) buckets.get(recencyOf(dateOf(item), now))?.push(item);
	return order.map((label) => ({ label, items: buckets.get(label) ?? [] })).filter((group) => group.items.length > 0);
}

/** The dashboard load may hand over a bare number or the full credits reply. */
export function creditBalance(credits: number | CreditsResponse | null | undefined): number {
	if (typeof credits === 'number') return credits;
	return credits?.balance ?? 0;
}

export function planLabel(plan: string): string {
	return plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : 'Free';
}
