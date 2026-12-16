import {
	keepPreviousData,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
	CircleAlert,
	Mail,
	MessagesSquare,
	RefreshCw,
	ShieldCheck,
	ThumbsDown,
	ThumbsUp,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui";
import {
	type QualityList,
	type QualityReview,
	qualityService,
} from "@/services/quality.service";
import { showErrorToast } from "@/shared/errors/error-toasts";
import { localeTag, t } from "@/shared/i18n";
import "./quality.css";

const when = new Intl.DateTimeFormat(localeTag(), {
	day: "numeric",
	month: "short",
	hour: "2-digit",
	minute: "2-digit",
});

/** Where the reviewed conversation opens: the chat or the letter in tickets. */
export function reviewTarget(key: string) {
	const [kind, first, ...rest] = key.split(":");
	if (kind === "chat" && /^\d+$/.test(first ?? ""))
		return { to: "/inbox", search: { chatId: Number(first) } } as const;
	if (kind === "mail" && first && rest.length)
		return {
			to: "/tickets",
			search: { mailCase: { boxId: first, threadId: rest.join(":") } },
		} as const;
	return null;
}

/**
 * AI quality review on the team statistics page: the average per person, which points
 * fail most, and the conversations a manager should look at, with "Agree / Disagree".
 */
export function QualityReviews({
	days,
	agent,
	own = false,
}: {
	days: number;
	agent?: string;
	/** The person's own reviews on "My work": no team table and no manager buttons. */
	own?: boolean;
}) {
	const client = useQueryClient();
	const [all, setAll] = useState(false);
	const query = useQuery({
		queryKey: ["quality", days, agent ?? ""],
		queryFn: ({ signal }) => qualityService.list({ days, agent }, signal),
		placeholderData: keepPreviousData,
		retry: false,
		staleTime: 60_000,
	});
	const run = useMutation({
		mutationFn: () => qualityService.run(),
		onSuccess: (result) => {
			void client.invalidateQueries({ queryKey: ["quality"] });
			if (result.skipped === "ai")
				showErrorToast(
					t("ИИ не подключён: добавьте ключ в настройках сервера."),
				);
		},
		onError: (error) => showErrorToast(error.message),
	});
	const data = query.data;
	if (!data || data.ready === false) return null;
	if ((own || !data.manager) && !data.reviews.length) return null;
	const manager = data.manager && !own;
	const labels = new Map(data.criteria.map((item) => [item.id, item.label]));
	const shown = all
		? data.reviews
		: data.reviews.filter(
				(review) => review.flagged && review.verdict !== "disagree",
			);
	const total = data.agents.reduce((sum, item) => sum + item.count, 0);
	const average = total
		? Math.round(
				data.agents.reduce(
					(sum, item) => sum + (item.average ?? 0) * item.count,
					0,
				) / total,
			)
		: null;
	return (
		<section
			className="stats-card quality"
			aria-label={t("Качество ответов (ИИ)")}
		>
			<header className="quality-head">
				<h2>
					<ShieldCheck size={17} aria-hidden="true" />
					{t("Качество ответов (ИИ)")}
				</h2>
				{manager && (
					<Button
						size="small"
						disabled={run.isPending || !data.ai}
						onClick={() => run.mutate()}
						title={t("Проверить несколько последних закрытых диалогов сейчас")}
					>
						<RefreshCw size={14} aria-hidden="true" />
						{run.isPending ? t("Проверяем…") : t("Проверить сейчас")}
					</Button>
				)}
			</header>
			<p className="ticket-muted quality-intro">
				{data.ai
					? t(
							"ИИ читает закрытые письма и чаты и сверяет ответы сотрудника с чек-листом. Ниже {score} баллов или нарушение важного пункта — диалог попадает сюда на проверку.",
							{ score: data.flagBelow },
						)
					: t(
							"ИИ не подключён. Добавьте ключ Gemini или OpenAI в настройках сервера, и закрытые диалоги начнут проверяться сами.",
						)}
			</p>
			{data.agents.length > 0 && (
				<div className="quality-summary">
					<div className="quality-total">
						<strong>{average ?? "—"}</strong>
						<span className="ticket-muted">
							{t("средний балл · {n} диалогов", { n: total })}
						</span>
					</div>
					{!agent && manager && (
						<table className="quality-people">
							<thead>
								<tr>
									<th>{t("Сотрудник")}</th>
									<th>{t("Балл")}</th>
									<th>{t("Диалогов")}</th>
									<th>{t("На проверку")}</th>
									<th>{t("Чаще всего")}</th>
								</tr>
							</thead>
							<tbody>
								{data.agents.map((person) => {
									const top = Object.entries(person.fails).sort(
										(a, b) => b[1] - a[1],
									)[0];
									return (
										<tr key={person.id ?? "none"}>
											<td>{person.name}</td>
											<td>
												<Score value={person.average} limit={data.flagBelow} />
											</td>
											<td>{person.count}</td>
											<td>{person.flagged || "—"}</td>
											<td>
												<span className="ticket-muted">
													{top ? t(labels.get(top[0]) ?? top[0]) : "—"}
												</span>
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					)}
				</div>
			)}
			<div className="quality-filter" role="group" aria-label={t("Показать")}>
				<button type="button" aria-pressed={!all} onClick={() => setAll(false)}>
					{t("На проверку")}
				</button>
				<button type="button" aria-pressed={all} onClick={() => setAll(true)}>
					{t("Все")}
				</button>
			</div>
			{shown.length === 0 ? (
				<p className="ticket-muted">
					{all
						? t("За этот период проверенных диалогов нет.")
						: t("Нечего проверять: ИИ не нашёл спорных ответов.")}
				</p>
			) : (
				<ul className="quality-list">
					{shown.map((review) => (
						<ReviewCard
							key={review.key}
							review={review}
							labels={labels}
							data={data}
							manager={manager}
						/>
					))}
				</ul>
			)}
		</section>
	);
}

function Score({ value, limit }: { value: number | null; limit: number }) {
	if (value === null) return <span>—</span>;
	return (
		<span
			className="quality-score"
			data-level={value < limit ? "low" : value < 90 ? "mid" : "high"}
		>
			{value}
		</span>
	);
}

function ReviewCard({
	review,
	labels,
	data,
	manager,
}: {
	review: QualityReview;
	labels: Map<string, string>;
	data: QualityList;
	manager: boolean;
}) {
	const client = useQueryClient();
	const navigate = useNavigate();
	const verdict = useMutation({
		mutationFn: (value: "agree" | "disagree" | null) =>
			qualityService.verdict(review.key, value),
		onSuccess: () => void client.invalidateQueries({ queryKey: ["quality"] }),
		onError: (error) => showErrorToast(error.message),
	});
	const fails = Object.entries(review.criteria).filter(
		([, item]) => item.verdict === "fail",
	);
	const target = reviewTarget(review.key);
	return (
		<li className="quality-card" data-verdict={review.verdict ?? undefined}>
			<div className="quality-card-head">
				<Score value={review.score} limit={data.flagBelow} />
				<span
					className="quality-source"
					title={review.source === "chat" ? t("Чат") : t("Письмо")}
				>
					{review.source === "chat" ? (
						<MessagesSquare size={14} aria-hidden="true" />
					) : (
						<Mail size={14} aria-hidden="true" />
					)}
				</span>
				<button
					type="button"
					className="quality-title"
					disabled={!target}
					onClick={() =>
						target &&
						void navigate({
							to: target.to,
							state: (previous) => ({
								...previous,
								workspaceSearch: target.search,
							}),
						})
					}
				>
					<strong>{review.topic || review.title}</strong>
					<span className="ticket-muted">
						{[
							review.agent?.name,
							review.player,
							when.format(new Date(review.closedAt)),
						]
							.filter(Boolean)
							.join(" · ")}
					</span>
				</button>
			</div>
			{review.summary && (
				<p className="quality-summary-text">{review.summary}</p>
			)}
			{fails.length > 0 && (
				<ul className="quality-fails">
					{fails.map(([id, item]) => (
						<li key={id}>
							<CircleAlert size={14} aria-hidden="true" />
							<span>
								<strong>{t(labels.get(id) ?? id)}</strong>
								{item.note && (
									<span className="ticket-muted">{` — ${item.note}`}</span>
								)}
							</span>
						</li>
					))}
				</ul>
			)}
			{manager && (
				<div className="quality-actions">
					{review.verdict ? (
						<>
							<span className="ticket-muted">
								{review.verdict === "agree"
									? t("Вы согласились с ИИ")
									: t("Вы не согласились с ИИ: не считается сотруднику")}
							</span>
							<Button
								size="small"
								disabled={verdict.isPending}
								onClick={() => verdict.mutate(null)}
							>
								{t("Отменить")}
							</Button>
						</>
					) : (
						<>
							<Button
								size="small"
								disabled={verdict.isPending}
								onClick={() => verdict.mutate("agree")}
							>
								<ThumbsUp size={14} aria-hidden="true" />
								{t("Согласен")}
							</Button>
							<Button
								size="small"
								disabled={verdict.isPending}
								onClick={() => verdict.mutate("disagree")}
							>
								<ThumbsDown size={14} aria-hidden="true" />
								{t("Не согласен")}
							</Button>
						</>
					)}
				</div>
			)}
		</li>
	);
}
