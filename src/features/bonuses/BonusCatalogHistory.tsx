import { useInfiniteQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import {
	Button,
	EmptyState,
	ErrorState,
	Input,
	LoadingState,
} from "@/components/ui";
import {
	type BonusHistoryEntry,
	getBonusHistory,
} from "@/services/bonus-catalog.service";
import { localeTag, t } from "@/shared/i18n";
import { BonusDialog } from "./BonusDialog";

function actionLabel(action: BonusHistoryEntry["action"]) {
	switch (action) {
		case "create":
			return t("Добавлен");
		case "update":
			return t("Изменён");
		case "archive":
			return t("В архив");
		case "restore":
			return t("Из архива");
		case "delete":
			return t("Удалён");
		case "import":
			return t("Перенесён из BonusHub");
	}
}

export function BonusCatalogHistory({
	bonus,
	title,
	onClose,
}: {
	bonus?: string;
	title?: string;
	onClose: () => void;
}) {
	const [draft, setDraft] = useState("");
	const [search, setSearch] = useState("");
	const history = useInfiniteQuery({
		queryKey: ["bonus-catalog", "history", bonus ?? "", search],
		queryFn: ({ pageParam, signal }) =>
			getBonusHistory({ bonus, search, offset: pageParam }, signal),
		initialPageParam: 0,
		getNextPageParam: (last, pages) => {
			const loaded = pages.reduce((sum, page) => sum + page.items.length, 0);
			return loaded < last.total ? loaded : undefined;
		},
	});
	const items = history.data?.pages.flatMap((page) => page.items) ?? [];
	const time = new Intl.DateTimeFormat(localeTag(), {
		dateStyle: "short",
		timeStyle: "short",
	});
	const submit = (event: FormEvent) => {
		event.preventDefault();
		setSearch(draft.trim());
	};
	return (
		<BonusDialog title={title ?? t("Журнал изменений")} onClose={onClose}>
			{!bonus && (
				<form onSubmit={submit} className="mb-4 flex gap-2">
					<Input
						type="search"
						aria-label={t("Поиск по журналу")}
						placeholder={t("Кто, бонус, проект…")}
						className="min-w-0 flex-1"
						maxLength={120}
						value={draft}
						onChange={(event) => setDraft(event.target.value)}
					/>
					<Button type="submit" variant="secondary">
						{t("Найти")}
					</Button>
				</form>
			)}
			{history.isPending ? (
				<LoadingState message={t("Загружаем журнал…")} />
			) : history.isError ? (
				<ErrorState
					title={t("Не удалось загрузить журнал")}
					description={history.error.message}
					onRetry={() => void history.refetch()}
				/>
			) : items.length ? (
				<ul className="grid gap-2">
					{items.map((entry) => (
						<li
							key={entry.id}
							className="grid gap-1 rounded-lg border border-border px-3 py-2 text-sm"
						>
							<span className="flex flex-wrap items-baseline gap-x-2">
								<span className="font-medium">{actionLabel(entry.action)}</span>
								<span className="text-muted">
									{entry.snapshot.project} · {entry.snapshot.name}
								</span>
							</span>
							<span className="text-xs text-muted">
								{entry.actor_name || t("Система")} ·{" "}
								{time.format(new Date(entry.at))}
							</span>
						</li>
					))}
				</ul>
			) : (
				<EmptyState title={t("Записей в журнале нет")} />
			)}
			{history.hasNextPage && (
				<div className="mt-3 flex justify-center">
					<Button
						variant="secondary"
						disabled={history.isFetchingNextPage}
						onClick={() => void history.fetchNextPage()}
					>
						{t("Показать ещё")}
					</Button>
				</div>
			)}
		</BonusDialog>
	);
}
