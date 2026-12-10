/**
 * Which model a service uses for a workflow, with environment overrides.
 *
 * Lookup order, first match wins:
 *   OMC_MODEL_<SERVICE>_<CATALOGUE_ID>   text to image only, e.g. OMC_MODEL_FAL_OMC_INK=fal-ai/flux/dev
 *   OMC_MODEL_<SERVICE>_<WORKFLOW>       e.g. OMC_MODEL_FAL_INPAINT=fal-ai/flux-pro/v1/fill
 *   the adapter's default
 * Names are upper-cased with every non-alphanumeric character turned into "_".
 *
 * An override must take the same inputs as the default it replaces (same family of model), since
 * the adapter still builds the request.
 */
import type { ImageProviderId, Workflow } from '../../../api/providers';
import { env } from '../../env';

const envName = (...parts: string[]) => `OMC_MODEL_${parts.map((p) => p.toUpperCase().replace(/[^A-Z0-9]+/g, '_')).join('_')}`;

export function modelFor(service: ImageProviderId, workflow: Workflow, catalogueId: string | null, fallback: string): string {
	// A catalogue override names a text-to-image model, so it is not used for other workflows.
	if (catalogueId && workflow === 'txt2img') {
		const byModel = env(envName(service, catalogueId));
		if (byModel) return byModel;
	}
	return env(envName(service, workflow)) ?? fallback;
}

/**
 * A model for a named slot that is not a workflow, such as `references` (text to image with
 * reference pictures). Looks up OMC_MODEL_<SERVICE>_<SLOT> only, so a workflow override with
 * different inputs never leaks into it.
 */
export function modelForSlot(service: ImageProviderId, slot: string, fallback: string): string {
	return env(envName(service, slot)) ?? fallback;
}

export { envName as modelEnvName };
