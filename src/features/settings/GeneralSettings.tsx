import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Check, LogIn, Palette, ShieldCheck } from "lucide-react";
import { lazy, Suspense } from "react";
import { AvatarContent, LoadingState } from "@/components/ui";
import { t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { can } from "../../../shared/access.js";
import { accountIdentity } from "./account-sections";

const StaffProfilePage = lazy(() =>
	import("@/features/accounts/StaffProfilePage").then((module) => ({
		default: module.StaffProfilePage,
	})),
);

export function GeneralSettings() {
	const configured = useAuthStore((state) => state.configured);
	const session = useAuthStore((state) => state.session);
	const identity = accountIdentity(
		session?.user.email,
		session?.user.access?.display_name,
	);
	if (!session)
		return (
			<section className="account-card">
				<h3>{t("Ваш аккаунт")}</h3>
				<p className="mt-2 text-sm text-muted">
					{configured
						? t(
								"Подключение к серверу настроено. Войдите в аккаунт, чтобы загрузить рабочие данные.",
							)
						: t(
								"Подключение к серверу не настроено. Рабочие данные недоступны.",
							)}
				</p>
				{configured && (
					<Link
						to="/login"
						className="ui-button mt-4 inline-flex items-center gap-2"
					>
						<LogIn size={16} />
						{t("Войти")}
					</Link>
				)}
			</section>
		);
	const active = session.user.access?.status === "active";
	// One profile page for everyone: the same employee profile as in the admin
	// panel, with the blocks this user's permissions allow. Accounts without
	// access yet keep the short card.
	const profile =
		active &&
		(can(session.user.access, "work") ||
			can(session.user.access, "users.manage"));
	// Under the profile, and only once it has loaded: shown under the loader
	// they would jump down when the profile appears.
	const shortcuts = (
		<div className="account-shortcuts">
			<Link to="/settings" hash="security" className="account-shortcut">
				<span
					className={`account-shortcut-icon ${session.mfaEnabled ? "account-shortcut-icon--success" : ""}`}
				>
					<ShieldCheck size={20} />
				</span>
				<span>
					<strong>{t("Защита аккаунта")}</strong>
					<small>
						{session.mfaEnabled
							? t("Двухфакторная защита включена")
							: t("Подключите двухфакторную защиту")}
					</small>
				</span>
				<ArrowUpRight size={17} aria-hidden="true" />
			</Link>
			<Link to="/settings" hash="appearance" className="account-shortcut">
				<span className="account-shortcut-icon">
					<Palette size={20} />
				</span>
				<span>
					<strong>{t("Ваш интерфейс")}</strong>
					<small>{t("Тема, язык и удобный вид приложения")}</small>
				</span>
				<ArrowUpRight size={17} aria-hidden="true" />
			</Link>
		</div>
	);
	return (
		<>
			{!profile && (
				<>
					<section className="account-card account-profile-card">
						<div className="account-profile-identity">
							<div
								className="account-avatar account-avatar--large"
								aria-hidden="true"
							>
								<AvatarContent
									path={session.user.access?.avatar_path}
									initials={identity.initials}
								/>
							</div>
							<div className="min-w-0">
								<h3>{identity.name}</h3>
								<p>
									{session.user.access?.roles
										.map((role) => role.name)
										.join(" · ") || t("Роли ещё не назначены")}
								</p>
							</div>
							<span
								className={`account-status ${active ? "account-status--success" : ""}`}
							>
								<span />
								{active
									? t("Аккаунт активен")
									: session.user.access?.status === "disabled"
										? t("Доступ отключён")
										: t("Ожидает доступа")}
							</span>
						</div>
						<dl className="account-profile-fields">
							<div>
								<dt>{t("Имя в команде")}</dt>
								<dd>{identity.name}</dd>
							</div>
							<div>
								<dt>{identity.addressLabel}</dt>
								<dd className="break-all">
									{identity.address || t("Не указана")}
								</dd>
							</div>
						</dl>
						<div className="account-profile-roles">
							<span>{t("Роли и доступ")}</span>
							<div>
								{session.user.access?.roles.length ? (
									session.user.access.roles.map((role) => (
										<span className="account-role" key={role.id}>
											<Check size={12} aria-hidden="true" />
											{role.name}
										</span>
									))
								) : (
									<span className="text-sm text-muted">
										{t("Назначит администратор")}
									</span>
								)}
							</div>
						</div>
						<p className="account-card-note">
							{t("Рабочую почту и роли меняет администратор команды.")}
						</p>
					</section>
				</>
			)}
			{profile && (
				<Suspense fallback={<LoadingState message={t("Загружаем профиль…")} />}>
					<StaffProfilePage
						userId={session.user.id}
						embedded
						footer={shortcuts}
					/>
				</Suspense>
			)}
			{!profile && shortcuts}
		</>
	);
}
