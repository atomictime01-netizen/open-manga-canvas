/**
 * Where an image job's key comes from, and which adapter runs it.
 *
 * Users may send their own keys with a request (BYOK_HEADER). They are read for that request
 * only: never written to the store, never logged, never echoed back. Turn this off for a server
 * with OMC_ALLOW_USER_KEYS=0.
 *
 * The server's own keys come from the environment (REPLICATE_API_TOKEN, FAL_KEY,
 * STABILITY_API_KEY, OPENAI_API_KEY). OMC_IMAGE_PROVIDER picks which one draws by default;
 * when it is unset the first configured one in the order above is used, then the custom HTTP
 * endpoint (OMC_IMAGE_API_URL), then the placeholder.
 */
import type { RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import {
	BYOK_HEADER,
	IMAGE_PROVIDER_IDS,
	KEY_PATTERN,
	routeFor,
	type BringYourOwnKeys,
	type ImageProviderId,
	type ProviderStatusResponse,
	type Route,
	type ServiceId,
	type Workflow
} from '../../api/providers';
import { env } from '../env';
import { fail } from '../errors';
import type { JobOp } from './types';

const keySchema = z.string().trim().regex(KEY_PATTERN).optional().catch(undefined);

const byokSchema = z.object({
	provider: z.enum(['auto', 'server', ...IMAGE_PROVIDER_IDS]).catch('auto'),
	keys: z
		.object({
			replicate: keySchema,
			fal: keySchema,
			stability: keySchema,
			openai: keySchema,
			anthropic: keySchema
		})
		.catch({})
});

/** Longest header accepted. Five keys of a few hundred characters fit easily. */
const MAX_HEADER = 4096;

/**
 * The user's own keys from the request, or null when there are none, the header is malformed,
 * or the operator turned the feature off. A malformed header is ignored rather than refused, so a
 * stale browser setting never blocks the editor.
 */
export function readUserKeys(event: Pick<RequestEvent, 'request'>): BringYourOwnKeys | null {
	if (!userKeysAllowed()) return null;
	const raw = event.request.headers.get(BYOK_HEADER);
	if (!raw || raw.length > MAX_HEADER) return null;
	try {
		const parsed = byokSchema.safeParse(JSON.parse(Buffer.from(raw, 'base64').toString('utf8')));
		if (!parsed.success) return null;
		const keys: BringYourOwnKeys['keys'] = {};
		for (const [id, value] of Object.entries(parsed.data.keys)) if (value) keys[id as ServiceId] = value;
		return { provider: parsed.data.provider, keys };
	} catch {
		return null;
	}
}

export function userKeysAllowed(): boolean {
	const value = env('OMC_ALLOW_USER_KEYS');
	return !(value === '0' || value === 'false' || value === 'off');
}

const SERVER_ENV: Record<ServiceId, string> = {
	replicate: 'REPLICATE_API_TOKEN',
	fal: 'FAL_KEY',
	stability: 'STABILITY_API_KEY',
	openai: 'OPENAI_API_KEY',
	anthropic: 'ANTHROPIC_API_KEY'
};

/** The server's own key for a service, if it has one. */
export function serverKey(service: ServiceId): string | undefined {
	const value = env(SERVER_ENV[service]);
	// Replicate's older docs call it REPLICATE_API_KEY, fal's FAL_API_KEY; accept both.
	if (!value && service === 'replicate') return env('REPLICATE_API_KEY');
	if (!value && service === 'fal') return env('FAL_API_KEY');
	return value;
}

export function serverDefault(): ProviderStatusResponse['serverDefault'] {
	const wanted = env('OMC_IMAGE_PROVIDER')?.toLowerCase();
	if (wanted === 'placeholder') return 'placeholder';
	if (wanted === 'http') return env('OMC_IMAGE_API_URL') ? 'http' : 'placeholder';
	if (wanted && (IMAGE_PROVIDER_IDS as string[]).includes(wanted) && serverKey(wanted as ImageProviderId)) return wanted as ImageProviderId;
	const first = IMAGE_PROVIDER_IDS.find((id) => serverKey(id));
	if (first) return first;
	return env('OMC_IMAGE_API_URL') ? 'http' : 'placeholder';
}

export function providerStatus(): ProviderStatusResponse {
	return {
		userKeysAllowed: userKeysAllowed(),
		serverKeys: IMAGE_PROVIDER_IDS.filter((id) => !!serverKey(id)),
		serverStoryKey: !!serverKey('anthropic'),
		serverDefault: serverDefault()
	};
}

/** The routing name of a job: pose and sketch are text to image with a control picture. */
export function workflowOf(op: JobOp, extra: { controlType?: 'pose' | 'sketch'; mode?: 'remove' | 'replace' } = {}): Workflow {
	if (op === 'txt2img' && extra.controlType) return extra.controlType;
	if (op === 'background') return extra.mode === 'replace' ? 'bgReplace' : 'bgRemove';
	return op;
}

export interface ResolvedRoute extends Route {
	/** The key to call the service with. Absent for placeholder and http (which reads its own). */
	apiKey?: string;
}

/** Who runs a workflow for this request. Refuses with 400 when nothing configured can do it. */
export function resolveRoute(workflow: Workflow, byok: BringYourOwnKeys | null): ResolvedRoute {
	const route = routeFor(workflow, byok, providerStatus());
	if ('error' in route) fail(400, 'not_supported', route.error);
	if (route.provider === 'placeholder' || route.provider === 'http') return route;
	const apiKey = route.billing === 'user' ? byok?.keys[route.provider] : serverKey(route.provider);
	if (!apiKey) fail(400, 'not_configured', 'No key is set for this image service.');
	return { ...route, apiKey };
}
