import { Activity } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { accessApi } from "@/features/accounts/access-api";
import { sharedBindsService } from "@/services/shared-binds.service";
import { t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { can } from "../../../shared/access.js";
export function TeamActivity() {
	const user = useAuthStore((s) => s.session?.user);
	const [filter, setFilter] = useState("all");
	const audit = useQuery({
		queryKey: ["team-audit", user?.id],
		enabled: can(user?.access, "users.manage"),
		queryFn: () => accessApi("audit"),
	});
	const content = useQuery({
		queryKey: ["proposal-results", user?.id],
		enabled: can(user?.access, "binds.read"),
		queryFn: () => sharedBindsService.proposalResults(),
	});
	const sources = [
		{
			id: "access",
			label: t("Доступы"),
			query: audit,
			allowed: can(user?.access, "users.manage"),
		},
		{
			id: "content",
			label: t("Контент"),
			query: content,
			allowed: can(user?.access, "binds.read"),
		},
	].filter((s) => s.allowed);
	const effectiveFilter = sources.some((s) => s.id === filter) ? filter : "all";
	return (
		<>
			<nav
				className="flex gap-1 overflow-auto mb-4"
				aria-label={t("Фильтр активности")}
			>
				{[
					["all", t("Все")],
					["access", t("Доступы")],
					["content", t("Контент")],
				]
					.filter(([id]) => id === "all" || sources.some((s) => s.id === id))
					.map(([id, label]) => (
						<button
							type="button"
							className="space-tab"
							key={id}
							aria-pressed={effectiveFilter === id}
							onClick={() => setFilter(id)}
						>
							{label}
						</button>
					))}
			</nav>
			{sources
				.filter((s) => effectiveFilter === "all" || s.id === effectiveFilter)
				.map((s) => (
					<section
						className="activity-card mb-4 rounded-xl border border-border bg-surface p-4"
						key={s.id}
					>
						<h2 className="font-semibold mb-2">{s.label}</h2>
						{s.query.isPending ? (
							<p>{t("Загрузка событий…")}</p>
						) : s.query.error ? (
							<p role="alert">
								{t("Не удалось загрузить события.")}{" "}
								<button
									type="button"
									className="underline"
									onClick={() => void s.query.refetch()}
								>
									{t("Повторить")}
								</button>
							</p>
						) : (
							<ActivityRows kind={s.id} data={s.query.data} />
						)}
					</section>
				))}
		</>
	);
}
function ActivityRows({ kind, data }: { kind: string; data: any }) {
	const rows: any[] = kind === "content" ? (data ?? []) : (data?.rows ?? []);
	return rows.length ? (
		<ul className="divide-y divide-border">
			{rows.map((r, i) => (
				<li className="py-3 text-sm" key={r.id ?? i}>
					<span>
						{kind === "content" ? r.title : r.actor_label}{" "}
						· {r.action ?? r.type ?? t("Событие")}
					</span>
					<time className="block text-xs text-muted">
						{r.created_at ?? r.resolvedAt}
					</time>
				</li>
			))}
		</ul>
	) : (
		<EmptyState
			icon={<Activity size={20} />}
			title={t("В доступном журнале нет событий.")}
		/>
	);
}
