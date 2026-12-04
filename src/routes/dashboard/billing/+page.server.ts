import type { BillingPageData } from '#lib/api/pages.ts';
import { billingConfigured, CREDIT_PACKS, PLANS } from '#lib/server/billing.ts';
import { creditHistory, getBalance } from '#lib/server/credits.ts';
import { requirePageUser } from '#lib/server/http.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event): Promise<BillingPageData> => {
	const user = requirePageUser(event);
	return {
		plans: PLANS,
		packs: CREDIT_PACKS,
		history: await creditHistory(user.id),
		credits: { balance: await getBalance(user.id), plan: user.plan },
		billingConfigured: billingConfigured()
	};
};
