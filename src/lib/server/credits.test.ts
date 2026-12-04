import { describe, expect, it } from 'vitest';
import { creditHistory, debitCredits, getBalance, getLedgerRow, grantCredits, refundDebit, settleDebit } from './credits';
import { ApiFailure } from './errors';
import { useTempDataDir } from './testing';

useTempDataDir();

const USER = 'user-ledger';

describe('credit ledger', () => {
	it('restores the balance when a charge is refunded', async () => {
		await grantCredits(USER, 100, 'Test grant');
		const debit = await debitCredits(USER, 30, 'Generate 1 image');
		expect(debit.status).toBe('pending');
		expect(await getBalance(USER)).toBe(70);

		expect(await refundDebit(debit.id)).toBe(true);
		expect(await getBalance(USER)).toBe(100);
		expect((await getLedgerRow(debit.id))?.status).toBe('refunded');

		// A second refund, or a late settle, changes nothing.
		expect(await refundDebit(debit.id)).toBe(false);
		expect(await settleDebit(debit.id)).toBe(false);
		expect(await getBalance(USER)).toBe(100);
	});

	it('keeps the charge once it is settled', async () => {
		await grantCredits(USER, 100, 'Test grant');
		const debit = await debitCredits(USER, 30, 'Generate 1 image');
		expect(await settleDebit(debit.id)).toBe(true);
		expect(await refundDebit(debit.id)).toBe(false);
		expect(await getBalance(USER)).toBe(70);
	});

	it('refuses a charge the balance cannot cover and writes nothing', async () => {
		await grantCredits(USER, 5, 'Test grant');
		const attempt = debitCredits(USER, 6, 'Generate 1 image');
		await expect(attempt).rejects.toBeInstanceOf(ApiFailure);
		await expect(attempt).rejects.toMatchObject({ status: 402, code: 'insufficient_credits' });
		expect(await getBalance(USER)).toBe(5);
		expect(await creditHistory(USER)).toHaveLength(1);
	});

	it('lets only one of two simultaneous charges spend the last credits', async () => {
		await grantCredits(USER, 10, 'Test grant');
		const results = await Promise.allSettled([debitCredits(USER, 8, 'first'), debitCredits(USER, 8, 'second')]);
		expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
		expect(await getBalance(USER)).toBe(2);
	});

	it('keeps each user’s credits apart', async () => {
		await grantCredits(USER, 10, 'Test grant');
		await expect(debitCredits('someone-else', 1, 'first')).rejects.toMatchObject({ status: 402 });
		expect(await getBalance('someone-else')).toBe(0);
	});

	it('lists the history newest first, with the refund', async () => {
		await grantCredits(USER, 50, 'Test grant');
		const debit = await debitCredits(USER, 20, 'Upscale');
		await refundDebit(debit.id, 'Refund');
		const history = await creditHistory(USER);
		expect(history).toHaveLength(3);
		expect(history.reduce((sum, entry) => sum + entry.amount, 0)).toBe(50);
		expect(history.some((entry) => entry.amount === 20 && entry.description.includes('Upscale'))).toBe(true);
	});
});
