import { env } from '../env';
import { createCloudProvider } from './cloud';
import { HttpProvider } from './http';
import type { ResolvedRoute } from './keys';
import { PlaceholderProvider } from './placeholder';
import type { ImageProvider } from './types';

export * from './types';

let cached: { key: string; provider: ImageProvider } | null = null;

/**
 * The server's fallback when no cloud service is in play: `http` when OMC_IMAGE_API_URL is set,
 * else the placeholder.
 */
export function getImageProvider(): ImageProvider {
	const url = env('OMC_IMAGE_API_URL');
	const key = url ?? 'placeholder';
	if (!cached || cached.key !== key) {
		cached = { key, provider: url ? new HttpProvider(url) : new PlaceholderProvider() };
	}
	return cached.provider;
}

/** The adapter for a resolved route (see ./keys.ts). Cloud adapters are made per request, with the key they were given. */
export function providerForRoute(route: ResolvedRoute): ImageProvider {
	if (route.provider === 'placeholder') return getImageProvider() instanceof PlaceholderProvider ? getImageProvider() : new PlaceholderProvider();
	if (route.provider === 'http') return getImageProvider();
	if (!route.apiKey) throw new Error(`No key for ${route.provider}`);
	return createCloudProvider(route.provider, route.apiKey);
}
