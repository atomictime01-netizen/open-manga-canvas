import { env } from '../env';
import { HttpProvider } from './http';
import { PlaceholderProvider } from './placeholder';
import type { ImageProvider } from './types';

export * from './types';

let cached: { key: string; provider: ImageProvider } | null = null;

/** The provider chosen by the environment: `http` when OMC_IMAGE_API_URL is set, else the placeholder. */
export function getImageProvider(): ImageProvider {
	const url = env('OMC_IMAGE_API_URL');
	const key = url ?? 'placeholder';
	if (!cached || cached.key !== key) {
		cached = { key, provider: url ? new HttpProvider(url) : new PlaceholderProvider() };
	}
	return cached.provider;
}
