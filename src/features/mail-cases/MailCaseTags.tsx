import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { type MailTag, mailCasesService } from "@/services/mail-cases.service";
import { ErrorToast } from "@/shared/errors/error-toasts";
import { t } from "@/shared/i18n";
import { BaseModal } from "@/shared/modals/BaseModal";
import { CaseTagPicker, tagColors } from "./CaseTagPicker";

export { TagChip } from "./CaseTagPicker";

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
	const [confirmed, setConfirmed] = useState<{ from: string; ids: string[] }>();
	const fingerprint = value.join(",");
	useEffect(() => {
		setConfirmed((pending) =>
			pending?.from === fingerprint ? pending : undefined,
		);
	}, [fingerprint]);
	const current = confirmed?.from === fingerprint ? confirmed.ids : value;
	const write = async (next: string[]) => {
		try {
			const result = await mailCasesService.setTags(
				box,
				threadId,
				next,
				current,
			);
			setConfirmed({ from: fingerprint, ids: result.tags });
		} finally {
			void client.invalidateQueries({ queryKey: ["mail-cases"] });
		}
	};
	return (
		<CaseTagPicker
			tags={tags}
			value={current}
			onToggle={(tag, selected) =>
				write(
					selected
						? current.filter((id) => id !== tag.id)
						: [...current, tag.id],
				)
			}
			onCreate={
				canManage && current.length < 20
					? async (name) => {
							const tag = await mailCasesService.saveTag({ name, color: 1 });
							try {
								await write([...current, tag.id]);
							} finally {
								void client.invalidateQueries({
									queryKey: ["mail-cases", "tags"],
								});
							}
						}
					: undefined
			}
			onManage={canManage ? onManage : undefined}
		/>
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
		meta: { actionFeedback: { success: t("Тег сохранён") } },
		mutationFn: (tag: { id?: string; name: string; color: number }) =>
			mailCasesService.saveTag(tag),
		onSuccess: (_tag, input) => {
			if (!input.id) setName("");
			void refresh();
		},
	});
	const remove = useMutation({
		meta: { actionFeedback: { success: t("Тег удалён") } },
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
