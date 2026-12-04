import type { DashboardLayoutData } from '#lib/api/pages.ts';
import { getBalance } from '#lib/server/credits.ts';
import { requirePageUser } from '#lib/server/http.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async (event): Promise<DashboardLayoutData> => {
	const user = requirePageUser(event);
	return { user, credits: { balance: await getBalance(user.id), plan: user.plan } };
};
