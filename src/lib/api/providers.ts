/**
 * The image and text services OpenMangaCanvas can call, and what each one can do. Shared by the
 * browser (the API keys panel, the "who draws this" line in the editor) and the server (routing a
 * job to a service). Holds no secrets.
 *
 * A key can come from two places:
 *   - the server's environment (the operator pays; the user is charged in-app credits), or
 *   - the user's own browser (the user pays the service directly; no in-app credits are taken).
 * The user's keys are kept in their browser and sent with each generation request in the
 * BYOK_HEADER. The server uses them for that one request and never stores or logs them.
 */

/** Image services with a built-in adapter. */
export type ImageProviderId = 'replicate' | 'fal' | 'stability' | 'openai';
/** Every service a user can hold a key for. */
export type ServiceId = ImageProviderId | 'anthropic';

/**
 * The editor workflows, as the routing sees them. `pose` and `sketch` are text to image with a
 * control picture; background removal and replacement are told apart.
 */
export type Workflow =
	| 'txt2img'
	| 'img2img'
	| 'inpaint'
	| 'erase'
	| 'upscale'
	| 'edit'
	| 'bgRemove'
	| 'bgReplace'
	| 'pose'
	| 'sketch';

export const WORKFLOWS: { id: Workflow; label: string; hint: string }[] = [
	{ id: 'txt2img', label: 'Text to image', hint: 'Generate a panel from the prompt' },
	{ id: 'pose', label: 'Pose to character', hint: 'Draw a character that follows a pose layer' },
	{ id: 'sketch', label: 'Sketch to image', hint: 'Turn a sketch layer into art' },
	{ id: 'img2img', label: 'Image to image', hint: 'Redraw a picture with a strength value' },
	{ id: 'inpaint', label: 'Inpaint', hint: 'Repaint the masked part of a picture' },
	{ id: 'erase', label: 'Erase', hint: 'Remove the masked object and fill the gap' },
	{ id: 'edit', label: 'Edit by instruction', hint: 'Change a picture from a written instruction' },
	{ id: 'bgRemove', label: 'Remove background', hint: 'Cut the subject out' },
	{ id: 'bgReplace', label: 'Replace background', hint: 'Keep the subject, draw a new background' },
	{ id: 'upscale', label: 'Upscale', hint: 'Enlarge 2x or 4x' }
];

export interface ServiceInfo {
	id: ServiceId;
	name: string;
	/** Environment variable the server reads for its own key. */
	envVar: string;
	/** Where to create a key. */
	keyUrl: string;
	/** What a key looks like, shown as the field's placeholder. */
	keyHint: string;
	/** Prefix most keys start with, used for a gentle warning only (never to refuse a key). */
	keyPrefix?: string;
	/** One line on billing, shown in the panel. */
	billing: string;
	/** Workflows the adapter can run. Empty for the text-only service. */
	workflows: Workflow[];
	/** Notes on workflows that are approximated rather than native. */
	notes?: Partial<Record<Workflow, string>>;
}

