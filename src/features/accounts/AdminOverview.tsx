import { LoadingState } from "@/components/ui/LoadingState";
import { useQuery } from "@tanstack/react-query";
import { BindProposals } from "@/features/shared-binds/BindProposals";
import { authenticatedFetch } from "@/services/authenticated-fetch";
import { sharedBindsService } from "@/services/shared-binds.service";
import { t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { aiInterfaceEnabled, can } from "../../../shared/access.js";
import { ErrorToast } from "@/shared/errors/error-toasts";

const canReadAI = (access: unknown) =>
	aiInterfaceEnabled() && can(access, "tools");
export interface OverviewUser {
	id: string;
	email: string;
	display_name: string;
	status: string;
	roles: string[];
	version: number;
}
export function needsAccess(user: OverviewUser) {
	return (
		user.status === "pending" ||
		(user.status === "active" && user.roles.length === 0)
	);
}
async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
	const r = await authenticatedFetch(path, { signal });
	const data: unknown = await r.json();
	if (!r.ok)
		throw new Error(
			(data as { error?: string }).error ?? t("Не удалось получить данные"),
		);
	return data as T;
}
export function AdminOverview({
	onUser,
	onAudit,
}: {
	onUser: (user: OverviewUser) => void;
	onAudit: () => void;
}) {
	const user = useAuthStore((s) => s.session?.user);
	const access = user?.access;
	const accounts = useQuery({
		queryKey: ["admin-overview-users", user?.id],
		enabled: can(access, "users.manage"),
		staleTime: 30000,
		queryFn: async ({ signal }) => {
			const users: OverviewUser[] = [];
			let total = 0;
			for (let page = 1; page <= 20; page++) {
				const data = await get<{ users: OverviewUser[]; total: number }>(
					"/api/accounts?action=users&page=" + page,
					signal,
				);
				total = data.total;
				users.push(...data.users);
				if (users.length >= total || !data.users.length) break;
			}
			return {
				users: [...new Map(users.map((u) => [u.id, u])).values()],
				total,
			};
		},
	});
	const proposals = useQuery({
		queryKey: ["bind-proposals", user?.id, undefined],
		enabled: can(access, "knowledge.write"),
		queryFn: () => sharedBindsService.proposals(),
		staleTime: 30000,
	});
	const ai = useQuery({
		queryKey: ["admin-overview-ai", user?.id],
		enabled: canReadAI(access),
		queryFn: ({ signal }) =>
			get<{ configured?: boolean; provider?: string }>(
				"/api/ai/status",
				signal,
			),
		staleTime: 30000,
	});
	if (!can(access, "users.manage")) return null;
	const pending = accounts.data?.users.filter(needsAccess) ?? [];
	const incomplete =
		accounts.data && accounts.data.users.length < accounts.data.total;
	return (
		<div className="space-y-5">
			<div className="flex items-center justify-between gap-3">
				<div>
					<h2 className="text-xl font-semibold">{t("Обзор администратора")}</h2>
					<p className="mt-1 text-xs text-muted">
						{t("Доступы, проверка контента и состояние сервисов")}
					</p>
				</div>
				<button
					type="button"
					className="ui-button ui-button--secondary border border-border"
					onClick={() => {
						void accounts.refetch();
						if (can(access, "knowledge.write")) void proposals.refetch();
						if (canReadAI(access)) void ai.refetch();
					}}
				>
					{t("Обновить обзор")}
				</button>
			</div>
			<div className="grid gap-3 sm:grid-cols-3">
				{[
					{
						title: t("Пользователей"),
						value: accounts.error
							? t("Недоступно")
							: (accounts.data?.total ?? "…"),
					},
					{
						title: incomplete
							? t("Без доступа среди загруженных")
							: t("Ожидают доступа"),
						value: accounts.error
							? t("Недоступно")
							: accounts.data
								? pending.length
								: "…",
					},
					...(can(access, "knowledge.write")
						? [
								{
									title: t("Предложений на проверку"),
									value: proposals.error
										? t("Недоступно")
										: (proposals.data?.length ?? "…"),
								},
							]
						: []),
				].map((c) => (
					<div
						key={c.title}
						className="rounded-2xl border border-border bg-background p-4"
					>
						<p className="text-xs text-muted">{c.title}</p>
						<p className="mt-3 text-2xl font-semibold">{c.value}</p>
					</div>
				))}
			</div>
			<section className="rounded-2xl border border-border p-4">
				<h3 className="mb-3 font-semibold">{t("Нужно выдать доступ")}</h3>
				<ErrorToast message={accounts.error ? accounts.error.message : undefined} />
				{incomplete && (
					<p className="mb-3 text-xs text-amber-400">
						{t("Загружено")} {accounts.data?.users.length} {t("из")}{" "}
						{accounts.data?.total}
						{t(". Полный список доступен во вкладке пользователей.")}
					</p>
				)}
				{accounts.isPending && (
					<LoadingState message={t("Загрузка…")} />
				)}
				{!accounts.error && accounts.data && !pending.length && (
					<p className="text-sm text-muted">
						{t("В загруженном списке нет аккаунтов, ожидающих доступа.")}
					</p>
				)}
				<div className="max-h-72 divide-y divide-border overflow-auto">
					{pending.map((u) => (
						<div
							key={u.id}
							className="flex items-center justify-between gap-3 py-3"
						>
							<div className="min-w-0">
								<p className="truncate text-sm">{u.display_name || u.email}</p>
								<p className="truncate text-xs text-muted">{u.email}</p>
							</div>
							<button
								type="button"
								onClick={() => onUser(u)}
								className="ui-button ui-button--secondary shrink-0 border border-border"
							>
								{t("Настроить доступ")}
							</button>
						</div>
					))}
				</div>
				<button
					type="button"
					onClick={onAudit}
					className="mt-3 text-xs underline underline-offset-4"
				>
					{t("Журнал изменений ролей и доступов")}
				</button>
			</section>
			<section className="rounded-2xl border border-border p-4">
				<h3 className="mb-3 font-semibold">{t("Интеграции")}</h3>
				<div className="grid gap-3 sm:grid-cols-2">
					{canReadAI(access) && (
						<div className="rounded-xl bg-background p-4">
							<h4 className="text-sm">{t("ИИ")}</h4>
							<p className="mt-2 text-xs text-muted">
								{ai.error
									? ai.error.message
									: ai.isPending
										? t("Проверка…")
										: ai.data?.configured
											? t("Ключ настроен · ") + ai.data.provider
											: t("Ключ не настроен")}
							</p>
							<p className="mt-2 text-xs text-muted">
								{t("Проверка конфигурации, без тестового запроса к модели.")}
							</p>
						</div>
					)}
				</div>
			</section>
			{can(access, "knowledge.write") && <BindProposals />}
		</div>
	);
}
