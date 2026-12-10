/** Key check for the story planner's service (Claude). Lists models: free and read-only. */
import type { ProviderCheckResponse } from '../../../api/providers';
import { call, jsonOrFail } from './common';

export async function checkAnthropicKey(key: string, signal: AbortSignal, doFetch?: typeof fetch): Promise<ProviderCheckResponse> {
	const opts = { service: 'Anthropic', key, signal, fetch: doFetch, timeoutMs: 15_000 };
	const response = await call('https://api.anthropic.com/v1/models?limit=1', { headers: { 'x-api-key': key, 'anthropic-version': '2026-10-21' } }, opts);
	await jsonOrFail(response, opts);
	return { ok: true, message: 'Key works. Story to page will be planned by Claude on your account.' };
}
