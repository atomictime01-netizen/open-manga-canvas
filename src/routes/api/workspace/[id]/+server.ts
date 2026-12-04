import { z } from 'zod';
import type { SaveConflict, SaveWorkspaceResponse, WorkspaceRecord, WorkspaceSummary } from '#lib/api/contract.ts';
import type { OkResponse } from '#lib/api/pages.ts';
import type { WorkspaceDoc } from '#lib/engine/types.ts';
import { notFound } from '#lib/server/errors.ts';
import { api, readJson, reply, requireUser } from '#lib/server/http.ts';
import {
	deleteWorkspace,
	renameWorkspace,
	requireWorkspace,
	saveWorkspace,
	workspaceDocSchema,
	workspaceNameSchema
} from '#lib/server/workspaces.ts';
import type { RequestHandler } from './$types';

const saveSchema = z.object({
	document: workspaceDocSchema,
	updatedAt: z.string().min(1).max(40),
	name: z.string().max(120).optional(),
	force: z.boolean().optional(),
	thumbnail: z.string().max(4_000_000).optional(),
	clientId: z.string().min(1).max(64).optional()
});

const renameSchema = z.object({ name: workspaceNameSchema });

/** GET /api/workspace/{id} — the workspace with its document. */
export const GET: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const body: WorkspaceRecord = await requireWorkspace(user.id, event.params.id);
	return reply(body);
});

/**
 * PUT /api/workspace/{id} — save the whole document.
 * 409 with `SaveConflict` when the stored copy is newer than `updatedAt` and `force` is not set.
 */
export const PUT: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const request = await readJson(event, saveSchema);
	const result = await saveWorkspace(user.id, event.params.id, {
		...request,
		document: request.document as unknown as WorkspaceDoc
	});
	if (result.status === 'not_found') notFound('Workspace not found.');
	if (result.status === 'conflict') {
		const conflict: SaveConflict = {
			error: 'This workspace was saved somewhere else after you opened it.',
			code: 'conflict',
			updatedAt: result.updatedAt
		};
		if (result.savedBy) conflict.savedBy = result.savedBy;
		return reply(conflict, 409);
	}
	const body: SaveWorkspaceResponse = { updatedAt: result.updatedAt };
	return reply(body);
});

/** PATCH /api/workspace/{id} { name } — rename. Does not change `updatedAt`. */
export const PATCH: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	const { name } = await readJson(event, renameSchema);
	const summary: WorkspaceSummary | null = await renameWorkspace(user.id, event.params.id, name);
	if (!summary) notFound('Workspace not found.');
	return reply(summary);
});

/** DELETE /api/workspace/{id} */
export const DELETE: RequestHandler = api(async (event) => {
	const user = requireUser(event);
	if (!(await deleteWorkspace(user.id, event.params.id))) notFound('Workspace not found.');
	const body: OkResponse = { ok: true };
	return reply(body);
});
