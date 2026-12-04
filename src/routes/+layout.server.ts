import type { RootLayoutData } from '#lib/api/pages.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals }): RootLayoutData => ({ user: locals.user });
