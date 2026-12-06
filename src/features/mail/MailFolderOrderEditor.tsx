import {
	ArrowDown,
	ArrowUp,
	Check,
	GripVertical,
	RotateCcw,
	X,
} from "lucide-react";
import { useState } from "react";
import { t } from "@/shared/i18n";
import {
	type folders,
	moveItem,
	visibleFolderCount,
} from "./mail-workspace-model";
import { useFolderDrag } from "./useFolderDrag";

type Folder = (typeof folders)[number];

/**
 * Team-wide order of the Gmail folders. Shown only to people who may manage
 * mail folders; the saved order applies to everyone.
 */
export function MailFolderOrderEditor({
	current,
	defaults,
	onSave,
	onClose,
}: {
	current: Folder[];
	defaults: readonly Folder[];
	onSave: (order: string[]) => Promise<unknown>;
	onClose: () => void;
}) {
	const [items, setItems] = useState(current);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	const [moved, setMoved] = useState<string>();
	const unchanged = items.every(({ id }, index) => current[index]?.id === id);
	const move = (index: number, step: -1 | 1) => {
		setMoved(items[index].id);
		setItems((list) => moveItem(list, index, step));
	};
	const drag = useFolderDrag(
		items.map(({ id }) => id),
		(order) => {
			setMoved(undefined);
			setItems((list) =>
				order.flatMap((id) => list.find((item) => item.id === id) ?? []),
			);
		},
		!saving,
	);
	const save = async () => {
		setSaving(true);
		setError("");
		try {
			await onSave(items.map(({ id }) => id));
			onClose();
		} catch (reason) {
			setError(
				reason instanceof Error ? reason.message : t("Не удалось сохранить"),
			);
			setSaving(false);
		}
	};
	return (
		<section className="mail-folder-order" aria-label={t("Порядок папок")}>
			<header>
				<h3>{t("Порядок папок")}</h3>
				<p>
					{t(
						"Перетащите папки или двигайте стрелками. Порядок увидят все сотрудники",
					)}
				</p>
			</header>
			<ol>
				{items.map(({ id, title, icon: Icon }, index) => (
					<li key={id} data-fold={index === visibleFolderCount}>
						{index === visibleFolderCount && (
							<span className="mail-folder-order-fold">
								{t("Ещё папки Gmail")}
							</span>
						)}
						<div
							className="mail-folder-order-row"
							data-moved={moved === id}
							{...drag.rowProps(id)}
						>
							<GripVertical
								size={14}
								aria-hidden="true"
								className="mail-folder-order-grip"
							/>
							<Icon size={15} aria-hidden="true" />
							<span>{title}</span>
							<button
								type="button"
								className="mail-icon"
								title={t("Выше")}
								aria-label={t("Поднять «{title}»", { title })}
								disabled={saving || index === 0}
								onClick={() => move(index, -1)}
							>
								<ArrowUp size={14} aria-hidden="true" />
							</button>
							<button
								type="button"
								className="mail-icon"
								title={t("Ниже")}
								aria-label={t("Опустить «{title}»", { title })}
								disabled={saving || index === items.length - 1}
								onClick={() => move(index, 1)}
							>
								<ArrowDown size={14} aria-hidden="true" />
							</button>
						</div>
					</li>
				))}
			</ol>
			{error && (
				<p className="mail-folder-order-error" role="alert">
					{error}
				</p>
			)}
			<div className="mail-folder-order-actions">
				<button
					type="button"
					className="mail-icon"
					title={t("Порядок по умолчанию")}
					aria-label={t("Порядок по умолчанию")}
					disabled={saving}
					onClick={() => {
						setMoved(undefined);
						setItems([...defaults]);
					}}
				>
					<RotateCcw size={14} aria-hidden="true" />
				</button>
				<button
					type="button"
					className="mail-button"
					disabled={saving}
					onClick={onClose}
				>
					<X size={14} aria-hidden="true" />
					{t("Отмена")}
				</button>
				<button
					type="button"
					className="mail-button"
					data-primary="true"
					disabled={saving || unchanged}
					onClick={() => void save()}
				>
					<Check size={14} aria-hidden="true" />
					{saving ? t("Сохраняем…") : t("Сохранить")}
				</button>
			</div>
		</section>
	);
}