export const SERVICES: ServiceInfo[] = [
	{
		id: 'replicate',
		name: 'Replicate',
		envVar: 'REPLICATE_API_TOKEN',
		keyUrl: 'https://replicate.com/account/api-tokens',
		keyHint: 'r8_…',
		keyPrefix: 'r8_',
		billing: 'Pay per second of GPU time or per image, billed by Replicate.',
		workflows: ['txt2img', 'img2img', 'inpaint', 'erase', 'upscale', 'edit', 'bgRemove', 'bgReplace', 'pose', 'sketch'],
		notes: {
			sketch: 'Drawn by an instruction-following model (FLUX Kontext) told to keep the sketch\'s composition.',
			bgReplace: 'Done as an instruction edit that keeps the subject.'
		}
	},
	{
		id: 'fal',
		name: 'fal.ai',
		envVar: 'FAL_KEY',
		keyUrl: 'https://fal.ai/dashboard/keys',
		keyHint: 'key-id:key-secret',
		billing: 'Pay per image or per megapixel, billed by fal.',
		workflows: ['txt2img', 'img2img', 'inpaint', 'erase', 'upscale', 'edit', 'bgRemove', 'bgReplace', 'pose', 'sketch'],
		notes: {
			sketch: 'The sketch is reduced to its edges and guides a ControlNet.',
			bgReplace: 'Done as an instruction edit that keeps the subject.'
		}
	},
	{
		id: 'stability',
		name: 'Stability AI',
		envVar: 'STABILITY_API_KEY',
		keyUrl: 'https://platform.stability.ai/account/keys',
		keyHint: 'sk-…',
		keyPrefix: 'sk-',
		billing: 'Prepaid credits per image, billed by Stability AI.',
		workflows: ['txt2img', 'img2img', 'inpaint', 'erase', 'upscale', 'edit', 'bgRemove', 'bgReplace', 'pose', 'sketch'],
		notes: {
			pose: 'Stability has no pose control. The skeleton is sent as a structure guide, so limbs follow it loosely.',
			edit: 'Done as an image-to-image pass guided by the instruction.'
		}
	},
	{
		id: 'openai',
		name: 'OpenAI',
		envVar: 'OPENAI_API_KEY',
		keyUrl: 'https://platform.openai.com/api-keys',
		keyHint: 'sk-…',
		keyPrefix: 'sk-',
		billing: 'Pay per image by size and quality, billed by OpenAI.',
		workflows: ['txt2img', 'img2img', 'inpaint', 'erase', 'edit', 'bgReplace', 'pose', 'sketch'],
		notes: {
			img2img: 'GPT Image has no strength value: the picture is redrawn from the prompt with the source as a reference.',
			pose: 'The skeleton is passed as a reference picture with an instruction to follow it.',
			inpaint: 'GPT Image treats the mask as a guide, so the edit can spill slightly past it.',
			sketch: 'The sketch is passed as a reference picture with an instruction to follow it.'
		}
	},
	{
		id: 'anthropic',
		name: 'Anthropic (Claude)',
		envVar: 'ANTHROPIC_API_KEY',
		keyUrl: 'https://console.anthropic.com/settings/keys',
		keyHint: 'sk-ant-…',
		keyPrefix: 'sk-ant-',
		billing: 'Pay per token, billed by Anthropic. Used only to plan "story to page".',
		workflows: []
	}
];

export const IMAGE_PROVIDER_IDS: ImageProviderId[] = ['replicate', 'fal', 'stability', 'openai'];

export function serviceInfo(id: ServiceId): ServiceInfo {
	const found = SERVICES.find((s) => s.id === id);
	if (!found) throw new Error(`Unknown service ${id}`);
	return found;
}

export function supports(provider: ImageProviderId, workflow: Workflow): boolean {
	return serviceInfo(provider).workflows.includes(workflow);
}

/** Which service draws, when the user lets the app choose. The order is tried top to bottom. */
export const AUTO_ORDER: Record<Workflow, ImageProviderId[]> = {
	txt2img: ['replicate', 'fal', 'stability', 'openai'],
	pose: ['replicate', 'fal', 'openai', 'stability'],
	sketch: ['replicate', 'fal', 'stability', 'openai'],
	img2img: ['replicate', 'fal', 'stability', 'openai'],
	inpaint: ['replicate', 'fal', 'stability', 'openai'],
	erase: ['stability', 'fal', 'replicate', 'openai'],
	edit: ['replicate', 'fal', 'openai', 'stability'],
	bgRemove: ['replicate', 'fal', 'stability'],
	bgReplace: ['replicate', 'fal', 'openai', 'stability'],
	upscale: ['replicate', 'fal', 'stability']
};

/* ---------- the user's own keys ---------- */

/** Request header carrying the user's own keys and choice of service (base64 of BringYourOwnKeys JSON). */
export const BYOK_HEADER = 'x-omc-byok';

