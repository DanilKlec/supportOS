import { useQueryClient } from "@tanstack/react-query";
import { Folder, FolderCog, FolderPlus, FolderX, Pencil } from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { usePreference } from "@/features/productivity/preferences";
import {
	type Mailbox,
	type MailDepartment,
	type MailStats,
	mailService,
} from "@/services/mail.service";
import { useToast } from "@/shared/hooks/useToast";
import { localeTag, t } from "@/shared/i18n";
import { BaseModal } from "@/shared/modals/BaseModal";
import { labelPalette } from "./MailFolderTree";
import { MailProjectEditor, type MailProjectFolder } from "./MailProjectEditor";

const emptyProjects: MailProjectFolder[] = [];
const emptyDepartments: MailDepartment[] = [];
const number = new Intl.NumberFormat(localeTag());

function isProject(value: unknown): value is MailProjectFolder {
	if (!value || typeof value !== "object") return false;
	const folder = value as Partial<MailProjectFolder>;
	return (
		typeof folder.id === "string" &&
		folder.id.length > 0 &&
		typeof folder.name === "string" &&
		typeof folder.color === "number" &&
		Array.isArray(folder.mailboxIds) &&
		folder.mailboxIds.every((id) => typeof id === "string")
	);
}

/** Departments are shared: an administrator groups mailboxes once, every agent sees the same groups. */
export function useMailProjects(
	mailboxes: Mailbox[],
	departments: MailDepartment[] = emptyDepartments,
	canManage = false,
) {
	const client = useQueryClient();
	const { showToast } = useToast();
	const folders: MailProjectFolder[] = departments.map((department) => ({
		...department,
		mailboxIds: mailboxes
			.filter((mailbox) => mailbox.department_id === department.id)
			.map(({ id }) => id),
	}));
	const owners = new Map<string, MailProjectFolder>();
	for (const folder of folders)
		for (const id of folder.mailboxIds) owners.set(id, folder);
	const groups = new Map<string, Mailbox[]>();
	for (const mailbox of mailboxes) {
		const key = owners.get(mailbox.id)?.id ?? "";
		const group = groups.get(key) ?? [];
		group.push(mailbox);
		groups.set(key, group);
	}
	const refresh = () =>
		client.invalidateQueries({ queryKey: ["mail", "list"] });
	const failed = (error: unknown) =>
		showToast(
			error instanceof Error ? error.message : t("Не удалось сохранить отдел."),
		);
	const save = (folder: MailProjectFolder) =>
		mailService.saveDepartment(folder).then(refresh).catch(failed);
	const remove = (id: string) =>
		mailService.deleteDepartment(id).then(refresh).catch(failed);
	// Folders an administrator kept only in this browser before departments were shared.
	const [legacy, setLegacy] = usePreference(
		"mail-project-folders",
		emptyProjects,
	);
	const pending =
		canManage && departments.length === 0 && Array.isArray(legacy)
			? legacy.filter(isProject)
			: emptyProjects;
	const moving = useRef(false);
	useEffect(() => {
		if (!pending.length || moving.current) return;
		moving.current = true;
		const known = new Set(mailboxes.map(({ id }) => id));
		void Promise.all(
			pending.map((folder) =>
				mailService.saveDepartment({
					...folder,
					mailboxIds: folder.mailboxIds.filter((id) => known.has(id)),
				}),
			),
		)
			.then(() => {
				setLegacy(emptyProjects);
				return refresh();
			})
			// One attempt per visit: a failure is shown once, not retried on every render.
			.catch(failed);
	});
	return { folders, owners, groups, save, remove };
}

/**
 * Once mailboxes are split into departments there is no "all mailboxes" view:
 * the rail opens the department of the current mailbox, else the first one with mailboxes.
 */
export function defaultMailProject(
	projects: Pick<
		ReturnType<typeof useMailProjects>,
		"folders" | "owners" | "groups"
	>,
	mailboxId: string,
): string | null {
	const { folders, owners, groups } = projects;
	if (!folders.length) return null;
	const owner = owners.get(mailboxId);
	if (owner) return owner.id;
	if (mailboxId && groups.get("")?.some(({ id }) => id === mailboxId))
		return "";
	const sorted = sortProjects(folders);
	return (
		sorted.find(({ id }) => groups.get(id)?.length)?.id ??
		(groups.has("") ? "" : sorted[0].id)
	);
}

function sortProjects(folders: MailProjectFolder[]) {
	return folders.toSorted((left, right) =>
		left.name.localeCompare(right.name, "ru", { numeric: true }),
	);
}

function markText(name: string) {
	const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
	const first = words[0] ?? "";
	if (/^[A-ZА-ЯЁ0-9]{2,3}$/u.test(first)) return first;
	if (words.length > 1)
		return words
			.slice(0, 2)
			.map((word) => [...word][0])
			.join("")
			.toUpperCase();
	return [...first].slice(0, 2).join("").toUpperCase();
}

function ProjectMark({ folder }: { folder?: MailProjectFolder }) {
	const colors = folder
		? (labelPalette[folder.color] ?? labelPalette[0])
		: undefined;
	const style = colors
		? ({
				"--mail-project-hue": colors.backgroundColor,
				"--mail-project-ink": colors.textColor,
			} as CSSProperties)
		: undefined;
	return (
		<span className="mail-project-mark" style={style} aria-hidden="true">
			{(folder && markText(folder.name)) || <Folder size={17} />}
		</span>
	);
}

