/**
 * Plans and credit packs. The prices are examples; set your own for your deployment.
 * Payments are not wired up: checkout always answers 501 (see the checkout route).
 */
import type { CheckoutRequest, CreditPack, PlanInfo } from '../api/contract';
import { env } from './env';
import { fail } from './errors';

export const PLANS: PlanInfo[] = [
	{
		id: 'free',
		name: 'Free',
		priceUsd: 0,
		monthlyCredits: 150,
		features: ['500 welcome credits', '150 credits each month', 'Every editor tool', 'PNG, WebP, JPEG, ZIP and PSD export']
	},
	{
		id: 'creator',
		name: 'Creator',
		priceUsd: 12,
		monthlyCredits: 2500,
		features: ['2,500 credits each month', 'Enough for a weekly chapter', 'Every editor tool and export format']
	},
	{
		id: 'pro',
		name: 'Pro',
		priceUsd: 29,
		monthlyCredits: 8000,
		features: ['8,000 credits each month', 'Enough for daily pages or a small team', 'Every editor tool and export format']
	}
];

export const CREDIT_PACKS: CreditPack[] = [
	{ id: 'pack-500', credits: 500, priceUsd: 5 },
	{ id: 'pack-1200', credits: 1200, priceUsd: 10 },
	{ id: 'pack-3000', credits: 3000, priceUsd: 22 },
	{ id: 'pack-8000', credits: 8000, priceUsd: 50 }
];

export function billingConfigured(): boolean {
	return Boolean(env('STRIPE_SECRET_KEY'));
}

/** Check that a checkout request names something that is for sale. */
export function validateCheckout(request: CheckoutRequest): void {
	const known =
		request.kind === 'plan'
			? PLANS.some((plan) => plan.id === request.id && plan.priceUsd > 0)
			: CREDIT_PACKS.some((pack) => pack.id === request.id);
	if (!known) fail(400, 'invalid', 'Unknown plan or credit pack.');
}

/**
 * Start a checkout. Not implemented.
 *
 * TODO(stripe): when STRIPE_SECRET_KEY is set, create a Stripe Checkout Session here
 * (mode `subscription` for a plan, `payment` for a pack), put the user id and the plan or pack
 * id in the session metadata, and return `{ url: session.url }`. Credits must be granted from
 * the Stripe webhook (`checkout.session.completed`, `invoice.paid`) with `grantCredits(...,
 * 'purchase')`, never from the browser's return to the success page.
 */
export function startCheckout(request: CheckoutRequest): never {
	validateCheckout(request);
	if (billingConfigured()) {
		fail(501, 'not_configured', 'A payment key is set, but checkout is not implemented in this build yet.');
	}
	fail(501, 'not_configured', 'Payments are not set up on this server.');
}
