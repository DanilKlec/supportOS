import {
	useInfiniteQuery,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import { Undo2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
	Button,
	confirmAction,
	EmptyState,
	ErrorState,
	Input,
	LoadingState,
} from "@/components/ui";
import {
	type BonusHistoryEntry,
	getBonusHistory,
	rollbackBonusEntry,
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

/** What «Откатить» will do with this entry, for the confirmation. */
function rollbackEffect(action: BonusHistoryEntry["action"]) {
	switch (action) {
		case "create":
		case "import":
			return t("Бонус будет удалён.");
		case "delete":
			return t("Бонус вернётся в справочник таким, каким был перед удалением.");
		default:
			return t("Бонус вернётся к состоянию до этого изменения.");
	}
}

/** The change log: searchable for the whole catalogue, plain for one bonus. Editors can roll entries back. */
export function BonusHistoryList({
	bonus,
	canWrite = false,
}: {
	bonus?: string;
	canWrite?: boolean;
}) {
	const client = useQueryClient();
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
	const rollback = useMutation({
		mutationFn: (entry: number) => rollbackBonusEntry(entry),
		meta: { actionFeedback: { success: t("Изменение откачено") } },
		onSuccess: () =>
			void client.invalidateQueries({ queryKey: ["bonus-catalog"] }),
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
		<>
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
							className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border px-3 py-2 text-sm"
						>
							<span className="grid min-w-0 flex-1 gap-1">
								<span className="flex flex-wrap items-baseline gap-x-2">
									<span className="font-medium">
										{actionLabel(entry.action)}
									</span>
									<span className="text-muted">
										{entry.snapshot.project} · {entry.snapshot.name}
									</span>
									{entry.rollback_of ? (
										<span className="text-xs text-muted">{t("откат")}</span>
									) : null}
								</span>
								<span className="text-xs text-muted">
									{entry.actor_name || t("Система")} ·{" "}
									{time.format(new Date(entry.at))}
								</span>
							</span>
							{entry.rolled_back ? (
								<span className="text-xs text-muted">{t("Откачено")}</span>
							) : canWrite ? (
								<Button
									size="small"
									variant="ghost"
									disabled={rollback.isPending}
									onClick={async () => {
										if (
											await confirmAction({
												title: t("Откатить «{action}»: {name}?", {
													action: actionLabel(entry.action),
													name: entry.snapshot.name,
												}),
												description: rollbackEffect(entry.action),
												confirmLabel: t("Откатить"),
											})
										)
											rollback.mutate(entry.id);
									}}
								>
									<Undo2 size={14} aria-hidden="true" />
									{t("Откатить")}
								</Button>
							) : null}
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
		</>
	);
}

export function BonusCatalogHistory({
	bonus,
	title,
	canWrite = false,
	onClose,
}: {
	bonus?: string;
	title?: string;
	canWrite?: boolean;
	onClose: () => void;
}) {
	return (
		<BonusDialog title={title ?? t("Журнал изменений")} onClose={onClose}>
			<BonusHistoryList bonus={bonus} canWrite={canWrite} />
		</BonusDialog>
	);
}
