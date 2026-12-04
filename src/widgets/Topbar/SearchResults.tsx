import type { Bind } from "@/entities/bind";
import type { KnowledgeCategory, KnowledgeFolder } from "@/entities/knowledge";
import { t } from "@/shared/i18n";
import { getBindTitle } from "@/shared/lib/bind-search";
import type { CatalogResult } from "./search-catalog";

function escapeRegExp(value: string) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function Highlight({ text, query }: { text: string; query: string }) {
	const tokens = query
		.trim()
		.split(/\s+/)
		.filter(Boolean)
		.sort((first, second) => second.length - first.length);

	if (tokens.length === 0) return <>{text}</>;

	const matcher = new RegExp(`(${tokens.map(escapeRegExp).join("|")})`, "gi");
	const parts = text.split(matcher);
	let offset = 0;
	const segments = parts.map((part) => {
		const start = offset;

		offset += part.length;

		return {
			part,
			start,
			matched: tokens.some(
				(token) => token.toLowerCase() === part.toLowerCase(),
			),
		};
	});

	return (
		<>
			{segments.map((segment) =>
				segment.matched ? (
					<mark
						key={`${segment.start}-${segment.part}`}
						className="rounded bg-accent/20 px-0.5 text-foreground"
					>
						{segment.part}
					</mark>
				) : (
					<span key={`${segment.start}-${segment.part}`}>{segment.part}</span>
				),
			)}
		</>
	);
}

function getFolderPath(
	folderId: string | undefined,
	folders: KnowledgeFolder[],
) {
	if (!folderId) return "";

	const names: string[] = [];
	let current = folders.find((folder) => folder.id === folderId);
	let guard = 0;

	while (current && guard < 20) {
		names.unshift(current.name);
		current = current.parentId
			? folders.find((folder) => folder.id === current?.parentId)
			: undefined;
		guard += 1;
	}

	return names.join(" / ");
}

function getResultLanguage(bind: Bind, language: string) {
	return (
		bind.translations.find(
			(translation) => translation.language === language,
		) ??
		bind.translations.find((translation) => translation.language === "ru") ??
		bind.translations.find((translation) => translation.language === "en") ??
		bind.translations[0]
	)?.language;
}

export function SearchResults({
	results,
	query,
	language,
	categories,
	folders,
	activeIndex,
	hasNavigationResults,
	onActiveIndexChange,
	onOpen,
}: {
	results: CatalogResult[];
	query: string;
	language: string;
	categories: KnowledgeCategory[];
	folders: KnowledgeFolder[];
	activeIndex: number;
	hasNavigationResults: boolean;
	onActiveIndexChange: (index: number) => void;
	onOpen: (bind: CatalogResult) => void;
}) {
	if (!query.trim()) {
		return (
			<div className="px-4 py-8 text-center text-sm text-muted">
				{t("Введите команду, название, проект, почту или текст ответа.")}
			</div>
		);
	}

	if (results.length === 0) {
		if (hasNavigationResults) return null;
		return (
			<div className="px-4 py-8 text-center text-sm text-muted">
				{t("Ничего не найдено по запросу «")}
				{query.trim()}».
			</div>
		);
	}

	return (
		// biome-ignore lint/a11y/useSemanticElements: A listbox option group is not a form fieldset.
		<div role="group" aria-label={t("Материалы")} className="py-1">
			{results.map((bind, index) => {
				const category = categories.find((item) => item.id === bind.categoryId);
				const folderPath = getFolderPath(bind.folderId, folders);
				const title = getBindTitle(bind, language);
				const resultLanguage = getResultLanguage(bind, language);
				const location = bind.resultKind
					? `${bind.resultKind === "email" ? t("Почты") : t("Бонусы")} · ${bind.projectName}`
					: `${category?.name ?? t("Бинды")}${
							folderPath ? ` / ${folderPath}` : ""
						}`;
				const active = index === activeIndex;

				return (
					<button
						key={bind.id}
						type="button"
						role="option"
						aria-label={`${title}, ${location}${resultLanguage ? `, ${resultLanguage}` : ""}`}
						aria-selected={active}
						onMouseEnter={() => onActiveIndexChange(index)}
						onClick={() => onOpen(bind)}
						onMouseDown={(event) => {
							event.preventDefault();
						}}
						className={`flex min-h-16 w-full min-w-0 flex-col gap-1 px-4 py-3 text-left transition ${
							active
								? "bg-accent/10 text-foreground"
								: "text-foreground hover:bg-surface-elevated"
						}`}
					>
						<span className="truncate text-sm font-semibold">
							<Highlight text={title} query={query} />
						</span>
						<span className="flex min-w-0 items-center gap-2 text-xs text-muted">
							<span className="truncate">
								<Highlight text={location} query={query} />
							</span>
							{resultLanguage && (
								<span className="shrink-0 rounded-full bg-background px-2 py-0.5 uppercase">
									{resultLanguage}
								</span>
							)}
						</span>
					</button>
				);
			})}
		</div>
	);
}
