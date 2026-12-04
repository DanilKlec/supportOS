import { Link } from "@tanstack/react-router";
import {
	Archive,
	ArrowUpRight,
	BookOpen,
	ChevronDown,
	LayoutGrid,
	Search,
	ShieldCheck,
	Users,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { spaces, workspaceReferences } from "@/features/spaces/navigation";
import { useAuthStore } from "@/store/auth.store";
import { can, canAccessPage, canAdmin } from "../../../shared/access.js";
import "./workspace-navigation.css";
import { t } from "@/shared/i18n";

const [workspace, content, team] = spaces;
const groups = [
	{
		title: t("Работа"),
		icon: LayoutGrid,
		items: workspace.items.filter(({ to }) => to !== "/"),
	},
	{ title: t("Справочники"), icon: BookOpen, items: workspaceReferences },
	{
		title: t("Контроль качества"),
		icon: ShieldCheck,
		items: content.items,
	},
	{
		title: t("Команда и управление"),
		icon: Users,
		items: [
			...team.items,
			{ label: t("Администрирование"), to: "/admin" as const },
		],
	},
];

export function ToolsMenu() {
	const access = useAuthStore((state) => state.session?.user.access);
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const buttonRef = useRef<HTMLButtonElement>(null);
	const panelRef = useRef<HTMLElement>(null);
	const panelId = useId();

	useEffect(() => {
		if (!open) return;
		const panel = panelRef.current;
		panel?.focus({ preventScroll: true });
		panel?.scrollIntoView?.({ block: "nearest" });
		const dismiss = (event: KeyboardEvent) => {
			const focus = document.activeElement;
			if (event.defaultPrevented || event.key !== "Escape" || !focus) return;
			if (focus !== buttonRef.current && !panelRef.current?.contains(focus))
				return;
			event.preventDefault();
			setOpen(false);
			buttonRef.current?.focus();
		};
		window.addEventListener("keydown", dismiss);
		return () => window.removeEventListener("keydown", dismiss);
	}, [open]);

	const search = query.trim().toLocaleLowerCase("ru");
	const visible = groups
		.map(({ items, ...group }) => ({
			...group,
			items: items.filter((item) => {
				const hash = "hash" in item ? item.hash : "";
				return (
					(item.to !== "/admin" || canAdmin(access)) &&
					canAccessPage(access, item.to, hash) &&
					`${item.label} ${group.title}`
						.toLocaleLowerCase("ru")
						.includes(search)
				);
			}),
		}))
		.filter(({ items }) => items.length);

	return (
		<>
			<div className="dashboard-utilities">
				<Button
					ref={buttonRef}
					variant="secondary"
					type="button"
					aria-expanded={open}
					aria-controls={panelId}
					onClick={() => {
						setQuery("");
						setOpen((value) => !value);
					}}
				>
					<LayoutGrid size={16} aria-hidden="true" /> {t("Меню пространства")}
					<ChevronDown
						size={14}
						aria-hidden="true"
						className="workspace-menu-chevron"
					/>
				</Button>
				{can(access, "binds.read") && (
					<Button
						variant="ghost"
						type="button"
						onClick={() => window.dispatchEvent(new Event("supportos:library"))}
					>
						<BookOpen size={16} aria-hidden="true" /> {t("Рабочая подборка")}
					</Button>
				)}
				{canAccessPage(access, "/archive") && (
					<Link to="/archive">
						<Archive size={16} aria-hidden="true" /> {t("Личный архив")}
					</Link>
				)}
			</div>
			<section
				hidden={!open}
				className="workspace-menu"
				id={panelId}
				ref={panelRef}
				tabIndex={-1}
				aria-labelledby={`${panelId}-title`}
			>
				{open && (
					<>
						<div className="workspace-menu-heading">
							<h3 id={`${panelId}-title`}>{t("Разделы и инструменты")}</h3>
							<label className="workspace-menu-search">
								<Search size={17} aria-hidden="true" />
								<input
									type="search"
									aria-label={t("Поиск разделов и инструментов")}
									value={query}
									onChange={(event) => setQuery(event.target.value)}
									placeholder={t("Найти раздел…")}
								/>
							</label>
						</div>
						{visible.length > 0 ? (
							<nav
								className="workspace-menu-grid"
								aria-label={t("Разделы пространства")}
							>
								{visible.map(({ title, icon: Icon, items }) => (
									<section className="workspace-menu-section" key={title}>
										<h4>
											<Icon size={16} aria-hidden="true" /> {title}
										</h4>
										<ul>
											{items.map((item) => {
												const hash = "hash" in item ? item.hash : "";
												return (
													<li key={item.label}>
														<Link
															to={item.to}
															hash={hash}
															onClick={() => setOpen(false)}
															className="workspace-menu-link"
														>
															{item.label}
															<ArrowUpRight size={14} aria-hidden="true" />
														</Link>
													</li>
												);
											})}
										</ul>
									</section>
								))}
							</nav>
						) : (
							<p className="workspace-menu-empty">{t("Разделы не найдены")}</p>
						)}
					</>
				)}
			</section>
		</>
	);
}