export function MailProjectFolders({
	canManage,
	projects,
	selected,
	mailboxes,
	statusByMailbox,
	onSelect,
}: {
	canManage: boolean;
	projects: ReturnType<typeof useMailProjects>;
	selected: string | null;
	mailboxes: Mailbox[];
	statusByMailbox: ReadonlyMap<string, MailStats>;
	onSelect: (id: string | null) => void;
}) {
	const { folders, owners, groups, save, remove } = projects;
	const [editing, setEditing] = useState<{ folder?: MailProjectFolder }>();
	const [managing, setManaging] = useState(false);
	const project = folders.find(({ id }) => id === selected);
	const sorted = sortProjects(folders);

	const saveFolder = (draft: MailProjectFolder) => {
		const accessible = new Set(mailboxes.map(({ id }) => id));
		void save({
			...draft,
			mailboxIds: draft.mailboxIds.filter((id) => accessible.has(id)),
		});
		setEditing(undefined);
		onSelect(draft.id);
	};

	return (
		<aside
			className="mail-project-rail"
			aria-label={t("Отделы")}
			data-only-all={(!canManage && folders.length === 0) || undefined}
		>
			{canManage && (
				<div className="mail-project-rail-heading">
					<button
						type="button"
						className="mail-icon mail-project-add"
						aria-label={t("Создать отдел")}
						title={t("Создать отдел")}
						onClick={() => setEditing({})}
					>
						<FolderPlus size={18} aria-hidden="true" />
					</button>
					{folders.length > 0 && (
						<button
							type="button"
							className="mail-icon"
							aria-label={t("Управление отделами")}
							title={t("Управление отделами")}
							onClick={() => setManaging(true)}
						>
							<FolderCog size={18} aria-hidden="true" />
						</button>
					)}
				</div>
			)}
			<nav
				className="mail-project-shortcuts supportos-scroll"
				aria-label={t("Список отделов")}
			>
				{folders.length === 0 && (
					<button
						type="button"
						className="mail-project-shortcut"
						aria-label={t("Все ящики")}
						title={t("Все ящики")}
						aria-pressed={selected === null}
						data-active={selected === null}
						onClick={() => {
							if (selected !== null) onSelect(null);
						}}
					>
						<span className="mail-project-mark" aria-hidden="true">
							{t("Все")}
						</span>
					</button>
				)}
				{(sorted.length && groups.has("")
					? [undefined, ...sorted]
					: sorted
				).map((folder) => {
					const key = folder?.id ?? "";
					const name = folder?.name ?? t("Без отдела");
					const statuses = (groups.get(key) ?? []).map(({ id }) =>
						statusByMailbox.get(id),
					);
					const unread = statuses.reduce(
						(sum, status) => sum + (status?.unread ?? 0),
						0,
					);
					const reconnect = statuses.some((status) => status?.reconnect);
					const hint = unread
						? t("{name} · {format} непрочитанных", {
								name,
								format: number.format(unread),
							})
						: reconnect
							? t("{name} · нужно переподключить ящик", { name })
							: name;
					return (
						<button
							type="button"
							key={key}
							className="mail-project-shortcut"
							aria-label={hint}
							title={hint}
							aria-pressed={selected === key}
							data-active={selected === key}
							onClick={() => {
								if (selected !== key) onSelect(key);
							}}
						>
							{folder ? (
								<ProjectMark folder={folder} />
							) : (
								<span
									className="mail-project-mark mail-project-unassigned"
									aria-hidden="true"
								>
									<FolderX size={15} />
								</span>
							)}
							{unread > 0 ? (
								<span className="mail-project-badge" aria-hidden="true">
									{unread > 99 ? "99+" : unread}
								</span>
							) : (
								reconnect && (
									<span
										className="mail-project-badge"
										data-warning="true"
										aria-hidden="true"
									>
										!
									</span>
								)
							)}
						</button>
					);
				})}
			</nav>
			{canManage && project && (
				<div className="mail-project-rail-heading mail-project-rail-settings">
					<button
						type="button"
						className="mail-icon"
						aria-label={t("Настроить отдел")}
						title={t("Настроить отдел «{name}»", { name: project.name })}
						onClick={() => setEditing({ folder: project })}
					>
						<Pencil size={17} aria-hidden="true" />
					</button>
				</div>
			)}
			{canManage && managing && (
				<BaseModal
					title={t("Управление отделами")}
					onClose={() => setManaging(false)}
				>
					<ul className="mail-project-management">
						{sorted.map((folder) => (
							<li key={folder.id}>
								<button
									type="button"
									aria-label={t("Редактировать отдел «{name}»", {
										name: folder.name,
									})}
									onClick={() => {
										setManaging(false);
										setEditing({ folder });
									}}
								>
									<ProjectMark folder={folder} />
									<span>{folder.name}</span>
									<Pencil size={16} aria-hidden="true" />
								</button>
							</li>
						))}
					</ul>
				</BaseModal>
			)}
			{canManage && editing && (
				<MailProjectEditor
					folder={editing.folder}
					folders={folders}
					mailboxes={mailboxes}
					owners={owners}
					onSave={saveFolder}
					onRemove={(id) => {
						void remove(id);
						setEditing(undefined);
						if (selected === id) onSelect("");
					}}
					onClose={() => setEditing(undefined)}
				/>
			)}
		</aside>
	);
}
