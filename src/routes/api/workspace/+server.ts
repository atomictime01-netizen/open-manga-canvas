import { z } from 'zod';
import type { CreateWorkspaceResponse, WorkspaceSummary } from '#lib/api/contract.ts';
import type { WorkspaceDoc } from '#lib/engine/types.ts';
import { api, readJson, reply, requireUser } from '#lib/server/http.ts';
import { createWorkspace, listWorkspaces, workspaceDocSchema } from '#lib/server/workspaces.ts';
import type { RequestHandler } from './$types';

const createSchema = z.object({
	name: z.string().max(120).optional(),
	type: z.enum(['COMIC', 'INFINITE']),
	document: workspaceDocSchema.optional()
});

/** GET /api/workspace — the user's workspaces, most recently edited first. */
export const GET: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const body: { workspaces: WorkspaceSummary[] } = { workspaces: await listWorkspaces(user.id) };
	return reply(body);
});

/** POST /api/workspace — create a workspace, empty unless a document is sent. */
export const POST: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const request = await readJson(event, createSchema);
	const body: CreateWorkspaceResponse = await createWorkspace(user.id, {
		name: request.name,
		type: request.type,
		document: request.document as unknown as WorkspaceDoc | undefined
	});
	return reply(body, 201);
});
