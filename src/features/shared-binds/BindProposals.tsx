import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { sharedBindsService } from "@/services/shared-binds.service";
import { localeTag, t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { can } from "../../../shared/access.js";
import { BindDiff } from "./BindDiff";
import { ErrorToast } from "@/shared/errors/error-toasts";

export function BindProposals({
	sourceId,
	mineOnly = false,
	proposalId,
	expanded = false,
}: {
	sourceId?: string;
	mineOnly?: boolean;
	proposalId?: string;
	expanded?: boolean;
}) {
	const user = useAuthStore((s) => s.session?.user);
	const client = useQueryClient();
	const review = can(user?.access, "knowledge.write");
	const proposals = useQuery({
		queryKey: ["bind-proposals", user?.id, sourceId],
		queryFn: () => sharedBindsService.proposals(sourceId),
		refetchInterval: 30000,
	});
	const sources = useQuery({
		queryKey: ["shared-binds", user?.id],
		queryFn: () => sharedBindsService.list(),
	});
	const [busy, setBusy] = useState(""),
		[error, setError] = useState("");
	const resolve = async (action: string, id: string) => {
		setBusy(id);
		setError("");
		try {
			await sharedBindsService.branchAction(action, { proposalId: id });
			await Promise.all([
				client.invalidateQueries({ queryKey: ["bind-proposals"] }),
				client.invalidateQueries({ queryKey: ["proposal-results"] }),
				client.invalidateQueries({ queryKey: ["shared-binds"] }),
				client.invalidateQueries({ queryKey: ["bind-history"] }),
			]);
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setBusy("");
		}
	};
	return (
		<section className="rounded-2xl border border-border bg-surface p-4">
			<h2 className="text-sm font-semibold">
				{review
					? t("Предложения в основную ветку")
					: t("Мои предложения команде")}{" "}
				<span className="text-muted">
					{proposals.data
						? proposals.data.filter(
								(p) =>
									(!mineOnly || p.author_id === user?.id) &&
									(!proposalId || p.id === proposalId),
							).length
						: "—"}
				</span>
			</h2>
			<ErrorToast message={(error || proposals.error) ? error || proposals.error?.message : undefined} />
			{proposals.isPending && (
				<p className="mt-3 text-sm text-muted">{t("Загрузка предложений…")}</p>
			)}
			{proposals.data?.filter(
				(p) =>
					(!mineOnly || p.author_id === user?.id) &&
					(!proposalId || p.id === proposalId),
			).length === 0 && (
				<p className="mt-2 text-xs text-muted">
					{t("Нет предложений, ожидающих проверки.")}
				</p>
			)}
			{proposals.data
				?.filter(
					(p) =>
						(!mineOnly || p.author_id === user?.id) &&
						(!proposalId || p.id === proposalId),
				)
				.map((p) => {
					const base = sources.data?.find((b) => b.id === p.source_id);
					return (
						<details
							key={p.id}
							open={expanded || undefined}
							className="mt-3 rounded-xl border border-border p-3"
						>
							<summary className="cursor-pointer text-sm">
								{p.translations[0]?.title}{" "}
								<span className="text-xs text-muted">
									· {p.author} ·{" "}
									{new Date(p.created_at).toLocaleDateString(localeTag())}
								</span>
							</summary>
							<div className="mt-3">
								{base ? (
									<BindDiff
										before={{
											translations: base.translations,
											tags: base.tags,
										}}
										after={p}
									/>
								) : (
									<p className="text-sm text-muted">
										{t("Общая версия недоступна для сравнения.")}
									</p>
								)}
							</div>
							<div className="mt-3 flex flex-wrap gap-2">
								{review && (
									<>
										<button
											disabled={!!busy || !base}
											type="button"
											onClick={() => void resolve("accept", p.id)}
											className="ui-button ui-button--primary bg-accent text-accent-foreground"
										>
											{t("Принять изменение")}
										</button>
										<button
											disabled={!!busy}
											type="button"
											onClick={() => void resolve("reject", p.id)}
											className="ui-button ui-button--secondary border border-border"
										>
											{t("Отклонить")}
										</button>
									</>
								)}
								{p.author_id === user?.id && (
									<button
										disabled={!!busy}
										type="button"
										onClick={() => void resolve("withdraw", p.id)}
										className="ui-button ui-button--secondary border border-border"
									>
										{t("Отозвать предложение")}
									</button>
								)}
							</div>
						</details>
					);
				})}
		</section>
	);
}
