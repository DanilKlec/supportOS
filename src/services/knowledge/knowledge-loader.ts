import type { QueryClient } from "@tanstack/react-query";
import { fetchBindWorkspace } from "@/services/bind-workspace.service";
import { supabaseService } from "@/services/supabase.service";
import { t } from "@/shared/i18n";
import { useKnowledgeStore } from "@/store";
import { databaseKnowledgeService } from "./knowledge-api";
import {
	type KnowledgeDatabase,
	normalizeDatabase,
} from "./knowledge-import-export";

export async function loadKnowledge(
	accountId: string | undefined,
	client?: QueryClient,
): Promise<KnowledgeDatabase> {
	if (!accountId) throw new Error(t("Войдите с личным аккаунтом"));
	if (supabaseService.getSession()?.user.id !== accountId)
		throw new Error(t("Аккаунт изменился"));
	const loaded = client
		? await fetchBindWorkspace(client, accountId)
		: await databaseKnowledgeService.loadKnowledge();
	if (supabaseService.getSession()?.user.id !== accountId)
		throw new Error(t("Аккаунт изменился"));
	const database = normalizeDatabase(loaded ?? {});
	const personalSources = new Set(
		database.binds
			.filter((bind) => bind.ownerId && bind.sourceBindId)
			.map((bind) => bind.sourceBindId),
	);
	database.binds = database.binds.filter(
		(bind) => bind.ownerId !== null || !personalSources.has(bind.id),
	);

	const runtime = useKnowledgeStore.getState();
	runtime.setKnowledge({
		...database,
		search: runtime.search,
		language: runtime.language,
	});

	return database;
}
