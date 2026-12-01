import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { bootstrapApp } from "@/app/bootstrap";
import type { Bind } from "@/entities/bind";
import { bindWorkspaceKey } from "@/services/bind-workspace.service";
import { subscribeBindChanges } from "@/services/knowledge/bind-transfers";
import { useAuthStore } from "@/store/auth.store";
import { useBindLinksStore } from "@/store/bind-links.store";
import { useKnowledgeStore } from "@/store/knowledge.store";
import {
	resolveBranch,
	useWorkspaceSharedBinds,
} from "./useWorkspaceSharedBinds";

// Keep cloud records separate from the browser's editable knowledge snapshot.
export function WorkspaceSharedBindsSync({ enabled = true, poll = true } = {}) {
	const { user, common, personal, branches, links, workspace } =
		useWorkspaceSharedBinds({
			enabled,
			poll,
		});
	const client = useQueryClient();
	// biome-ignore lint/correctness/useExhaustiveDependencies: retry initialization after a successful refresh.
	useEffect(() => {
		if (enabled && workspace.isSuccess)
			void bootstrapApp(client).catch(() => undefined);
	}, [enabled, client, workspace.isSuccess, workspace.dataUpdatedAt]);
	useEffect(
		() =>
			subscribeBindChanges(async (actor, result) => {
				if (actor !== user?.id) return;
				const commonKey = ["shared-binds", actor],
					personalKey = ["personal-binds", actor, actor];
				await Promise.all([
					client.cancelQueries({ queryKey: bindWorkspaceKey(actor) }),
					client.cancelQueries({ queryKey: commonKey }),
					client.cancelQueries({ queryKey: personalKey }),
				]);
				if (useAuthStore.getState().session?.user.id !== actor) return;
				const merge = (old: Bind[] | undefined, rows: Bind[]) => {
					const updated = new Map(rows.map((b) => [b.id, b]));
					return [...(old ?? []).filter((b) => !updated.has(b.id)), ...rows];
				};
				client.setQueryData<Bind[]>(commonKey, (old) =>
					merge(
						old,
						result.binds.filter((b) => b.ownerId === null),
					),
				);
				client.setQueryData<Bind[]>(personalKey, (old) =>
					merge(
						old,
						result.binds.filter((b) => b.ownerId === actor),
					),
				);
				for (const [source, id] of Object.entries(result.replacements))
					useBindLinksStore.getState().link(actor, source, id);
			}),
		[client, user?.id],
	);
	const locals = useKnowledgeStore((s) => s.binds);
	useEffect(() => {
		const values = (common.data ?? [])
			.filter((b) => !b.archived)
			.filter(
				(b) =>
					![...locals, ...(personal.data ?? [])].some(
						(local) => local.id === links[b.id] && local.archived,
					),
			)
			.map((base) => {
				const own = (personal.data ?? []).find(
					(b) => b.sourceBindId === base.id && !b.archived,
				);
				const local = locals.find(
					(b) => b.id === links[base.id] && !b.archived,
				);
				return {
					...resolveBranch(
						base,
						own ?? (local?.ownerId === null ? undefined : local),
						branches.data,
					).bind,
					id: local?.id ?? base.id,
					sourceBindId: base.id,
				};
			});
		useKnowledgeStore.setState({ remoteBinds: values });
	}, [common.data, personal.data, branches.data, locals, links]);
	useEffect(() => {
		if (user?.id && common.data)
			useBindLinksStore.getState().remember(user.id, links);
	}, [user?.id, common.data, links]);
	useEffect(
		() => () => {
			useKnowledgeStore.setState({ remoteBinds: [] });
		},
		[],
	);
	return null;
}
