import { ChevronLeft, ChevronRight } from "lucide-react";
import { useId } from "react";
import { formatNumber, t } from "#/shared/i18n";
import { classNames } from "./classNames";
import "./pagination.css";

export type PaginationProps = {
	/** Current page, starting from 1. */
	page: number;
	onPageChange: (page: number) => void;
	/** Accessible name of the navigation, e.g. "Страницы справочника". */
	label: string;
	/** Rows per page. Needed to show "1–30 из 68" and the page count. */
	pageSize?: number;
	/** Total rows when the server reports it. */
	total?: number | null;
	/** For lists without a total: whether a next page exists. */
	hasMore?: boolean;
	/** Rows on the current page, for the range of lists without a total. */
	itemCount?: number;
	pageSizeOptions?: readonly number[];
	onPageSizeChange?: (size: number) => void;
	/** Disables the controls while a page is loading. */
	busy?: boolean;
	className?: string;
};

type Slot = number | "gap-start" | "gap-end" | "more";

/** Pages to show as numbers: the edges, the current page and its neighbours. */
export function pageSlots(page: number, pages: number, open = false): Slot[] {
	const slots: Slot[] = [];
	if (pages <= 7) {
		for (let i = 1; i <= pages; i++) slots.push(i);
	} else {
		const from = Math.max(2, Math.min(page - 1, pages - 4));
		const to = Math.min(pages - 1, Math.max(page + 1, 5));
		slots.push(1);
		if (from > 2) slots.push("gap-start");
		for (let i = from; i <= to; i++) slots.push(i);
		if (to < pages - 1) slots.push("gap-end");
		slots.push(pages);
	}
	if (open) slots.push("more");
	return slots;
}

const number = (value: number) => formatNumber(value);

/**
 * Pagination for every paged table and list in SupportOS: the shown range,
 * total rows, page numbers with the last page, and an optional page size.
 * Lists that only know whether a next page exists show the pages seen so far.
 */
export function Pagination({
	page,
	onPageChange,
	label,
	pageSize,
	total,
	hasMore = false,
	itemCount,
	pageSizeOptions,
	onPageSizeChange,
	busy = false,
	className,
}: PaginationProps) {
	const sizeId = useId();
	const known = total != null && pageSize != null;
	const pages = known
		? Math.max(1, Math.ceil(total / pageSize))
		: Math.max(page, 1) + (hasMore ? 1 : 0);
	const current = Math.min(Math.max(page, 1), pages);
	const canNext = known ? current < pages : hasMore;
	const first = pageSize != null ? (current - 1) * pageSize + 1 : null;
	const last =
		first == null
			? null
			: known
				? Math.min(current * pageSize, total)
				: itemCount != null
					? first + itemCount - 1
					: null;

	let range: string | null = null;
	if (known && total === 0) range = t("Нет записей");
	else if (first != null && last != null && last >= first)
		range = known
			? t("{from}–{to} из {total}", {
					from: number(first),
					to: number(last),
					total: number(total),
				})
			: t("Записи {from}–{to}", { from: number(first), to: number(last) });
	else if (total != null)
		range = t("Всего записей: {total}", { total: number(total) });

	const status = known
		? t("Страница {page} из {pages}", { page: current, pages })
		: t("Страница {page}", { page: current });
	const showNav = pages > 1 || current > 1;
	const go = (target: number) => {
		if (target !== current && target >= 1 && target <= pages)
			onPageChange(target);
	};

	return (
		<div className={classNames("ui-pagination", className)} aria-busy={busy}>
			<div className="ui-pagination__summary">
				{range && <span className="ui-pagination__range">{range}</span>}
				{showNav && (
					<span className="ui-pagination__status" aria-live="polite">
						{status}
					</span>
				)}
				{pageSizeOptions && onPageSizeChange && pageSize != null && (
					<span className="ui-pagination__size">
						<label htmlFor={sizeId}>{t("Показывать по")}</label>
						<select
							id={sizeId}
							value={pageSize}
							disabled={busy}
							onChange={(event) => onPageSizeChange(Number(event.target.value))}
						>
							{pageSizeOptions.map((size) => (
								<option key={size} value={size}>
									{size}
								</option>
							))}
						</select>
					</span>
				)}
			</div>
			{showNav && (
				<nav aria-label={label} className="ui-pagination__nav">
					<button
						type="button"
						className="ui-pagination__step"
						aria-label={t("Предыдущая страница")}
						disabled={busy || current <= 1}
						onClick={() => go(current - 1)}
					>
						<ChevronLeft aria-hidden="true" />
					</button>
					<ol className="ui-pagination__pages">
						{pageSlots(current, pages, !known && hasMore).map((slot) =>
							typeof slot === "number" ? (
								<li key={slot}>
									<button
										type="button"
										className="ui-pagination__page"
										aria-current={slot === current ? "page" : undefined}
										aria-label={t("Страница {page}", { page: slot })}
										disabled={busy && slot !== current}
										onClick={() => go(slot)}
									>
										{slot}
									</button>
								</li>
							) : (
								<li
									key={slot}
									className="ui-pagination__gap"
									aria-hidden="true"
									title={slot === "more" ? t("Есть ещё страницы") : undefined}
								>
									…
								</li>
							),
						)}
					</ol>
					<span className="ui-pagination__compact" aria-hidden="true">
						{known ? `${current} / ${pages}` : current}
					</span>
					<button
						type="button"
						className="ui-pagination__step"
						aria-label={t("Следующая страница")}
						disabled={busy || !canNext}
						onClick={() => go(current + 1)}
					>
						<ChevronRight aria-hidden="true" />
					</button>
				</nav>
			)}
		</div>
	);
}
