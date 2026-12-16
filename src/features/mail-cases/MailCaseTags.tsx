import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, Settings2, Tag, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { type MailTag, mailCasesService } from "@/services/mail-cases.service";
import { ErrorToast } from "@/shared/errors/error-toasts";
import { t } from "@/shared/i18n";
import { BaseModal } from "@/shared/modals/BaseModal";
import { TranslatedText } from "@/shared/translation/content-translation";

/** Eight tag colours that read on both the light and the dark theme. */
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

export function TagChip({ tag }: { tag: MailTag }) {
	const color = tagColors[tag.color] ?? tagColors[0];
	return (
		<span
			className="mail-case-tag"
			style={{ "--tag-color": color } as React.CSSProperties}
		>
			<TranslatedText text={tag.name} />
		</span>
	);
}

/** The tags of one case: shown as chips, changed from a small menu. */
export function MailCaseTags({
	box,
	threadId,
	value,
	tags,
	canManage,
	onManage,
}: {
	box: string;
	threadId: string;
	value: string[];
	tags: MailTag[];
	canManage: boolean;
	onManage: () => void;
}) {
	const client = useQueryClient();
	const [open, setOpen] = useState(false);
	const [current, setCurrent] = useState(value);
	const menu = useRef<HTMLDivElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: follow the list by value
	useEffect(() => setCurrent(value), [value.join(",")]);
	useEffect(() => {
		if (!open) return;
		const close = (event: MouseEvent) => {
			if (!menu.current?.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener("mousedown", close);
		return () => document.removeEventListener("mousedown", close);
	}, [open]);
	const save = useMutation({
		mutationFn: (next: string[]) =>
			mailCasesService.setTags(box, threadId, next),
		onMutate: (next) => setCurrent(next),
		onSuccess: ({ tags: saved }) => {
			setCurrent(saved);
			void client.invalidateQueries({ queryKey: ["mail-cases"] });
		},
		onError: () => setCurrent(value),
	});
	const known = new Map(tags.map((tag) => [tag.id, tag]));
	const shown = current
		.map((id) => known.get(id))
		.filter((tag): tag is MailTag => Boolean(tag));
	return (
		<div className="mail-case-tags" ref={menu}>
			{shown.map((tag) => (
				<TagChip key={tag.id} tag={tag} />
			))}
			<button
				type="button"
				className="mail-button"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
				title={t("Теги обращения")}
			>
				<Tag size={13} aria-hidden="true" />
				<span className="mail-tool-text">
					{shown.length ? t("Теги") : t("Добавить тег")}
				</span>
			</button>
			{open && (
				<div className="mail-case-tag-menu" role="menu">
					{tags.length === 0 && (
						<p className="ticket-muted">{t("Тегов пока нет.")}</p>
					)}
					{tags.map((tag) => {
						const on = current.includes(tag.id);
						return (
							<button
								type="button"
								role="menuitemcheckbox"
								aria-checked={on}
								key={tag.id}
								disabled={save.isPending}
								onClick={() =>
									save.mutate(
										on
											? current.filter((id) => id !== tag.id)
											: [...current, tag.id],
									)
								}
							>
								<span className="mail-case-tag-check">
									{on && <Check size={12} aria-hidden="true" />}
								</span>
								<TagChip tag={tag} />
							</button>
						);
					})}
					{canManage && (
						<button
							type="button"
							className="mail-case-tag-manage"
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
			<ErrorToast message={save.error ? save.error.message : undefined} />
		</div>
	);
}

/** Shared tags of the team: add, rename, recolour, delete. */
export function MailTagManager({
	tags,
	onClose,
}: {
	tags: MailTag[];
	onClose: () => void;
}) {
	const client = useQueryClient();
	const [name, setName] = useState("");
	const [color, setColor] = useState(1);
	const refresh = () => client.invalidateQueries({ queryKey: ["mail-cases"] });
	const save = useMutation({
		mutationFn: (tag: { id?: string; name: string; color: number }) =>
			mailCasesService.saveTag(tag),
		onSuccess: (_tag, input) => {
			if (!input.id) setName("");
			void refresh();
		},
	});
	const remove = useMutation({
		mutationFn: (id: string) => mailCasesService.deleteTag(id),
		onSuccess: () => void refresh(),
	});
	const error = save.error ?? remove.error;
	return (
		<BaseModal title={t("Теги обращений")} onClose={onClose} size="md">
			<div className="mail-tag-manager">
				<p className="ticket-muted">
					{t(
						"Теги общие для всей команды. Их видно в списке обращений и в аналитике.",
					)}
				</p>
				<ul>
					{tags.map((tag) => (
						<li key={tag.id}>
							<ColorPicker
								value={tag.color}
								onChange={(next) =>
									save.mutate({ id: tag.id, name: tag.name, color: next })
								}
							/>
							<input
								className="ui-input"
								defaultValue={tag.name}
								aria-label={t("Название тега")}
								maxLength={40}
								onBlur={(event) => {
									const next = event.target.value.trim();
									if (next && next !== tag.name)
										save.mutate({ id: tag.id, name: next, color: tag.color });
								}}
							/>
							<button
								type="button"
								className="mail-button"
								aria-label={t("Удалить тег {name}", { name: tag.name })}
								disabled={remove.isPending}
								onClick={() => remove.mutate(tag.id)}
							>
								<Trash2 size={13} aria-hidden="true" />
							</button>
						</li>
					))}
				</ul>
				<form
					className="mail-tag-new"
					onSubmit={(event) => {
						event.preventDefault();
						if (name.trim()) save.mutate({ name: name.trim(), color });
					}}
				>
					<ColorPicker value={color} onChange={setColor} />
					<input
						className="ui-input"
						value={name}
						maxLength={40}
						placeholder={t("Например: Вывод, KYC, Бонус")}
						aria-label={t("Новый тег")}
						onChange={(event) => setName(event.target.value)}
					/>
					<Button
						size="small"
						variant="primary"
						type="submit"
						disabled={!name.trim() || save.isPending}
					>
						<Plus size={14} aria-hidden="true" /> {t("Добавить тег")}
					</Button>
				</form>
				<ErrorToast message={error ? error.message : undefined} />
			</div>
		</BaseModal>
	);
}

function ColorPicker({
	value,
	onChange,
}: {
	value: number;
	onChange: (color: number) => void;
}) {
	return (
		<select
			className="mail-tag-color"
			aria-label={t("Цвет тега")}
			value={value}
			style={{ background: tagColors[value] }}
			onChange={(event) => onChange(Number(event.target.value))}
		>
			{tagColors.map((color, index) => (
				<option key={color} value={index} style={{ background: color }}>
					{"●"}
				</option>
			))}
		</select>
	);
}
