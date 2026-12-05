import { LoadingState } from "@/components/ui/LoadingState";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { BindProposals } from "@/features/shared-binds/BindProposals";
import { sharedBindsService } from "@/services/shared-binds.service";
import { localeTag, t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
export function ProposalWorkflow() {
	const [mode, setMode] = useState("pending");
	const user = useAuthStore((s) => s.session?.user);
	const results = useQuery({
		queryKey: ["proposal-results", user?.id],
		queryFn: () => sharedBindsService.proposalResults(),
	});
	return (
		<>
			<nav
				aria-label={t("Статус предложений")}
				className="flex overflow-auto gap-1 mb-4"
			>
				{[
					["pending", t("На проверке")],
					["accepted", t("Принятые")],
					["rejected", t("Отклонённые")],
					["mine", t("Мои")],
				].map(([id, label]) => (
					<button
						type="button"
						key={id}
						className="space-tab"
						aria-pressed={mode === id}
						onClick={() => setMode(id)}
					>
						{label}
					</button>
				))}
			</nav>
			{mode === "pending" || mode === "mine" ? (
				<BindProposals mineOnly={mode === "mine"} />
			) : (
				<>
					<p className="mb-3 text-xs text-muted">
						{t("Результаты ваших предложений, доступные в журнале.")}
					</p>
					{results.isPending ? (
						<LoadingState message={t("Загрузка…")} />
					) : results.error ? (
						<p role="alert">
							{t("Не удалось загрузить результаты.")}{" "}
							<button type="button" onClick={() => void results.refetch()}>
								{t("Повторить")}
							</button>
						</p>
					) : results.data?.filter((r) => r.status === mode).length ? (
						<ul>
							{results.data
								.filter((r) => r.status === mode)
								.map((r) => (
									<li className="border-b border-border py-3" key={r.id}>
										{r.title}
										<time className="block text-xs text-muted">
											{new Date(r.resolvedAt).toLocaleString(localeTag())}
										</time>
									</li>
								))}
						</ul>
					) : (
						<p className="p-4 text-muted">
							{t("В этом статусе предложений нет.")}
						</p>
					)}
				</>
			)}
		</>
	);
}
