import {
	ChevronDown,
	ChevronRight,
	FileText,
	Folder,
	FolderOpen,
	GripVertical,
	MoreHorizontal,
	UserRound,
} from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { KnowledgeTreeNode } from "@/entities/knowledge";
import { t } from "@/shared/i18n";
import { bindCount, flattenLibrary, nodeKey } from "./library-tree";
export type LibraryNodeAction =
	| "folder"
	| "bind"
	| "edit"
	| "move"
	| "delete"
	| "up"
	| "down";
export function LibraryTree({
	nodes,
	selected,
	expanded,
	onExpand,
	onSelect,
	onAction,
	onDropNode,
	canEdit,
	searching,
	personalOwnerId,
	personalStructureIds,
}: {
	nodes: KnowledgeTreeNode[];
	selected: string;
	expanded: Set<string>;
	onExpand: (id: string) => void;
	onSelect: (node: KnowledgeTreeNode) => void;
	onAction: (action: LibraryNodeAction, node: KnowledgeTreeNode) => void;
	onDropNode: (key: string, target: KnowledgeTreeNode) => void;
	canEdit: boolean;
	searching: boolean;
	personalOwnerId?: string;
	personalStructureIds?: Set<string>;
}) {
	const root = useRef<HTMLUListElement>(null);
	const [drop, setDrop] = useState("");
	const [dragging, setDragging] = useState("");
	const hover = useRef<{
		id: string;
		timer: ReturnType<typeof setTimeout>;
	} | null>(null);
	function clearHover() {
		if (hover.current) clearTimeout(hover.current.timer);
		hover.current = null;
	}
	// biome-ignore lint/correctness/useExhaustiveDependencies: clearHover only touches a ref, so the listeners do not need to be re-attached when it is redeclared.
	useEffect(() => {
		const openMenus = () =>
			root.current?.querySelectorAll<HTMLDetailsElement>(
				".library-node-menu[open]",
			) ?? [];
		const outside = (event: Event) => {
			for (const menu of openMenus()) {
				if (event.target instanceof Node && !menu.contains(event.target))
					menu.open = false;
			}
		};
		const closeOnEscape = (event: globalThis.KeyboardEvent) => {
			if (event.key !== "Escape") return;
			for (const menu of openMenus()) {
				menu.open = false;
				menu.querySelector("summary")?.focus();
			}
		};
		document.addEventListener("pointerdown", outside, true);
		document.addEventListener("focusin", outside);
		document.addEventListener("keydown", closeOnEscape);
		return () => {
			clearHover();
			document.removeEventListener("pointerdown", outside, true);
			document.removeEventListener("focusin", outside);
			document.removeEventListener("keydown", closeOnEscape);
		};
	}, []);
	const hasSelected = flattenLibrary(nodes).some(
		(n) => nodeKey(n) === selected,
	);
	function keyboard(
		e: KeyboardEvent<HTMLLIElement>,
		node: KnowledgeTreeNode,
		open: boolean,
	) {
		if (e.target !== e.currentTarget) return;
		const rows = [
				...(root.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ??
					[]),
			],
			index = rows.indexOf(e.currentTarget);
		if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			e.preventDefault();
			rows[index + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
		} else if (e.key === "Home" || e.key === "End") {
			e.preventDefault();
			rows[e.key === "Home" ? 0 : rows.length - 1]?.focus();
		} else if (e.key === "ArrowRight" && node.type !== "bind") {
			e.preventDefault();
			if (!open) onExpand(node.id);
			else rows[index + 1]?.focus();
		} else if (e.key === "ArrowLeft") {
			e.preventDefault();
			if (open) onExpand(node.id);
			else
				e.currentTarget.parentElement
					?.closest<HTMLElement>('[role="treeitem"]')
					?.focus();
		} else if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			onSelect(node);
		}
	}
	function items(list: KnowledgeTreeNode[], level = 1) {
		return list.map((node, index) => {
			const key = nodeKey(node),
				open = node.type !== "bind" && (searching || expanded.has(node.id)),
				active = selected === key,
				Icon = node.type === "bind" ? FileText : open ? FolderOpen : Folder;
			return (
				<li
					key={key}
					role="treeitem"
					aria-label={node.name}
					aria-selected={active}
					aria-expanded={node.type !== "bind" ? open : undefined}
					aria-level={level}
					tabIndex={
						active || (!hasSelected && level === 1 && index === 0) ? 0 : -1
					}
					onKeyDown={(e) => keyboard(e, node, open)}
				>
					{/* biome-ignore lint/a11y/noStaticElementInteractions: pointer drag and drop row; keyboard users move items from the row menu. */}
					<div
						className={`library-tree-row${active ? " is-selected" : ""}${drop === key ? " is-drop-target" : ""}${dragging === key ? " is-dragging" : ""}`}
						data-library-node={key}
						style={{ paddingLeft: 8 + (level - 1) * 16 }}
						draggable={canEdit && node.type !== "category"}
						onDragStart={(e) => {
							if (!canEdit || node.type === "category") {
								e.preventDefault();
								return;
							}
							e.dataTransfer.setData("application/supportos-library-node", key);
							e.dataTransfer.setData("text/plain", node.name);
							e.dataTransfer.effectAllowed = "move";
							setDragging(key);
						}}
						onDragEnd={() => {
							clearHover();
							setDragging("");
							setDrop("");
						}}
						onDragEnter={(e) => {
							if (
								canEdit &&
								node.type !== "bind" &&
								e.dataTransfer.types.includes(
									"application/supportos-library-node",
								)
							) {
								e.preventDefault();
								e.dataTransfer.dropEffect = "move";
								setDrop(key);
							}
						}}
						onDragOver={(e) => {
							if (
								canEdit &&
								node.type !== "bind" &&
								e.dataTransfer.types.includes(
									"application/supportos-library-node",
								)
							) {
								e.preventDefault();
								e.dataTransfer.dropEffect = "move";
								setDrop(key);
								if (!open && hover.current?.id !== key) {
									clearHover();
									hover.current = {
										id: key,
										timer: setTimeout(() => {
											hover.current = null;
											onExpand(node.id);
										}, 500),
									};
								}
							}
						}}
						onDragLeave={(e) => {
							if (
								e.relatedTarget instanceof Node &&
								e.currentTarget.contains(e.relatedTarget)
							)
								return;
							clearHover();
							setDrop("");
						}}
						onDrop={(e) => {
							e.preventDefault();
							clearHover();
							setDragging("");
							setDrop("");
							if (!canEdit || node.type === "bind") return;
							const source = e.dataTransfer.getData(
								"application/supportos-library-node",
							);
							if (source && source !== key) onDropNode(source, node);
						}}
					>
						{node.type !== "bind" ? (
							<button
								type="button"
								tabIndex={-1}
								className="library-tree-toggle"
								aria-label={`${open ? t("Свернуть") : t("Раскрыть")} ${node.name}`}
								onClick={() => onExpand(node.id)}
							>
								{open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
							</button>
						) : (
							<span className="library-tree-spacer" />
						)}
						<button
							type="button"
							draggable={canEdit && node.type !== "category"}
							tabIndex={-1}
							className="library-tree-label"
							aria-label={node.name}
							onClick={() => onSelect(node)}
							title={node.name}
						>
							<Icon
								size={15}
								style={node.color ? { color: node.color } : undefined}
							/>
							<span>{node.name}</span>
							{personalOwnerId &&
								(node.bind?.ownerId === personalOwnerId ||
									personalStructureIds?.has(key)) && (
									<small
										className="library-tree-personal"
										role="img"
										aria-label={
											node.type === "bind"
												? t("Личный материал")
												: node.type === "folder"
													? t("Личная папка")
													: t("Личный раздел")
										}
										title={
											node.type === "bind"
												? t("Личный материал")
												: node.type === "folder"
													? t("Личная папка")
													: t("Личный раздел")
										}
									>
										<UserRound size={12} />
									</small>
								)}
							{node.type !== "bind" && <small>{bindCount(node)}</small>}
						</button>
						{canEdit && node.id !== "__unplaced" && (
							<>
								{node.type !== "category" && (
									<span
										className="library-node-drag"
										draggable
										title={t("Перетащить: {name}", { name: node.name })}
									>
										<GripVertical size={13} />
									</span>
								)}
								<details className="library-node-menu">
									<summary
										aria-label={t("Действия: {name}", { name: node.name })}
									>
										<MoreHorizontal size={15} />
									</summary>
									<div className="library-node-menu-popup">
										{(node.type !== "bind"
											? [
													["folder", t("Новая вложенная папка")],
													["bind", t("Новый бинд здесь")],
													["edit", t("Переименовать и настроить")],
													...(node.type === "folder"
														? [["move", t("Переместить папку")]]
														: []),
													["up", t("Выше")],
													["down", t("Ниже")],
													["delete", t("Удалить папку")],
												]
											: [
													["edit", t("Редактировать бинд")],
													["move", t("Переместить бинд")],
													["delete", t("Удалить бинд")],
												]
										).map(([action, label]) => (
											<button
												key={action}
												type="button"
												onClick={(e) => {
													e.currentTarget
														.closest("details")
														?.removeAttribute("open");
													onAction(action as LibraryNodeAction, node);
												}}
											>
												{action === "delete" && node.type === "category"
													? t("Удалить раздел")
													: label}
											</button>
										))}
									</div>
								</details>
							</>
						)}
					</div>
					{open && (
						<ul role="group">
							{items(node.children, level + 1)}
							{node.children.length === 0 && (
								<li
									role="none"
									className="library-tree-empty"
									style={{ paddingLeft: 32 + level * 16 }}
								>
									{t("Пока пусто")}
								</li>
							)}
						</ul>
					)}
				</li>
			);
		});
	}
	return (
		<ul
			className="library-tree"
			// biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: ul with role="tree" is the WAI-ARIA tree pattern.
			role="tree"
			aria-label={t("Дерево общей базы")}
			ref={root}
		>
			{items(nodes)}
		</ul>
	);
}
