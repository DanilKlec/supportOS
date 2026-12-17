import { useQuery } from "@tanstack/react-query";
import { Search, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { type HistoryChange, zammadService } from "@/services/zammad.service";
import { useAuthStore } from "@/store/auth.store";
import { localeTag, t, tv } from "@/shared/i18n";
import { stateLabel } from "./zammad-source";
import { useLiveInterval } from "@/features/live/work-live";

/** Tags SupportOS adds to remember which team handed a ticket over. */
export const isHandoffTag = (tag: string) => tag.startsWith("из-");

/** Tags SupportOS keeps for itself (hand-overs, the ticket's type and source): never shown. */
export const isServiceTag = (tag: string) =>
	isHandoffTag(tag) || tag.startsWith("supportos-");

/** The ticket's macros with a search box: there can be dozens of them. */
const macroLimit = 3;
function recentMacros(key: string | undefined): string[] {
	if (!key) return [];
	try {
		const list = JSON.parse(localStorage.getItem(key) ?? "[]");
		return Array.isArray(list)
			? list.filter((id): id is string => typeof id === "string").slice(0, 12)
			: [];
	} catch {
		return [];
	}
}

export function MacroPicker({
	ticketId,
	group,
	onApply,
	compact = false,
}: {
	ticketId: string;
	group: string;
	onApply: (macro: string) => Promise<void>;
	compact?: boolean;
}) {
	const actor = useAuthStore((state) => state.session?.user.id);
	const key = actor ? `supportos:zammad:recent-macro-ids:${actor}` : undefined;
	const [recent, setRecent] = useState(() => recentMacros(key));
	const [query, setQuery] = useState("");
	const [expanded, setExpanded] = useState(false);
	const [running, setRunning] = useState<string | null>(null);
	const macros = useQuery({
		queryKey: ["zammad", "macros", ticketId, group],
		queryFn: ({ signal }) =>
			zammadService.macros(ticketId, signal).then((result) => result.macros),
		staleTime: 60_000,
	});
	const list = macros.data ?? [];
	const needle = query.trim().toLocaleLowerCase();
	const matches = needle
		? list.filter(({ name }) => name.toLocaleLowerCase().includes(needle))
		: list;
	const priority = new Map(recent.map((id, index) => [id, index]));
	const ranked =
		compact && !needle
			? [...matches].sort(
					(a, b) =>
						(priority.get(a.id) ?? Infinity) - (priority.get(b.id) ?? Infinity),
				)
			: matches;
	const capped = compact && list.length > macroLimit && !needle;
	const shown = capped && !expanded ? ranked.slice(0, macroLimit) : ranked;
	const apply = (id: string) => {
		if (running !== null) return;
		setRunning(id);
		void onApply(id)
			.then(() => {
				setQuery("");
				const next = [id, ...recent.filter((item) => item !== id)].slice(0, 12);
				setRecent(next);
				try {
					if (key) localStorage.setItem(key, JSON.stringify(next));
				} catch {
					/* preference is optional */
				}
			})
			.catch(() => {})
			.finally(() => setRunning(null));
	};
	if (macros.isPending || (macros.isSuccess && !list.length)) return null;
	return (
		<section className="zammad-side-card" aria-label={t("Макросы")}>
			<h4>{t("Макросы")}</h4>
			{macros.isError ? (
				<p className="ticket-muted">{t("Макросы сейчас не загрузились.")}</p>
			) : (
				<div className="zammad-macros">
					{list.length > (compact ? macroLimit : 5) && (
						<label className="zammad-macro-search">
							<Search size={13} aria-hidden="true" />
							<input
								type="search"
								aria-label={t("Найти макрос")}
								placeholder={t("Найти макрос")}
								value={query}
								onChange={(event) => setQuery(event.target.value)}
								onKeyDown={(event) => {
									if (
										event.key === "Enter" &&
										needle &&
										shown.length === 1 &&
										!running
									) {
										event.preventDefault();
										apply(shown[0].id);
									}
								}}
							/>
						</label>
					)}
					<ul>
						{shown.map((macro) => (
							<li key={macro.id}>
								<button
									type="button"
									disabled={running !== null}
									onClick={() => apply(macro.id)}
								>
									<Zap size={12} aria-hidden="true" />
									{running === macro.id ? t("Применяем…") : macro.name}
								</button>
							</li>
						))}
						{!shown.length && (
							<li className="ticket-muted">{t("Не найдено")}</li>
						)}
					</ul>
					{capped && (
						<button
							className="zammad-show-macros"
							type="button"
							aria-expanded={expanded}
							onClick={() => setExpanded(!expanded)}
						>
							{expanded
								? t("Свернуть список")
								: t("Все макросы ({count})", { count: list.length })}
						</button>
					)}
				</div>
			)}
		</section>
	);
}

const fieldNames: Record<string, string> = {
	group: "Команда",
	owner: "Ответственный",
	state: "Статус",
	priority: "Приоритет",
	title: "Тема",
	request_type: "Тип запроса",
	customer: "Клиент",
};

export function describe(
	change: HistoryChange,
	groupLabel: (group: string) => string,
): string {
	if (change.field === "created") return t("Создал тикет");
	if (change.field === "tag")
		return change.to
			? t("Тег «{tag}» добавлен", { tag: change.to })
			: t("Тег «{tag}» снят", { tag: change.from ?? "" });
	const value = (raw?: string) => {
		if (!raw) return t("не задано");
		if (change.field === "group") return groupLabel(raw);
		if (change.field === "state") return tv(stateLabel(raw));
		if (change.field === "priority") return tv(raw);
		return raw;
	};
	const name = t(fieldNames[change.field] ?? change.field);
	return change.from
		? `${name}: ${value(change.from)} → ${value(change.to)}`
		: `${name}: ${value(change.to)}`;
}

export const viaNames = {
	macro: "макрос",
	trigger: "правило",
	filter: "фильтр почты",
	scheduler: "планировщик",
} as const;

/** Who changed what and when, without Zammad's bookkeeping. */
export function TicketHistory({
	ticketId,
	groupLabel,
}: {
	ticketId: string;
	groupLabel: (group: string) => string;
}) {
	const historyEvery = useLiveInterval(30_000);
	const history = useQuery({
		queryKey: ["zammad", "history", ticketId],
		queryFn: ({ signal }) =>
			zammadService.history(ticketId, signal).then((result) => result.history),
		refetchInterval: historyEvery,
	});
	const format = useMemo(
		() =>
			new Intl.DateTimeFormat(localeTag(), {
				day: "numeric",
				month: "short",
				hour: "2-digit",
				minute: "2-digit",
			}),
		[],
	);
	if (history.isPending)
		return <p className="ticket-muted">{t("Загружаем историю…")}</p>;
	if (history.isError)
		return (
			<p className="ticket-muted">{t("История сейчас не загрузилась.")}</p>
		);
	if (!history.data.length)
		return <p className="ticket-muted">{t("Изменений пока нет")}</p>;
	return (
		<ol className="zammad-history">
			{history.data.map((entry) => (
				<li key={`${entry.at}-${entry.changes.map((c) => c.field).join()}`}>
					<span className="zammad-history-head">
						<strong>{entry.actor ?? t("Система")}</strong>
						{entry.via && (
							<span>
								{t(viaNames[entry.via.kind])} «{entry.via.name}»
							</span>
						)}
						<time className="ticket-muted" dateTime={entry.at}>
							{format.format(new Date(entry.at))}
						</time>
					</span>
					<ul>
						{entry.changes.map((change, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: changes of one entry never reorder
							<li key={index}>{describe(change, groupLabel)}</li>
						))}
					</ul>
				</li>
			))}
		</ol>
	);
}

/**
 * Macros of the chosen team for a new ticket: picking one names the request and runs the
 * macro right after the ticket is created, so nobody types the same request again.
 */
export function QuickRequests({
	group,
	selected,
	onSelect,
}: {
	group: string;
	selected: string | null;
	onSelect: (
		macro: { id: string; name: string; group?: string } | null,
	) => void;
}) {
	const macros = useQuery({
		queryKey: ["zammad", "group-macros", group],
		queryFn: ({ signal }) =>
			zammadService.groupMacros(group, signal).then((result) => result.macros),
		staleTime: 60_000,
		enabled: Boolean(group),
	});
	if (!group) return null;
	if (macros.isPending)
		return <p className="ticket-muted">{t("Загружаем макросы…")}</p>;
	if (macros.isError)
		return (
			<p className="ticket-muted">{t("Макросы сейчас не загрузились.")}</p>
		);
	const list = macros.data ?? [];
	if (!list.length)
		return <p className="ticket-muted">{t("Для этой команды макросов нет")}</p>;
	return (
		<div className="zammad-macros zammad-quick">
			<ul>
				{list.map((macro) => (
					<li key={macro.id}>
						<button
							type="button"
							aria-pressed={selected === macro.id}
							onClick={() => onSelect(selected === macro.id ? null : macro)}
						>
							<Zap size={12} aria-hidden="true" />
							{macro.name}
						</button>
					</li>
				))}
			</ul>
		</div>
	);
}
