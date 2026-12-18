import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { t } from "@/shared/i18n";
import { authenticatedFetch } from "./authenticated-fetch";
import type { KnowledgeDatabase } from "./knowledge/knowledge-import-export";
import type { BindBranches } from "./shared-binds.service";
import { supabaseService } from "./supabase.service";

export interface BindWorkspace extends KnowledgeDatabase {
	branches: BindBranches;
	workspaceEtag?: string;
}

export const bindWorkspaceKey = (actor: string | undefined) => [
	"bind-workspace",
	actor,
];

// Only the authenticated workspace coordinator polls. Existing feature queries
// keep their own keys so mutation invalidation and optimistic updates still work.
export async function readBindWorkspace(
	client: QueryClient,
	actor: string,
	signal?: AbortSignal,
): Promise<BindWorkspace> {
	if (supabaseService.getSession()?.user.id !== actor)
		throw new Error(t("Аккаунт изменился"));
	const keys = [
		["shared-binds", actor],
		["personal-binds", actor, actor],
		["bind-branches", actor],
	];
	const versions = keys.map(
		(key) => client.getQueryState(key)?.dataUpdateCount ?? 0,
	);
	const previous = client.getQueryData<BindWorkspace>(bindWorkspaceKey(actor));
	const response = await authenticatedFetch("/api/binds?action=workspace", {
		headers: previous?.workspaceEtag
			? { "If-None-Match": previous.workspaceEtag }
			: undefined,
		cache: "no-store",
		signal: signal
			? AbortSignal.any([signal, AbortSignal.timeout(30000)])
			: undefined,
	});
	if (response.status === 304 && previous?.workspaceEtag) {
		if (supabaseService.getSession()?.user.id !== actor)
			throw new Error(t("Аккаунт изменился"));
		signal?.throwIfAborted();
		return previous;
	}
	const data = await response.json();
	if (!response.ok)
		throw Object.assign(
			new Error(data.error ?? t("Не удалось загрузить базу биндов")),
			{ status: response.status },
		);
	if (supabaseService.getSession()?.user.id !== actor)
		throw new Error(t("Аккаунт изменился"));
	signal?.throwIfAborted();
	if (
		!Array.isArray(data.categories) ||
		!Array.isArray(data.folders) ||
		!Array.isArray(data.binds) ||
		!data.branches ||
		!Array.isArray(data.branches.incoming) ||
		!Array.isArray(data.branches.outgoing)
	)
		throw new Error(t("Сервер не подтвердил загрузку базы биндов"));
	const workspace: BindWorkspace = {
		...data,
		workspaceEtag: response.headers.get("etag") ?? undefined,
	};
	const values = [
		workspace.binds.filter((bind) => bind.ownerId === null),
		workspace.binds.filter((bind) => bind.ownerId === actor),
		workspace.branches,
	];
	keys.forEach((key, index) => {
		// A move, edit or branch choice made during the read takes precedence.
		if ((client.getQueryState(key)?.dataUpdateCount ?? 0) === versions[index])
			client.setQueryData(key, values[index]);
	});
	return workspace;
}

export function fetchBindWorkspace(client: QueryClient, actor: string) {
	return client.fetchQuery({
		queryKey: bindWorkspaceKey(actor),
		queryFn: ({ signal }) => readBindWorkspace(client, actor, signal),
		staleTime: 30000,
	});
}

/**
 * Whether the first load of the bind workspace has finished (or failed).
 * Pages that count binds wait for it instead of showing zeros that jump to
 * real numbers a moment later.
 */
export function useBindWorkspaceSettled(actor: string | undefined) {
	const client = useQueryClient();
	return useSyncExternalStore(
		(onChange) => client.getQueryCache().subscribe(onChange),
		() => {
			const status = client.getQueryState(bindWorkspaceKey(actor))?.status;
			return status === "success" || status === "error";
		},
	);
}
