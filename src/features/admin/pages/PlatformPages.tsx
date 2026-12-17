import { Link } from "@tanstack/react-router";
import { LoadingState } from "@/components/ui";
import type { OverviewUser } from "@/features/accounts/AdminOverview";
import {
	useAccounts,
	useAIRuntime,
	useAIStatus,
	useCatalog,
} from "@/features/operations/data";
import {
	Badge,
	Panel,
	QueryState,
	Row,
	stillLoading,
	Unavailable,
} from "@/features/operations/OperationsWorkspace";
import { useProjectCatalog } from "@/services/project-catalog.service";
import { t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import {
	aiInterfaceEnabled,
	can,
	canAccessPage,
	canTrain,
} from "../../../../shared/access.js";

export function IntegrationsPage() {
	const user = useAuthStore((s) => s.session?.user),
		configured = useAuthStore((s) => s.configured);
	const ai = useAIStatus();
	const canReadAI = aiInterfaceEnabled() && can(user?.access, "tools");
	const canManageIntegrations = can(user?.access, "technical");
	const showAI =
		canReadAI &&
		(ai.isPending || Boolean(ai.error) || Boolean(ai.data?.configured));
	if (!showAI && !configured && !canManageIntegrations) return null;
	return (
		<Panel title={t("Подключения")}>
			{showAI && (
				<Row
					title={t("Провайдер AI")}
					detail={t("Проверка конфигурации, не тестовый запрос к модели.")}
				>
					<div className="ops-row-side">
						<QueryState query={ai} />
						{ai.data?.configured && (
							<Badge>
								{ai.data.provider} · {ai.data.model}
							</Badge>
						)}
					</div>
				</Row>
			)}
			{configured && (
				<Row
					title="Supabase"
					detail={t(
						"Наличие клиентской конфигурации не подтверждает доступность базы.",
					)}
				>
					<Badge>{t("Конфигурация подключена")}</Badge>
				</Row>
			)}
			{canManageIntegrations && (
				<Row title={t("Управление подключениями")}>
					<Link to="/admin" hash="integrations-settings" className="ui-button">
						{t("Открыть настройки")}
					</Link>
				</Row>
			)}
		</Panel>
	);
}
export function AccessReviewPage({
	onUser,
}: {
	onUser: (user: OverviewUser) => void;
}) {
	const accounts = useAccounts(),
		catalog = useCatalog();
	const privileged = new Set(
		catalog.data?.roles
			.filter((r) =>
				r.permissions.some((p) =>
					[
						"users.manage",
						"roles.manage",
						"technical",
						"ai.publish",
						"knowledge.write",
					].includes(p),
				),
			)
			.map((r) => r.id),
	);
	const users = accounts.data?.users ?? [];
	const candidates = users.filter(
		(u) =>
			u.status === "pending" ||
			!u.roles.length ||
			u.roles.some((r) => privileged.has(r)),
	);
	const complete = accounts.data && users.length === accounts.data.total;
	return (
		<div className="ops-stack">
			<Panel title={t("Рекомендации по доступам")}>
				<QueryState query={accounts} />
				<QueryState query={catalog} />
				{accounts.data && (
					<p className="ops-note">
						{t("Проверено")} {users.length} {t("из")} {accounts.data.total}{" "}
						{t("аккаунтов. Рекомендации не меняют доступ автоматически.")}
					</p>
				)}
				{!accounts.isPending &&
					!accounts.error &&
					!catalog.isPending &&
					!catalog.error &&
					candidates.map((u) => (
						<Row
							key={u.id}
							title={u.display_name || u.email}
							detail={
								!u.roles.length
									? t("Нет назначенных ролей")
									: u.status === "pending"
										? t("Ожидает выдачи доступа")
										: t(
												"Привилегированный аккаунт — проверьте необходимость прав",
											)
							}
						>
							<button
								type="button"
								className="ui-button"
								onClick={() => onUser(u)}
							>
								{t("Проверить")}
							</button>
						</Row>
					))}
			</Panel>
			{complete &&
				catalog.data &&
				catalog.data.roles.some(
					(r) => !r.is_system && !users.some((u) => u.roles.includes(r.id)),
				) && (
					<Panel title={t("Неиспользуемые пользовательские роли")}>
						{catalog.data.roles
							.filter(
								(r) =>
									!r.is_system && !users.some((u) => u.roles.includes(r.id)),
							)
							.map((r) => (
								<Row key={r.id} title={r.name}>
									<Badge>{t("Не назначена")}</Badge>
								</Row>
							))}
					</Panel>
				)}
		</div>
	);
}
export function ProjectsPage() {
	const projects = useProjectCatalog();
	if (!projects.data?.length) return null;
	return (
		<Panel title={t("Проекты справочника")}>
			<p className="ops-note">
				{t("Единый каталог проектов для почт, бонусов и AI-инструкций.")}
			</p>
			<QueryState query={projects} />
			{projects.data.map((p) => (
				<Row key={p.id} title={p.name} detail={p.id}>
					<Badge>{p.slug}</Badge>
				</Row>
			))}
		</Panel>
	);
}
export function AIOverviewPage() {
	const user = useAuthStore((s) => s.session?.user);
	const ai = useAIStatus(),
		runtime = useAIRuntime();
	const feedback = runtime.data?.document.feedback ?? [];
	const canReadAI = aiInterfaceEnabled() && can(user?.access, "tools");
	const canReadQuality = canTrain(user?.access);
	return (
		<div className="ops-stack">
			{canReadAI && (
				<Panel title={t("Среда выполнения AI")}>
					<>
						<QueryState query={ai} />
						{ai.data?.configured && (
							<Row title={ai.data.provider} detail={ai.data.model}>
								<Badge>{t("Настроен")}</Badge>
							</Row>
						)}
					</>
				</Panel>
			)}
			{canReadQuality && (
				<Panel title={t("Сигналы качества")}>
					<>
						<QueryState query={runtime} />
						{runtime.data && (
							<>
								<Row
									title={t("Оценки ответов")}
									detail={t(
										"Последние 100 записей; не доля принятых или отправленных ответов.",
									)}
								>
									<Badge>
										{feedback.filter((f) => f.rating === "positive").length}{" "}
										{t("полезных /")} {feedback.length} {t("оценок")}
									</Badge>
								</Row>
								<Row
									title={t("Опубликованные записи")}
									detail={t(
										"Количество записей с опубликованной версией; это не размер векторного индекса.",
									)}
								>
									<Badge>
										{
											runtime.data.document.entries.filter(
												(e) => e.status !== "archived" && e.published,
											).length
										}
									</Badge>
								</Row>
							</>
						)}
					</>
				</Panel>
			)}
		</div>
	);
}
export function ModelsPage() {
	const ai = useAIStatus();
	const access = useAuthStore((s) => s.session?.user.access);
	if (!can(access, "tools")) return null;
	return (
		<Panel title={t("Модели и маршрутизация задач")}>
			<QueryState query={ai} />
			{ai.data?.configured && (
				<Row title={t("Основная модель")} detail={ai.data.provider}>
					<Badge>{ai.data.model}</Badge>
				</Row>
			)}
		</Panel>
	);
}
export function LearningPage() {
	return null;
}
export function BoundaryPage({ section }: { section: string }) {
	if (section === "learning") return <LearningPage />;
	if (section === "models") return <ModelsPage />;
	return null;
}
export function DashboardPage({
	onUser,
	onSection,
}: {
	onUser: (user: OverviewUser) => void;
	onSection: (id: string) => void;
}) {
	const accounts = useAccounts();
	const user = useAuthStore((s) => s.session?.user);
	const rows = accounts.data?.users ?? [];
	// One loader for the whole overview: metrics arriving later would push
	// the panels below them down.
	if (stillLoading(accounts)) return <LoadingState className="ops-empty" />;
	return (
		<div className="ops-stack">
			<QueryState query={accounts} />
			{accounts.data && (
				<div className="ops-metrics">
					{[
						[t("Аккаунты"), accounts.data.total],
						[
							t("Активные в выборке"),
							rows.filter((u) => u.status === "active").length,
						],
					].map(([label, value]) => (
						<div key={label}>
							<span>{label}</span>
							<strong>{value}</strong>
							<small>{t("{length} загружено", { length: rows.length })}</small>
						</div>
					))}
				</div>
			)}
			<div className="ops-two-col">
				<Panel title={t("Требует внимания")}>
					{rows
						.filter((u) => u.status === "pending" || !u.roles.length)
						.map((u) => (
							<Row
								key={u.id}
								title={u.display_name || u.email}
								detail={t("Требуется проверка доступа")}
							>
								<button
									className="ui-button"
									type="button"
									onClick={() => onUser(u)}
								>
									{t("Открыть")}
								</button>
							</Row>
						))}
					{accounts.data &&
						!rows.some((u) => u.status === "pending" || !u.roles.length) && (
							<Unavailable
								message={t("В загруженной выборке нет запросов доступа.")}
							/>
						)}
					{canAccessPage(user?.access, "/admin", "access") && (
						<Row title={t("Проверка привилегий")}>
							<button
								className="ui-button"
								type="button"
								onClick={() => onSection("access")}
							>
								{t("Роли и доступы")}
							</button>
						</Row>
					)}
				</Panel>
				<IntegrationsPage />
			</div>
		</div>
	);
}

export function SystemHealthPage() {
	return <IntegrationsPage />;
}
