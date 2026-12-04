import type { PricingPageData } from '#lib/api/pages.ts';
import { CREDIT_PACKS, PLANS } from '#lib/server/billing.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = (): PricingPageData => ({ plans: PLANS, packs: CREDIT_PACKS });
