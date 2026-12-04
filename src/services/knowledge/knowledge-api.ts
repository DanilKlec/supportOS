import type { Bind, BindHistoryEntry } from "@/entities/bind";
import type { KnowledgeCategory, KnowledgeFolder } from "@/entities/knowledge";
import { authenticatedFetch } from "@/services/authenticated-fetch";
import { supabaseService } from "@/services/supabase.service";
import { t } from "@/shared/i18n";
import type { BindTransferPayload, BindTransferResult } from "./bind-transfers";
import type { KnowledgeDatabase } from "./knowledge-import-export";

// Server transport only; loading a query must not hydrate the runtime store.
async function knowledgeApi<T = Partial<KnowledgeDatabase>>(
	body?: Record<string, unknown>,
	readPath = "/api/binds?action=knowledge&history=0",
): Promise<T> {
	const response = await authenticatedFetch(
		body ? "/api/binds" : readPath,
		body
			? {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				}
			: undefined,
	);
	const result = await response.json();

	if (!response.ok) {
		throw Object.assign(
			new Error(result.error ?? t("Не удалось синхронизировать базу знаний")),
			{ status: response.status },
		);
	}

	return result;
}

let databaseMutationQueue = Promise.resolve();

function enqueueKnowledgeMutation(body: Record<string, unknown>) {
	const accountId = supabaseService.getSession()?.user.id;

	if (!accountId) return;

	databaseMutationQueue = databaseMutationQueue
		.then(async () => {
			if (supabaseService.getSession()?.user.id !== accountId) return;
			await knowledgeApi(body);
		})
		.catch(() => undefined);
}

// In-memory request sequencing, not a persistent/local fallback write queue.
export const databaseKnowledgeService = {
	setPersonalBindArchived(id: string, archived: boolean): Promise<Bind> {
		const accountId = supabaseService.getSession()?.user.id;
		const request = databaseMutationQueue.then(async () => {
			if (!accountId || supabaseService.getSession()?.user.id !== accountId)
				throw new Error(t("Аккаунт изменился. Повторите действие"));
			const bind = await knowledgeApi<Bind>({
				action: "personal-archive",
				id,
				archived,
			});
			if (
				bind.id !== id ||
				bind.ownerId !== accountId ||
				bind.archived !== archived
			)
				throw new Error(t("Сервер не подтвердил изменение личного архива"));
			return bind;
		});
		databaseMutationQueue = request.then(
			() => undefined,
			() => undefined,
		);
		return request;
	},
	transferBinds(payload: BindTransferPayload): Promise<BindTransferResult> {
		const accountId = supabaseService.getSession()?.user.id;
		const request = databaseMutationQueue.then(async () => {
			if (!accountId || supabaseService.getSession()?.user.id !== accountId)
				throw new Error(t("Аккаунт изменился. Повторите перенос"));
			const result = await knowledgeApi<BindTransferResult>({
				action: "knowledge-transfer",
				payload,
			});
			if (
				!Array.isArray(result.binds) ||
				!result.binds.length ||
				!result.replacements ||
				typeof result.replacements !== "object"
			)
				throw new Error(t("Сервер не подтвердил перенос биндов"));
			return result;
		});
		databaseMutationQueue = request.then(
			() => undefined,
			() => undefined,
		);
		return request;
	},
	loadKnowledge: () => knowledgeApi(),
	loadBindHistory: (id: string) =>
		knowledgeApi<BindHistoryEntry[]>(
			undefined,
			`/api/binds?action=knowledge-history&bind_id=${encodeURIComponent(id)}`,
		),
	saveCategory: (category: KnowledgeCategory) =>
		enqueueKnowledgeMutation({
			action: "knowledge-save",
			categories: [category],
		}),
	saveFolder: (folder: KnowledgeFolder) =>
		enqueueKnowledgeMutation({ action: "knowledge-save", folders: [folder] }),
	saveBind: (bind: Bind) =>
		enqueueKnowledgeMutation({ action: "knowledge-save", binds: [bind] }),
	saveMany: ({
		categories,
		folders,
		binds,
	}: {
		categories?: KnowledgeCategory[];
		folders?: KnowledgeFolder[];
		binds?: Bind[];
	}) =>
		enqueueKnowledgeMutation({
			action: "knowledge-save",
			...(categories?.length ? { categories } : {}),
			...(folders?.length ? { folders } : {}),
			...(binds?.length ? { binds } : {}),
		}),
	deleteCategory: (id: string) =>
		enqueueKnowledgeMutation({
			action: "knowledge-delete",
			entity: "category",
			id,
		}),
	deleteFolder: (id: string) =>
		enqueueKnowledgeMutation({
			action: "knowledge-delete",
			entity: "folder",
			id,
		}),
	deleteBind: (id: string) =>
		enqueueKnowledgeMutation({
			action: "knowledge-delete",
			entity: "bind",
			id,
		}),
};

export async function backupRequest(body: Record<string, unknown>) {
	const response = await authenticatedFetch("/api/binds", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	const result = await response.json();
	if (!response.ok)
		throw new Error(result.error ?? t("Не удалось обработать копию"));
	return result;
}

export async function exportKnowledgeJson(): Promise<string> {
	const response = await authenticatedFetch("/api/binds?action=backup-export");
	const snapshot = await response.json();
	if (!response.ok)
		throw new Error(snapshot.error ?? t("Не удалось создать копию"));
	return JSON.stringify(snapshot, null, 2);
}
