import type { CreateWorkspaceResponse } from '#lib/api/contract.ts';
import { notFound } from '#lib/server/errors.ts';
import { api, reply, requireUser } from '#lib/server/http.ts';
import { duplicateWorkspace } from '#lib/server/workspaces.ts';
import type { RequestHandler } from './$types';

/** POST /api/workspace/{id}/duplicate — copy a workspace as "<name> (copy)". */
export const POST: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const copy: CreateWorkspaceResponse | null = await duplicateWorkspace(user.id, event.params.id);
	if (!copy) notFound('Workspace not found.');
	return reply(copy, 201);
});
