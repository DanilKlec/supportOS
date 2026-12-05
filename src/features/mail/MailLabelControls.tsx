import {
	Check,
	ChevronDown,
	FolderInput,
	FolderOpen,
	Plus,
	Search,
	Tag,
	X,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type {
	MailLabel,
	MailLabelChanges,
	MailLabelColor,
} from "@/services/mail.service";
import { t } from "@/shared/i18n";
import { BaseModal } from "@/shared/modals/BaseModal";
import {
	labelPalette,
	labelStyle,
	MailFolderTree,
	MailLabelChip,
} from "./MailFolderTree";

type CreateLabel = (name: string, color?: MailLabelColor) => Promise<unknown>;

function LabelPalette({
	color,
	change,
	disabled,
}: {
	color?: MailLabelColor;
	change: (color: MailLabelColor) => void;
	disabled?: boolean;
}) {
	return (
		<fieldset className="mail-label-palette">
			<legend className="sr-only">{t("Цвет ярлыка")}</legend>
			{labelPalette.map(({ name, backgroundColor, textColor }) => {
				const active =
					color?.backgroundColor?.toLowerCase() === backgroundColor;
				return (
					<button
						key={name}
						type="button"
						aria-label={name}
						title={name}
						aria-pressed={active}
						disabled={disabled}
						style={{ backgroundColor, color: textColor }}
						onClick={() => change({ backgroundColor, textColor })}
					>
						{active && <Check size={14} aria-hidden="true" />}
					</button>
				);
			})}
		</fieldset>
	);
}

function MailLabelCreator({
	create,
	labels,
	folder = false,
	onClose,
}: {
	create: CreateLabel;
	labels: MailLabel[];
	folder?: boolean;
	onClose: () => void;
}) {
	const [name, setName] = useState("");
	const [parent, setParent] = useState("");
	const [chooseParent, setChooseParent] = useState(false);
	const [color, setColor] = useState<MailLabelColor>();
	const [error, setError] = useState("");
	const [saving, setSaving] = useState(false);
	const prefix = labels.find(({ id }) => id === parent)?.name;
	return (
		<form
			className="mail-label-form"
			onSubmit={async (event) => {
				event.preventDefault();
				if (!name.trim() || saving) return;
				const path = prefix ? `${prefix}/${name.trim()}` : name.trim();
				setSaving(true);
				setError("");
				try {
					await create(path, color);
					onClose();
				} catch (issue) {
					setError(
						issue instanceof Error
							? issue.message
							: t("Не удалось создать папку."),
					);
				} finally {
					setSaving(false);
				}
			}}
		>
			<label className="mail-field">
				{folder ? t("Название папки") : t("Название ярлыка")}
				<input
					required
					maxLength={Math.max(0, 225 - (prefix ? prefix.length + 1 : 0))}
					value={name}
					disabled={saving}
					onChange={(event) => setName(event.target.value)}
				/>
			</label>
			{folder && labels.length > 0 && (
				<div className="mail-field">
					<span>{t("Родительская папка")}</span>
					<button
						type="button"
						className="mail-parent-trigger"
						aria-label={t("Родительская папка: {value}", { value: prefix ?? t("Верхний уровень") })}
						aria-expanded={chooseParent}
						disabled={saving}
						onClick={() => setChooseParent(!chooseParent)}
					>
						<FolderOpen size={15} aria-hidden="true" />
						<span>{prefix ?? t("Верхний уровень")}</span>
						<ChevronDown size={14} aria-hidden="true" />
					</button>
					{chooseParent && (
						<section
							className="mail-parent-options supportos-scroll"
							aria-label={t("Выбор родительской папки")}
						>
							<button
								type="button"
								className="mail-folder-item"
								aria-pressed={!parent}
								onClick={() => {
									setParent("");
									setChooseParent(false);
								}}
							>
								{t("Верхний уровень")}
							</button>
							<MailFolderTree
								labels={labels.filter(({ name }) => name.length < 223)}
								active={parent}
								onSelect={(id) => {
									setParent(id);
									setChooseParent(false);
								}}
							/>
						</section>
					)}
				</div>
			)}
			<LabelPalette color={color} change={setColor} disabled={saving} />
			<div className="mail-label-form-actions">
				<button
					type="button"
					className="mail-button"
					disabled={saving}
					onClick={onClose}
				>
					{t("Отмена")}
				</button>
				<button
					type="submit"
					className="mail-button"
					data-primary="true"
					disabled={!name.trim() || saving}
				>
					{saving ? t("Создаём…") : t("Создать")}
				</button>
			</div>
			{error && (
				<p className="mail-error" role="alert">
					{error}
				</p>
			)}
		</form>
	);
}

type FolderActions = {
	onEdit: (id: string, name: string, color?: MailLabelColor) => Promise<void>;
	onDelete: (id: string) => Promise<void>;
};

function MailFolderEditor({ label, onEdit, onDelete, onClose }: FolderActions & {
	label: MailLabel;
	onClose: () => void;
}) {
	const [name, setName] = useState(label.name);
	const [color, setColor] = useState<MailLabelColor>();
	const [removing, setRemoving] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const save = async () => {
		if (busy) return;
		setBusy(true);
		setError("");
		try {
			if (removing) await onDelete(label.id);
			else await onEdit(label.id, name.trim(), color);
			onClose();
		} catch (issue) {
			setError(issue instanceof Error ? issue.message : t("Не удалось сохранить изменения."));
		} finally {
			setBusy(false);
		}
	};
	return (
		<BaseModal title={removing ? t("Удалить папку?") : t("Изменить папку")} className="mail-admin-dialog" size="sm" onClose={onClose} closeDisabled={busy}>
			<form className="mail-label-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
				{removing ? <p>{t("Ярлык «")}{label.name}{t("» будет снят со всех писем этого ящика. Сами письма сохранятся.")}</p> : (
					<>
						<label className="mail-field">{t("Название папки")}
							<input required maxLength={225} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
						</label>
						<LabelPalette color={color ?? label.color} change={setColor} disabled={busy} />
						<button type="button" className="mail-button mail-delete" disabled={busy} onClick={() => { setError(""); setRemoving(true); }}>{t("Удалить папку…")}</button>
					</>
				)}
				{error && <p role="alert" className="mail-error">{error}</p>}
				<div className="mail-label-form-actions">
					<button type="button" className="mail-button" disabled={busy} onClick={onClose}>{t("Отмена")}</button>
					<button type="submit" className={removing ? "mail-button mail-delete" : "mail-button"} data-primary={!removing} disabled={busy || (!removing && !name.trim())}>
						{busy ? t("Подождите…") : removing ? t("Удалить папку") : t("Сохранить")}
					</button>
				</div>
			</form>
		</BaseModal>
	);
}

export function MailFolderNavigation({
	canManage,
	labels,
	active,
	loading,
	error,
	counts,
	onSelect,
	onCreate,
	onEdit,
	onDelete,
}: FolderActions & {
	canManage: boolean;
	labels: MailLabel[];
	active: string;
	loading: boolean;
	error: boolean;
	counts: Record<string, number | null>;
	onSelect: (id: string) => void;
	onCreate: CreateLabel;
}) {
	const [expanded, setExpanded] = useState(false);
	const [creating, setCreating] = useState(false);
	const [editing, setEditing] = useState<MailLabel>();
	const folderId = useId();
	return (
		<nav
			aria-label={t("Папки ящика")}
			className="mail-custom-folders"
			data-expanded={expanded || creating}
		>
			<div className="mail-folders-heading">
				<h3>{t("Папки")}</h3>
				<button
					type="button"
					className="mail-folders-disclosure"
					aria-expanded={expanded || creating}
					aria-controls={folderId}
					onClick={() => {
						if (creating) setCreating(false);
						setExpanded(!expanded && !creating);
					}}
				>
					<FolderOpen size={16} aria-hidden="true" /> {t("Папки")}
					<ChevronDown size={14} aria-hidden="true" />
				</button>
				{canManage && <button
					type="button"
					className="mail-icon"
					title={t("Новая папка")}
					aria-label={t("Новая папка")}
					aria-expanded={creating}
					onClick={() => {
						setExpanded(true);
						setCreating((value) => !value);
					}}
				>
					<Plus size={16} aria-hidden="true" />
				</button>}
			</div>
			<div id={folderId} className="mail-custom-folder-content">
				{canManage && creating && (
					<MailLabelCreator
						folder
						create={onCreate}
						labels={labels}
						onClose={() => setCreating(false)}
					/>
				)}
				{labels.length > 0 ? (
					<MailFolderTree
						labels={labels}
						active={active}
						onSelect={onSelect}
						counts={counts}
						onEdit={canManage ? setEditing : undefined}
					/>
				) : (
					<p className="mail-picker-empty">
						{loading
							? t("Загружаем папки…")
							: error
								? t("Не удалось загрузить папки")
								: t("Нет пользовательских папок")}
					</p>
				)}
			</div>
			{canManage && editing && <MailFolderEditor label={editing} onEdit={onEdit} onDelete={onDelete} onClose={() => setEditing(undefined)} />}
		</nav>
	);
}

function MailThreadPicker({
	canManage,
	mode,
	labels,
	applied,
	source,
	onClose,
	onApply,
	onMove,
	onCreate,
	onColor,
}: {
	canManage: boolean;
	mode: "labels" | "move";
	labels: MailLabel[];
	applied: string[];
	source?: string;
	onClose: () => void;
	onApply: (changes: MailLabelChanges) => Promise<unknown>;
	onMove: (id: string) => Promise<unknown>;
	onCreate: CreateLabel;
	onColor: (id: string, color: MailLabelColor) => Promise<unknown>;
}) {
	const [filter, setFilter] = useState("");
	const [staged, setStaged] = useState<Record<string, boolean>>({});
	const [destination, setDestination] = useState("");
	const [editingColor, setEditingColor] = useState<MailLabel>();
	const [creating, setCreating] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const search = useRef<HTMLInputElement>(null);
	const close = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		const target = window.matchMedia("(max-width: 780px)").matches
			? close
			: search;
		target.current?.focus({ preventScroll: true });
	}, []);
	const isMove = mode === "move";
	const visibleLabels = labels.filter(({ name }) =>
		name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()),
	);
	const changes = { add: [] as string[], remove: [] as string[] };
	for (const label of labels) {
		const checked = Object.hasOwn(staged, label.id)
			? staged[label.id]
			: undefined;
		if (checked !== undefined && checked !== applied.includes(label.id))
			changes[checked ? "add" : "remove"].push(label.id);
	}
	const hasChanges = changes.add.length + changes.remove.length > 0;
	const chosen =
		destination &&
		(destination === "INBOX" || labels.some(({ id }) => id === destination));
	const save = async (action: () => Promise<unknown>, after: () => void) => {
		if (busy) return;
		setBusy(true);
		setError("");
		try {
			await action();
			after();
		} catch (issue) {
			setError(
				issue instanceof Error
					? issue.message
					: t("Не удалось сохранить изменения."),
			);
		} finally {
			setBusy(false);
		}
	};
	return (
		<>
			<div className="mail-picker-heading">
				<h3>{isMove ? t("Переместить в папку") : t("Ярлыки письма")}</h3>
				<button
					ref={close}
					type="button"
					className="mail-picker-close"
					aria-label={t("Закрыть выбор")}
					onClick={onClose}
				>
					<X size={16} />
				</button>
			</div>
			<div className="mail-picker-body">
				{canManage && creating ? (
					<MailLabelCreator
						folder={isMove}
						create={onCreate}
						labels={labels}
						onClose={() => setCreating(false)}
					/>
				) : (
					<>
						<label className="mail-search">
							<Search size={16} aria-hidden="true" />
							<input
								ref={search}
								type="search"
								aria-label={isMove ? t("Найти папку") : t("Найти ярлык")}
								placeholder={isMove ? t("Найти папку") : t("Найти ярлык")}
								value={filter}
								onChange={(event) => setFilter(event.target.value)}
							/>
						</label>
						{canManage && editingColor && (
							<div className="mail-picker-color">
								<span title={editingColor.name}>{editingColor.name}</span>
								<LabelPalette
									color={editingColor.color}
									disabled={busy}
									change={(color) =>
										void save(
											() => onColor(editingColor.id, color),
											() => setEditingColor(undefined),
										)
									}
								/>
							</div>
						)}
						<div className="mail-picker-options">
							{isMove ? (
								<MailFolderTree
									labels={labels}
									active={destination}
									unavailable={source}
									onSelect={setDestination}
									inbox
									search={filter}
								/>
							) : visibleLabels.length ? (
								<ul className="mail-label-options">
									{visibleLabels.map((label) => {
										const checked = Object.hasOwn(staged, label.id)
											? staged[label.id]
											: applied.includes(label.id);
										return (
											<li
												key={label.id}
												className="mail-label-option"
												style={labelStyle(label)}
											>
												<label className="mail-label-choice">
													<input
														type="checkbox"
														checked={checked}
														disabled={busy}
														onChange={(event) => {
															const value = event.target.checked;
															setStaged((current) => ({
																...current,
																[label.id]: value,
															}));
														}}
													/>
													<span className="mail-label-check" aria-hidden="true">
														{checked && <Check size={12} aria-hidden="true" />}
													</span>
													<span
														className="mail-label-choice-name"
														title={label.name}
													>
														{label.name}
													</span>
												</label>
												{canManage && <button
													type="button"
													className="mail-label-color-button"
													aria-label={t("Цвет ярлыка {name}", { name: label.name })}
													title={t("Изменить цвет")}
													aria-expanded={editingColor?.id === label.id}
													onClick={() =>
														setEditingColor(
															editingColor?.id === label.id ? undefined : label,
														)
													}
												>
													<span />
												</button>}
											</li>
										);
									})}
								</ul>
							) : (
								<p className="mail-picker-empty">
									{filter
										? t("Ярлыки не найдены")
										: t("Нет пользовательских ярлыков")}
								</p>
							)}
						</div>
					</>
				)}
				{error && (
					<p role="alert" className="mail-picker-error mail-error">
						{error}
					</p>
				)}
			</div>
			{!creating && (
				<div className="mail-picker-footer">
					{canManage && <button
						type="button"
						className="mail-button mail-picker-add"
						onClick={() => {
							setEditingColor(undefined);
							setCreating(true);
						}}
						disabled={busy}
					>
						<Plus size={15} aria-hidden="true" />{" "}
						{isMove ? t("Новая папка") : t("Новый ярлык")}
					</button>}
					<button
						type="button"
						className="mail-button"
						data-primary="true"
						disabled={
							busy || (isMove ? !chosen || source === destination : !hasChanges)
						}
						onClick={() =>
							void save(
								() => (isMove ? onMove(destination) : onApply(changes)),
								onClose,
							)
						}
					>
						{busy ? t("Сохраняем…") : isMove ? t("Переместить") : t("Применить")}
					</button>
				</div>
			)}
		</>
	);
}

