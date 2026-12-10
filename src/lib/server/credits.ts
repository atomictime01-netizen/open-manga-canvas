/**
 * The credit ledger. The balance is the sum of every row's amount.
 *
 * A charge is written as a `pending` debit before the paid work starts. When the work
 * succeeds the row becomes `settled`. When it fails the row becomes `refunded` and a matching
 * positive `refund` row is added, so the history shows both the charge and its return.
 */
import type { CreditEntry } from '../api/contract';
import { fail } from './errors';
import { getStore, newId, type LedgerRecord } from './store';

/** Credits granted to a new account. */
export const STARTER_CREDITS = 500;

function balanceOf(rows: Iterable<Readonly<LedgerRecord>>, userId: string): number {
	let total = 0;
	for (const row of rows) if (row.userId === userId) total += row.amount;
	return total;
}

export async function getBalance(userId: string): Promise<number> {
	return getStore().ledger.reduce((sum, row) => (row.userId === userId ? sum + row.amount : sum), 0);
}

/** Add credits (a grant or a purchase). */
export async function grantCredits(
	userId: string,
	amount: number,
	description: string,
	kind: 'grant' | 'purchase' = 'grant'
): Promise<LedgerRecord> {
	if (!Number.isFinite(amount) || amount <= 0) throw new RangeError('A grant must be positive');
	const row: LedgerRecord = {
		id: newId(),
		userId,
		at: new Date().toISOString(),
		amount: Math.round(amount),
		kind,
		description,
		status: 'settled'
	};
	await getStore().ledger.put(row);
	return row;
}

/**
 * Charge `cost` credits as a pending row. The balance check and the write happen in one
 * queued step, so two requests cannot both spend the last credits.
 * Throws a 402 `insufficient_credits` ApiFailure when the balance is too low.
 * A cost of 0 records a free row: a job paid with the user's own API key still gets a ledger id
 * and a line in the credit history.
 */
export async function debitCredits(userId: string, cost: number, description: string): Promise<LedgerRecord> {
	if (!Number.isFinite(cost) || cost < 0) throw new RangeError('A charge cannot be negative');
	const amount = Math.ceil(cost);
	return getStore().ledger.mutate((rows) => {
		const balance = balanceOf(rows.values(), userId);
		if (balance < amount) {
			fail(402, 'insufficient_credits', `This needs ${amount} credits and you have ${balance}.`, {
				balance,
				cost: amount
			});
		}
		const row: LedgerRecord = {
			id: newId(),
			userId,
			at: new Date().toISOString(),
			amount: -amount,
			kind: 'debit',
			description,
			status: 'pending'
		};
		rows.set(row.id, row);
		return { ...row };
	});
}

/** Mark a pending charge as final. Returns false when the row was not pending. */
export async function settleDebit(debitId: string): Promise<boolean> {
	return getStore().ledger.mutate((rows) => {
		const row = rows.get(debitId);
		if (!row || row.kind !== 'debit' || row.status !== 'pending') return false;
		rows.set(debitId, { ...row, status: 'settled' });
		return true;
	});
}

/**
 * Give a pending charge back. Safe to call twice: only the first call refunds.
 * Returns true when credits were returned by this call.
 */
export async function refundDebit(debitId: string, reason = 'Refund'): Promise<boolean> {
	return getStore().ledger.mutate((rows) => {
		const row = rows.get(debitId);
		if (!row || row.kind !== 'debit' || row.status !== 'pending') return false;
		rows.set(debitId, { ...row, status: 'refunded' });
		// A free row (own API key) has nothing to give back.
		if (row.amount === 0) return true;
		const refund: LedgerRecord = {
			id: newId(),
			userId: row.userId,
			at: new Date().toISOString(),
			amount: -row.amount,
			kind: 'refund',
			description: `${reason}: ${row.description}`,
			status: 'settled',
			refId: row.id
		};
		rows.set(refund.id, refund);
		return true;
	});
}

export async function getLedgerRow(id: string): Promise<LedgerRecord | undefined> {
	return getStore().ledger.get(id);
}

/** The newest ledger rows of a user, newest first. */
export async function creditHistory(userId: string, limit = 200): Promise<CreditEntry[]> {
	const rows = await getStore().ledger.filter((row) => row.userId === userId);
	rows.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
	return rows.slice(0, limit).map((row) => ({
		id: row.id,
		at: row.at,
		amount: row.amount,
		kind: row.kind,
		description: row.description,
		status: row.status
	}));
}