/** `auto`: the first service with a key that can do the job. `server`: ignore my keys. */
export type ProviderChoice = 'auto' | 'server' | ImageProviderId;

export interface BringYourOwnKeys {
	provider: ProviderChoice;
	keys: Partial<Record<ServiceId, string>>;
}

/** Keys are printable ASCII without spaces; anything else is refused before it reaches a service. */
export const KEY_PATTERN = /^[\x21-\x7e]{8,400}$/;

/** Encode for the header. Works in the browser and in Node. */
export function encodeByok(value: BringYourOwnKeys): string {
	const json = JSON.stringify(value);
	const bytes = new TextEncoder().encode(json);
	let binary = '';
	for (const b of bytes) binary += String.fromCharCode(b);
	return btoa(binary);
}

/* ---------- what the server reports ---------- */

export interface ProviderStatusResponse {
	/** The operator lets users bring their own keys (OMC_ALLOW_USER_KEYS, on by default). */
	userKeysAllowed: boolean;
	/** Image services the server holds a key for. Never the keys themselves. */
	serverKeys: ImageProviderId[];
	/** The story planner has a server key. */
	serverStoryKey: boolean;
	/** What draws when the user brings no key: a service, a custom HTTP endpoint, or placeholders. */
	serverDefault: ImageProviderId | 'http' | 'placeholder';
}

export interface ProviderCheckRequest {
	service: ServiceId;
}
export interface ProviderCheckResponse {
	ok: boolean;
	/** One line for the user: "Key works. Signed in as …" or why it failed. */
	message: string;
}

/**
 * Who will draw a workflow, worked out the same way the server does it. `billing` says who pays:
 * the user's own key, the server's key (in-app credits), or nobody (placeholder pictures).
 */
export interface Route {
	provider: ImageProviderId | 'http' | 'placeholder';
	billing: 'user' | 'server' | 'none';
}

export function routeFor(workflow: Workflow, byok: BringYourOwnKeys | null, status: ProviderStatusResponse): Route | { error: string } {
	if (byok && status.userKeysAllowed && byok.provider !== 'server') {
		const own = IMAGE_PROVIDER_IDS.filter((id) => !!byok.keys[id]);
		const preferred = byok.provider !== 'auto' && byok.keys[byok.provider] ? byok.provider : null;
		if (preferred && supports(preferred, workflow)) return { provider: preferred, billing: 'user' };
		// The chosen service cannot do this one (or has no key): try the user's other keys in order.
		const pick = AUTO_ORDER[workflow].find((id) => own.includes(id));
		if (pick) return { provider: pick, billing: 'user' };
		if (preferred) {
			return { error: `${serviceInfo(preferred).name} cannot do "${workflowLabel(workflow)}". Add a key for ${capableNames(workflow)}.` };
		}
	}
	const server = status.serverDefault;
	if (server === 'placeholder') return { provider: 'placeholder', billing: 'none' };
	if (server === 'http') return { provider: 'http', billing: 'server' };
	if (supports(server, workflow)) return { provider: server, billing: 'server' };
	const other = AUTO_ORDER[workflow].find((id) => status.serverKeys.includes(id));
	if (other) return { provider: other, billing: 'server' };
	return { error: `The server's image service cannot do "${workflowLabel(workflow)}". Add your own key for ${capableNames(workflow)}.` };
}

export function workflowLabel(workflow: Workflow): string {
	return WORKFLOWS.find((w) => w.id === workflow)?.label ?? workflow;
}

function capableNames(workflow: Workflow): string {
	const names = IMAGE_PROVIDER_IDS.filter((id) => supports(id, workflow)).map((id) => serviceInfo(id).name);
	return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : (names[0] ?? 'another service');
}

export function providerName(provider: Route['provider']): string {
	if (provider === 'placeholder') return 'Placeholder pictures';
	if (provider === 'http') return 'Custom image service';
	return serviceInfo(provider).name;
}
