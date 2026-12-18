import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import type { Bind } from "@/entities/bind";
import {
	bindWorkspaceKey,
	readBindWorkspace,
} from "@/services/bind-workspace.service";
import {
	type BindBranches,
	sharedBindsService,
} from "@/services/shared-binds.service";
import { t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { EMPTY_BIND_LINKS, useBindLinksStore } from "@/store/bind-links.store";
import { useKnowledgeStore } from "@/store/knowledge.store";
import { can } from "../../../shared/access.js";
import { reconcileBindLinks } from "./bind-links";

// Spread routine refreshes across agents after a shift-wide login.
function workspacePollInterval(actor: string) {
	let hash = 0;
	for (let i = 0; i < actor.length; i++)
		hash = (Math.imul(hash, 31) + actor.charCodeAt(i)) >>> 0;
	return 45000 + (hash % 15001);
}

export function useWorkspaceSharedBinds({ enabled = true, poll = false } = {}) {
	const user = useAuthStore((s) => s.session?.user);
	const client = useQueryClient();
	const workspace = useQuery({
		queryKey: bindWorkspaceKey(user?.id),
		queryFn: ({ signal }) => {
			if (!user) throw new Error(t("Войдите с личным аккаунтом"));
			return readBindWorkspace(client, user.id, signal);
		},
		enabled: enabled && can(user?.access, "binds.read"),
		staleTime: 30000,
		refetchInterval: poll && user ? workspacePollInterval(user.id) : false,
		refetchOnMount: false,
		refetchOnWindowFocus: poll,
	});
	const workspaceLoaded =
		enabled && can(user?.access, "binds.read") && Boolean(workspace.data);
	const common = useQuery({
		queryKey: ["shared-binds", user?.id],
		queryFn: () => sharedBindsService.list(),
		enabled: workspaceLoaded,
		staleTime: 30000,
		refetchOnMount: false,
		refetchOnWindowFocus: false,
	});
	const personal = useQuery({
		queryKey: ["personal-binds", user?.id, user?.id],
		queryFn: () => sharedBindsService.personal(user!.id),
		enabled: workspaceLoaded,
		staleTime: 30000,
		refetchOnMount: false,
		refetchOnWindowFocus: false,
	});
	const branches = useQuery({
		queryKey: ["bind-branches", user?.id],
		queryFn: () => sharedBindsService.branches(),
		enabled: workspaceLoaded,
		staleTime: 30000,
		refetchOnMount: false,
		refetchOnWindowFocus: false,
	});
	const locals = useKnowledgeStore((s) => s.binds);
	const saved = useBindLinksStore((s) =>
		user?.id ? (s.accounts[user.id] ?? EMPTY_BIND_LINKS) : EMPTY_BIND_LINKS,
	);
	const links = useMemo(
		() => reconcileBindLinks(common.data ?? [], locals, saved),
		[common.data, locals, saved],
	);
	return {
		user,
		common: {
			...common,
			error: common.error ?? workspace.error,
			isLoading: common.isLoading || workspace.isLoading,
			isFetching: common.isFetching || workspace.isFetching,
			refetch:
				workspace.data && !workspace.error ? common.refetch : workspace.refetch,
		},
		personal: {
			...personal,
			error: personal.error ?? workspace.error,
			isLoading: personal.isLoading || workspace.isLoading,
		},
		branches,
		links,
		workspace,
	};
}

export function resolveBranch(
	base: Bind,
	own: Bind | undefined,
	branches: BindBranches | undefined,
) {
	const choice = branches?.choices[base.id] ?? (own ? "mine" : "main");
	const received = branches?.incoming.find(
		(s) => s.sourceId === base.id && s.id === choice,
	);
	if (received)
		return { branch: choice, bind: received.bind, label: received.sender };
	if (choice === "main")
		return { branch: "main", bind: base, label: t("Общая") };
	return {
		branch: "mine",
		bind: own ?? base,
		label: own ? t("Моя") : t("Моя · из основной"),
	};
}
