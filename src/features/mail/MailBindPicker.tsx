import { useMemo, useState } from "react";
import type { Bind } from "@/entities/bind";
import { t } from "@/shared/i18n";
import {
	getBindTitle,
	preferUsedBinds,
	searchBinds,
} from "@/shared/lib/bind-search";
import { getBindTranslation } from "@/shared/modals/knowledge-modal-helpers";
import { useKnowledgeStore } from "@/store/knowledge.store";

/**
 * The same binds an agent uses in chats, picked from the letter: type to
 * search, arrows to move, Enter to insert. An empty search shows recent and
 * favourite binds first.
 */
export function MailBindPicker({
	onInsert,
	onClose,
}: {
	onInsert: (content: string) => void;
	onClose: () => void;
}) {
	const binds = useKnowledgeStore((s) => s.binds);
	const remoteBinds = useKnowledgeStore((s) => s.remoteBinds);
	const recent = useKnowledgeStore((s) => s.recent);
	const favorites = useKnowledgeStore((s) => s.favorites);
	const addRecent = useKnowledgeStore((s) => s.addRecent);
	const [query, setQuery] = useState("");
	const [language, setLanguage] = useState("ru");
	const [index, setIndex] = useState(0);
	const all = useMemo(
		() =>
			Array.from(
				new Map(
					[...binds, ...remoteBinds].map((bind) => [bind.id, bind]),
				).values(),
			).filter(
				(bind) => !bind.archived && getBindTranslation(bind, language)?.content,
			),
		[binds, remoteBinds, language],
	);
	const languages = useMemo(
		() =>
			[
				...new Set(
					all.flatMap((bind) => bind.translations.map((item) => item.language)),
				),
			].sort(),
		[all],
	);
	const search = query.trim();
	const matched = searchBinds(all, search, { language });
	const shown = (
		search ? matched : preferUsedBinds(matched, recent, favorites)
	).slice(0, 8);
	const selected = Math.min(index, Math.max(0, shown.length - 1));
	const insert = (bind: Bind | undefined) => {
		const content = bind && getBindTranslation(bind, language)?.content;
		if (!bind || !content) return;
		addRecent(bind.id);
		onInsert(content);
	};
	return (
		<div className="mail-bind-picker" role="dialog" aria-label={t("Бинды")}>
			<div className="mail-bind-search">
				<input
					// biome-ignore lint/a11y/noAutofocus: the picker opens on the agent's own shortcut or click
					autoFocus
					value={query}
					placeholder={t("Найти бинд")}
					aria-label={t("Найти бинд")}
					aria-controls="mail-bind-list"
					onChange={(event) => {
						setQuery(event.target.value);
						setIndex(0);
					}}
					onKeyDown={(event) => {
						if (event.key === "Escape") {
							event.preventDefault();
							event.stopPropagation();
							onClose();
						} else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
							event.preventDefault();
							const step = event.key === "ArrowDown" ? 1 : -1;
							setIndex(
								(selected + step + shown.length) % Math.max(1, shown.length),
							);
						} else if (
							event.key === "Enter" &&
							!event.nativeEvent.isComposing
						) {
							event.preventDefault();
							event.stopPropagation();
							insert(shown[selected]);
						}
					}}
				/>
				{languages.length > 1 && (
					<select
						className="mail-owner-select"
						aria-label={t("Язык бинда")}
						value={language}
						onChange={(event) => setLanguage(event.target.value)}
					>
						{languages.map((code) => (
							<option key={code} value={code}>
								{code.toUpperCase()}
							</option>
						))}
					</select>
				)}
			</div>
			{shown.length ? (
				<ul id="mail-bind-list" className="mail-bind-list">
					{shown.map((bind, position) => (
						<li key={bind.id}>
							<button
								type="button"
								aria-pressed={position === selected}
								onMouseEnter={() => setIndex(position)}
								onClick={() => insert(bind)}
							>
								<strong>{getBindTitle(bind, language)}</strong>
								<span>{getBindTranslation(bind, language)?.content}</span>
							</button>
						</li>
					))}
				</ul>
			) : (
				<p className="mail-bind-empty">
					{all.length ? t("Ничего не найдено") : t("Биндов пока нет")}
				</p>
			)}
		</div>
	);
}
