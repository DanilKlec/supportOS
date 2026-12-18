import { Check, Plus, Settings2, Tag, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { showErrorToast } from "@/shared/errors/error-toasts";
import { useToast } from "@/shared/hooks/useToast";
import { t } from "@/shared/i18n";

export type CaseTag = { id: string; name: string; color?: number };

export const tagColors = [
	"#64748b",
	"#2563eb",
	"#16a34a",
	"#d97706",
	"#dc2626",
	"#9333ea",
	"#0891b2",
	"#db2777",
];

export function tagKey(value: string) {
	return value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function TagChip({ tag }: { tag: CaseTag }) {
	return (
		<span
			className="mail-case-tag"
			title={tag.name}
			style={
				{
					"--tag-color": tagColors[tag.color ?? 0] ?? tagColors[0],
				} as React.CSSProperties
			}
		>
			{tag.name}
		</span>
	);
}

export function CaseTagPicker({
	value,
	tags,
	onToggle,
	onCreate,
	onManage,
	maxLength = 40,
	canCreate = () => true,
}: {
	value: string[];
	tags: CaseTag[];
	onToggle: (tag: CaseTag, selected: boolean) => Promise<void>;
	onCreate?: (name: string) => Promise<void>;
	onManage?: () => void;
	maxLength?: number;
	canCreate?: (name: string) => boolean;
}) {
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [saving, setSaving] = useState(false);
	const busy = useRef(false);
	const menu = useRef<HTMLDivElement>(null);
	const input = useRef<HTMLInputElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const menuId = useId();
	const { showToast } = useToast();
	useEffect(() => {
		if (!open) return;
		input.current?.focus();
		const close = (event: PointerEvent) => {
			if (!menu.current?.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener("pointerdown", close);
		return () => document.removeEventListener("pointerdown", close);
	}, [open]);

	const inputName = query.normalize("NFC").trim().replace(/\s+/g, " ");
	const needle = tagKey(inputName);
	const shown = tags.filter((tag) => value.includes(tag.id));
	const matches = tags
		.filter((tag) => tagKey(tag.name).includes(needle))
		.slice(0, 60);
	const exact = tags.find((tag) => tagKey(tag.name) === needle);
	const create = Boolean(onCreate && needle && !exact && canCreate(inputName));
	const run = async (save: () => Promise<void>, success: string) => {
		if (busy.current) return;
		busy.current = true;
		setSaving(true);
		try {
			await save();
			setQuery("");
			showToast(success, { variant: "success" });
		} catch (error) {
			showErrorToast(
				error instanceof Error ? error.message : t("Не удалось сохранить тег."),
			);
		} finally {
			busy.current = false;
			setSaving(false);
		}
	};
	const toggle = (tag: CaseTag) => {
		const selected = value.includes(tag.id);
		void run(
			() => onToggle(tag, selected),
			selected ? t("Тег снят") : t("Тег добавлен"),
		);
	};

	return (
		<div className="mail-case-tags" ref={menu}>
			{shown.map((tag) => (
				<button
					type="button"
					key={tag.id}
					className="case-tag-remove"
					aria-label={t("Убрать тег {name}", { name: tag.name })}
					disabled={saving}
					onClick={() => toggle(tag)}
				>
					<TagChip tag={tag} />
					<X size={11} aria-hidden="true" />
				</button>
			))}
			<button
				type="button"
				ref={trigger}
				className="mail-button"
				aria-expanded={open}
				aria-controls={open ? menuId : undefined}
				onClick={() => {
					setQuery("");
					setOpen(!open);
				}}
				title={t("Теги обращения")}
			>
				<Tag size={13} aria-hidden="true" />
				<span>{shown.length ? t("Теги") : t("Добавить тег")}</span>
			</button>
			{open && (
				<div
					id={menuId}
					className="mail-case-tag-menu case-tag-picker"
					role="group"
					aria-label={t("Теги обращения")}
					aria-busy={saving}
				>
					<form
						onSubmit={(event) => {
							event.preventDefault();
							if (create && onCreate)
								void run(() => onCreate(inputName), t("Тег добавлен"));
							else if (exact && !value.includes(exact.id)) toggle(exact);
						}}
					>
						<input
							ref={input}
							className="ui-input"
							value={query}
							maxLength={maxLength}
							placeholder={t("Найти тег…")}
							aria-label={t("Найти тег")}
							onChange={(event) => setQuery(event.target.value)}
							onKeyDown={(event) => {
								if (event.key !== "Escape") return;
								event.stopPropagation();
								setOpen(false);
								trigger.current?.focus();
							}}
						/>
						{create && (
							<button type="submit" className="mail-button" disabled={saving}>
								<Plus size={13} aria-hidden="true" />
								{t("Создать и добавить «{name}»", { name: inputName })}
							</button>
						)}
					</form>
					{!matches.length && (
						<p className="ticket-muted">
							{needle ? t("Теги не найдены.") : t("Тегов пока нет.")}
						</p>
					)}
					{matches.map((tag) => (
						<button
							type="button"
							aria-pressed={value.includes(tag.id)}
							key={tag.id}
							disabled={saving}
							onClick={() => toggle(tag)}
						>
							<span className="mail-case-tag-check" aria-hidden="true">
								{value.includes(tag.id) && <Check size={12} />}
							</span>
							<TagChip tag={tag} />
						</button>
					))}
					{onManage && (
						<button
							type="button"
							className="mail-case-tag-manage"
							disabled={saving}
							onClick={() => {
								setOpen(false);
								onManage();
							}}
						>
							<Settings2 size={13} aria-hidden="true" /> {t("Настроить теги")}
						</button>
					)}
				</div>
			)}
		</div>
	);
}
