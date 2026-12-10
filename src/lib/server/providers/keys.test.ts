import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BYOK_HEADER, encodeByok, routeFor, type ProviderStatusResponse } from '../../api/providers';
import { providerStatus, readUserKeys, resolveRoute, serverDefault, workflowOf } from './keys';

const ENV = ['REPLICATE_API_TOKEN', 'REPLICATE_API_KEY', 'FAL_KEY', 'FAL_API_KEY', 'STABILITY_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'OMC_IMAGE_PROVIDER', 'OMC_ALLOW_USER_KEYS', 'OMC_IMAGE_API_URL'];
let saved: Record<string, string | undefined> = {};

beforeEach(() => {
	saved = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));
	for (const name of ENV) delete process.env[name];
});
afterEach(() => {
	for (const name of ENV) {
		if (saved[name] === undefined) delete process.env[name];
		else process.env[name] = saved[name];
	}
});

const request = (header?: string) => ({ request: new Request('http://localhost/api/x', { headers: header ? { [BYOK_HEADER]: header } : {} }) });
const placeholderStatus: ProviderStatusResponse = { userKeysAllowed: true, serverKeys: [], serverStoryKey: false, serverDefault: 'placeholder' };

describe('readUserKeys', () => {
	it('reads keys and the choice of service from the header', () => {
		const header = encodeByok({ provider: 'fal', keys: { fal: 'abc123:secretvalue', replicate: 'r8_0123456789' } });
		expect(readUserKeys(request(header))).toEqual({ provider: 'fal', keys: { fal: 'abc123:secretvalue', replicate: 'r8_0123456789' } });
	});

	it('ignores a missing, malformed or oversized header', () => {
		expect(readUserKeys(request())).toBeNull();
		expect(readUserKeys(request('%%%not base64%%%'))).toBeNull();
		expect(readUserKeys(request(Buffer.from('{"provider":').toString('base64')))).toBeNull();
		expect(readUserKeys(request('a'.repeat(5000)))).toBeNull();
	});

	it('drops keys with spaces or control characters and unknown services', () => {
		const header = Buffer.from(JSON.stringify({ provider: 'nope', keys: { replicate: 'has space in it', openai: 'sk-valid-key-1234', other: 'x' } })).toString('base64');
		expect(readUserKeys(request(header))).toEqual({ provider: 'auto', keys: { openai: 'sk-valid-key-1234' } });
	});

	it('returns nothing when the operator turned personal keys off', () => {
		process.env.OMC_ALLOW_USER_KEYS = '0';
		expect(readUserKeys(request(encodeByok({ provider: 'auto', keys: { fal: 'abc123:secret' } })))).toBeNull();
		expect(providerStatus().userKeysAllowed).toBe(false);
	});
});

describe('routing', () => {
	it('names pose, sketch and the two background modes', () => {
		expect(workflowOf('txt2img')).toBe('txt2img');
		expect(workflowOf('txt2img', { controlType: 'pose' })).toBe('pose');
		expect(workflowOf('txt2img', { controlType: 'sketch' })).toBe('sketch');
		expect(workflowOf('background', { mode: 'remove' })).toBe('bgRemove');
		expect(workflowOf('background', { mode: 'replace' })).toBe('bgReplace');
	});

	it('uses placeholders with no keys anywhere', () => {
		expect(serverDefault()).toBe('placeholder');
		expect(resolveRoute('txt2img', null)).toEqual({ provider: 'placeholder', billing: 'none' });
	});

	it("prefers the user's key over the server's, and bills the user", () => {
		process.env.REPLICATE_API_TOKEN = 'r8_server_key_123';
		const route = resolveRoute('txt2img', { provider: 'auto', keys: { fal: 'user:fal-key' } });
		expect(route).toEqual({ provider: 'fal', billing: 'user', apiKey: 'user:fal-key' });
		expect(resolveRoute('txt2img', null)).toEqual({ provider: 'replicate', billing: 'server', apiKey: 'r8_server_key_123' });
		expect(resolveRoute('txt2img', { provider: 'server', keys: { fal: 'user:fal-key' } }).billing).toBe('server');
	});

	it('honours OMC_IMAGE_PROVIDER when that service has a key', () => {
		process.env.REPLICATE_API_TOKEN = 'r8_server_key_123';
		process.env.STABILITY_API_KEY = 'sk-stability-123';
		process.env.OMC_IMAGE_PROVIDER = 'stability';
		expect(serverDefault()).toBe('stability');
		process.env.OMC_IMAGE_PROVIDER = 'openai';
		expect(serverDefault()).toBe('replicate');
	});

	it('moves to another of the user keys when the preferred service cannot do the job', () => {
		const byok = { provider: 'openai' as const, keys: { openai: 'sk-openai-123', fal: 'id:secret-1' } };
		expect(routeFor('edit', byok, placeholderStatus)).toEqual({ provider: 'openai', billing: 'user' });
		expect(routeFor('upscale', byok, placeholderStatus)).toEqual({ provider: 'fal', billing: 'user' });
	});

	it('explains which services can do a job when none of the user keys can', () => {
		const route = routeFor('upscale', { provider: 'openai', keys: { openai: 'sk-openai-123' } }, placeholderStatus);
		expect(route).toHaveProperty('error');
		expect((route as { error: string }).error).toMatch(/Replicate, fal\.ai or Stability AI/);
		expect(() => resolveRoute('upscale', { provider: 'openai', keys: { openai: 'sk-openai-123' } })).toThrow(/OpenAI cannot/);
	});

	it('falls back to the server default when the user has no key that fits', () => {
		const route = routeFor('upscale', { provider: 'auto', keys: { openai: 'sk-openai-123' } }, placeholderStatus);
		expect(route).toEqual({ provider: 'placeholder', billing: 'none' });
	});
});