export function MailLabelControls({
	canManage,
	labels,
	applied,
	source,
	disabled,
	canMove,
	onApply,
	onMove,
	onCreate,
	onColor,
}: {
	canManage: boolean;
	labels: MailLabel[];
	applied: string[];
	source?: string;
	disabled: boolean;
	canMove: boolean;
	onApply: (changes: MailLabelChanges) => Promise<unknown>;
	onMove: (id: string) => Promise<unknown>;
	onCreate: CreateLabel;
	onColor: (id: string, color: MailLabelColor) => Promise<unknown>;
}) {
	const id = useId();
	const root = useRef<HTMLDivElement>(null);
	const [panel, setPanel] = useState<"labels" | "move">();
	const activeLabels = labels.filter(({ id }) => applied.includes(id));
	useEffect(() => {
		if (!panel) return;
		const closeOutside = (event: PointerEvent) => {
			if (event.target instanceof Node && !root.current?.contains(event.target))
				setPanel(undefined);
		};
		const closeEscape = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setPanel(undefined);
				root.current
					?.querySelector<HTMLElement>('[aria-expanded="true"]')
					?.focus();
			}
		};
		document.addEventListener("pointerdown", closeOutside);
		document.addEventListener("keydown", closeEscape);
		return () => {
			document.removeEventListener("pointerdown", closeOutside);
			document.removeEventListener("keydown", closeEscape);
		};
	}, [panel]);
	return (
		<div ref={root} className="mail-thread-organizer">
			<div className="mail-organizer-actions">
				<button
					type="button"
					className="mail-button"
					aria-expanded={panel === "labels"}
					aria-controls={id}
					aria-label={t("Ярлыки")}
					title={t("Ярлыки")}
					disabled={disabled && !panel}
					onClick={() => setPanel(panel === "labels" ? undefined : "labels")}
				>
					<Tag size={15} aria-hidden="true" />
					<span className="mail-tool-text">{t("Ярлыки")}</span>
					<ChevronDown
						size={12}
						aria-hidden="true"
						className="mail-tool-text"
					/>
				</button>
				{canMove && (
					<button
						type="button"
						className="mail-button"
						aria-expanded={panel === "move"}
						aria-controls={id}
						aria-label={t("В папку")}
						title={t("В папку")}
						disabled={disabled && !panel}
						onClick={() => setPanel(panel === "move" ? undefined : "move")}
					>
						<FolderInput size={16} aria-hidden="true" />
						<span className="mail-tool-text">{t("В папку")}</span>
						<ChevronDown
							size={12}
							aria-hidden="true"
							className="mail-tool-text"
						/>
					</button>
				)}
				{activeLabels.slice(0, 3).map((label) => (
					<MailLabelChip key={label.id} label={label} />
				))}
				{activeLabels.length > 3 && (
					<button
						type="button"
						className="mail-tag mail-tag-more"
						onClick={() => setPanel("labels")}
						aria-label={t("Показать все ярлыки")}
					>
						+{activeLabels.length - 3}
					</button>
				)}
			</div>
			{panel && (
				<>
					<button
						type="button"
						className="mail-picker-scrim"
						aria-label={t("Закрыть панель выбора")}
						tabIndex={-1}
						onClick={() => setPanel(undefined)}
					/>
					<section
						id={id}
						className="mail-organizer-panel mail-float"
						aria-label={panel === "move" ? t("Выбор папки") : t("Выбор ярлыков")}
					>
						<MailThreadPicker
							canManage={canManage}
							key={panel}
							mode={panel}
							labels={labels}
							applied={applied}
							source={source}
							onClose={() => setPanel(undefined)}
							onApply={onApply}
							onMove={onMove}
							onCreate={onCreate}
							onColor={onColor}
						/>
					</section>
				</>
			)}
		</div>
	);
}
