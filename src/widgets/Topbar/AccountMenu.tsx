import { Link } from "@tanstack/react-router";
import {
	Bell,
	ChevronDown,
	Keyboard,
	LayoutPanelLeft,
	LogOut,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { AmbientMotionButton } from "@/components/brand/AmbientBackground";
import { AvatarContent } from "@/components/ui";
import { openNotificationCenterEvent } from "@/features/notifications/notification-feed";
import {
	accountIdentity,
	accountSections,
} from "@/features/settings/account-sections";
import { t } from "@/shared/i18n";
import { type Access, can, canAccessPage } from "../../../shared/access.js";

export function AccountMenu({
	email,
	name,
	access,
	onSignOut,
}: {
	email?: string;
	name?: string;
	access?: Access;
	onSignOut: () => Promise<void>;
}) {
	const { name: label, initials, address } = accountIdentity(email, name);
	const [open, setOpen] = useState(false);
	const container = useRef<HTMLDivElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const panelId = useId();
	const close = () => {
		setOpen(false);
		trigger.current?.focus();
	};

	const openTool = (event: Event) => {
		close();
		window.dispatchEvent(event);
	};

	useEffect(() => {
		if (!open) return;
		const dismiss = (event: Event) => {
			if (
				event.target instanceof Node &&
				!container.current?.contains(event.target)
			)
				setOpen(false);
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			setOpen(false);
			trigger.current?.focus();
		};
		document.addEventListener("pointerdown", dismiss);
		document.addEventListener("focusin", dismiss);
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("pointerdown", dismiss);
			document.removeEventListener("focusin", dismiss);
			document.removeEventListener("keydown", onKey);
		};
	}, [open]);

	return (
		<div className="product-account" ref={container}>
			<button
				type="button"
				className="product-account-trigger"
				ref={trigger}
				title={label}
				aria-expanded={open}
				aria-controls={open ? panelId : undefined}
				onClick={() => setOpen((state) => !state)}
			>
				<span className="product-account-avatar" aria-hidden="true">
					<AvatarContent path={access?.avatar_path} initials={initials} />
				</span>
				<span className="product-account-name">{label}</span>
				{/* The visible name starts the accessible name, so voice control
				    users can say what they see (WCAG 2.5.3). */}
				<span className="sr-only">{t(", меню аккаунта")}</span>
				<ChevronDown
					className="product-account-chevron"
					size={14}
					aria-hidden="true"
				/>
			</button>
			{open && (
				<div className="product-account-panel" id={panelId}>
					<div className="product-account-identity">
						<span className="product-account-avatar" aria-hidden="true">
							<AvatarContent path={access?.avatar_path} initials={initials} />
						</span>
						<div className="product-account-user">
							<strong>{label}</strong>
							{address && <span>{address}</span>}
						</div>
					</div>
					<nav
						className="product-account-links"
						aria-label={t("Настройки аккаунта")}
					>
						{accountSections
							.filter(({ hash }) => canAccessPage(access, "/settings", hash))
							.map(({ id, hash, title, icon: Icon }) => (
								<Link
									key={id}
									to="/settings"
									hash={hash}
									onClick={close}
									className="product-account-item"
								>
									<Icon size={16} aria-hidden="true" />{" "}
									{id === "data" ? t("Импорт и экспорт") : title}
								</Link>
							))}
					</nav>
					{can(access, "work") && (
						<div className="product-account-links">
							<button
								type="button"
								className="product-account-item"
								onClick={() =>
									openTool(
										new CustomEvent(openNotificationCenterEvent, {
											detail: { settings: true },
										}),
									)
								}
							>
								<Bell size={16} aria-hidden="true" />{" "}
								{t("Настройки уведомлений")}
							</button>
							<button
								type="button"
								className="product-account-item"
								onClick={() => openTool(new Event("supportos:workspace-view"))}
							>
								<LayoutPanelLeft size={16} aria-hidden="true" />{" "}
								{t("Рабочий вид")}
							</button>
							<button
								type="button"
								className="product-account-item"
								onClick={() => openTool(new Event("supportos:shortcuts"))}
							>
								<Keyboard size={16} aria-hidden="true" /> {t("Горячие клавиши")}
							</button>
							<AmbientMotionButton />
						</div>
					)}
					<button
						type="button"
						className="ui-button ui-button--ghost product-account-signout"
						onClick={() => {
							close();
							void onSignOut();
						}}
					>
						<LogOut size={16} aria-hidden="true" /> {t("Выйти из аккаунта")}
					</button>
				</div>
			)}
		</div>
	);
}
