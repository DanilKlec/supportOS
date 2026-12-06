import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import {
	Activity,
	ArrowLeft,
	BookMarked,
	KeyRound,
	LayoutGrid,
	Mail,
	MessagesSquare,
	Pencil,
	ShieldCheck,
	Ticket,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { AvatarContent, Button } from "@/components/ui";
import { LoadingState } from "@/components/ui/LoadingState";
import type { Bind } from "@/entities/bind";
import { sharedBindsService } from "@/services/shared-binds.service";
import { formatDate, formatDateTime, t, tv } from "@/shared/i18n";
import { initials } from "@/shared/lib/avatar";
import { useAuthStore } from "@/store/auth.store";
import {
	aiInterfaceEnabled,
	can,
	isAIPermission,
} from "../../../shared/access.js";
import {
	ticketPriorities,
	ticketStatuses,
} from "../../../shared/ticket-types.js";
import { accessApi } from "./access-api";
import { useAccessMutation } from "./access-mutation";
import type {
	Permission,
	ProfileActivity,
	ProfileSection,
	StaffProfile,
} from "./account-types";
import { deviceLabels, LoginHistoryPanel } from "./LoginHistoryPanel";
import { OwnProfileEditor } from "./OwnProfileEditor";
import { permissionGroup, permissionGroupLabels } from "./PermissionsEditor";
import { roleLevel } from "./role-level";
import { UserAccountActions } from "./UserAccountActions";
import { EditUser, InvitationStatus } from "./UserDetails";
import "./employee-dialog.css";
import "./staff-profile.css";

const sectionLabels: Record<ProfileSection, string> = {
	overview: t("Обзор"),
	chats: t("Чаты"),
	mail: t("Почта"),
	tickets: t("Тикеты"),
	activity: t("История"),
	access: t("Роли и права"),
	security: t("Безопасность"),
	binds: t("Личные бинды"),
};
const sectionIcons: Record<ProfileSection, ReactNode> = {
	overview: <LayoutGrid size={15} />,
	chats: <MessagesSquare size={15} />,
	mail: <Mail size={15} />,
	tickets: <Ticket size={15} />,
	activity: <Activity size={15} />,
	access: <KeyRound size={15} />,
	security: <ShieldCheck size={15} />,
	binds: <BookMarked size={15} />,
};

const profileKey = (id: string) => ["accounts", "profile", id] as const;

export function StaffProfilePage({
	userId,
	embedded = false,
}: {
	userId: string;
	/** Inside My account: only the header and the history, no back link or tabs. */
	embedded?: boolean;
}) {
	const routeHash = useRouterState({ select: (s) => s.location.hash });
	const hash = embedded ? "" : routeHash;
	const profile = useQuery({
		queryKey: profileKey(userId),
		queryFn: ({ signal }) =>
			accessApi("profile", undefined, { target: userId }, signal),
		retry: false,
	});
	const sections = profile.data?.viewer.sections ?? [];
	const requested = hash.replace(/^#/, "") as ProfileSection;
	const [section, setSection] = useState<ProfileSection>(
		requested || "overview",
	);
	useEffect(() => {
		if (requested) setSection(requested);
	}, [requested]);
	const active = sections.includes(section) ? section : "overview";
	const manage = can(
		useAuthStore((s) => s.session?.user.access),
		"users.manage",
	);

	const page = (
		<div
			className={
				embedded ? "staff-profile staff-profile--embedded" : "staff-profile"
			}
		>
			{manage && !embedded && (
				<Link to="/admin" hash="users" className="staff-profile-back">
					<ArrowLeft size={14} /> {t("Все сотрудники")}
				</Link>
			)}
			{profile.isPending && <LoadingState message={t("Загружаем профиль…")} />}
			{profile.isError && (
				<div className="staff-profile-card staff-profile-error" role="alert">
					<p>{profile.error.message}</p>
					<Button onClick={() => void profile.refetch()}>
						{t("Повторить")}
					</Button>
				</div>
			)}
			{profile.data && (
				<>
					<ProfileHeader profile={profile.data} />
					{embedded ? (
						<ActivityList items={profile.data.activity} />
					) : (
						<>
							<div
								className="staff-profile-tabs"
								aria-label={t("Разделы профиля")}
								role="tablist"
							>
								{sections.map((id) => (
									<button
										key={id}
										type="button"
										role="tab"
										aria-selected={active === id}
										data-active={active === id || undefined}
										onClick={() => {
											setSection(id);
											if (!embedded)
												window.history.replaceState(null, "", `#${id}`);
										}}
									>
										{sectionIcons[id]}
										{sectionLabels[id]}
									</button>
								))}
							</div>
							<div role="tabpanel" aria-label={sectionLabels[active]}>
								{active === "overview" && (
									<Overview profile={profile.data} onOpen={setSection} />
								)}
								{active === "chats" && <ChatsSection profile={profile.data} />}
								{active === "mail" && <MailSection profile={profile.data} />}
								{active === "tickets" && (
									<TicketsSection profile={profile.data} />
								)}
								{active === "activity" && (
									<ActivityList items={profile.data.activity} />
								)}
								{active === "access" && (
									<AccessSection profile={profile.data} />
								)}
								{active === "security" && (
									<SecuritySection profile={profile.data} />
								)}
								{active === "binds" && <BindsSection userId={userId} />}
							</div>
						</>
					)}
				</>
			)}
		</div>
	);
	// The whole page scrolls, so the scrollbar sits at the window edge.
	return embedded ? (
		page
	) : (
		<div className="supportos-page-scroll min-h-0 w-full flex-1 overflow-auto px-4 py-4 sm:px-6 sm:py-6">
			{page}
		</div>
	);
}

const statusLabel = (status: string) =>
	status === "active"
		? t("Активен")
		: status === "disabled"
			? t("Отключён")
			: t("Ожидает доступа");

function ProfileHeader({ profile }: { profile: StaffProfile }) {
	const { user } = profile;
	const name = user.display_name || user.email.split("@")[0];
	const online = profile.chats?.online;
	const [editing, setEditing] = useState(false);
	return (
		<>
			<header className="staff-profile-card staff-profile-header">
				<div className="staff-profile-avatar" aria-hidden="true">
					<AvatarContent path={user.avatar_path} initials={initials(name)} />
					{online !== undefined && <span data-online={online || undefined} />}
				</div>
				<div className="min-w-0 flex-1">
					<h1>
						{name}
						{profile.viewer.self && (
							<span className="staff-profile-you">{t("Это вы")}</span>
						)}
					</h1>
					<p className="staff-profile-email">{user.email}</p>
					<div className="staff-profile-chips">
						<span className={`employee-status employee-status--${user.status}`}>
							{statusLabel(user.status)}
						</span>
						{profile.roles.map((role) => (
							<span key={role.id} className="staff-profile-chip">
								{role.name}
							</span>
						))}
						{Boolean(
							(profile.overrides?.grant.length ?? 0) +
								(profile.overrides?.deny.length ?? 0),
						) && (
							<span className="staff-profile-chip" data-tone="accent">
								{t("Личные права: {count}", {
									count:
										(profile.overrides?.grant.length ?? 0) +
										(profile.overrides?.deny.length ?? 0),
								})}
							</span>
						)}
					</div>
				</div>
				{profile.viewer.self && user.status === "active" && (
					<Button
						type="button"
						variant="secondary"
						className="staff-profile-edit"
						aria-expanded={editing}
						onClick={() => setEditing((value) => !value)}
					>
						<Pencil size={13} aria-hidden="true" />
						{t("Имя и аватар")}
					</Button>
				)}
				<dl className="staff-profile-meta">
					<div>
						<dt>{t("В команде с")}</dt>
						<dd>{formatDate(user.created_at, { dateStyle: "medium" })}</dd>
					</div>
					{profile.chats?.connected && (
						<div>
							<dt>{t("В чатах")}</dt>
							<dd>
								{profile.chats.online
									? profile.chats.accepting
										? t("Онлайн, принимает чаты")
										: t("Онлайн, не принимает чаты")
									: profile.chats.lastSeen
										? t("Был(а) {value}", {
												value: formatDateTime(profile.chats.lastSeen, {
													dateStyle: "short",
													timeStyle: "short",
												}),
											})
										: t("Не в сети")}
							</dd>
						</div>
					)}
				</dl>
			</header>
			{editing && (
				<OwnProfileEditor
					initials={initials(name)}
					onClose={() => setEditing(false)}
				/>
			)}
		</>
	);
}

function duration(seconds: number | null | undefined) {
	if (seconds == null) return "—";
	if (seconds < 60) return t("{count} с", { count: Math.round(seconds) });
	if (seconds < 3600)
		return t("{count} мин", { count: Math.round(seconds / 60) });
	const hours = Math.floor(seconds / 3600);
	return t("{hours} ч {minutes} мин", {
		hours,
		minutes: Math.round((seconds % 3600) / 60),
	});
}

function SectionCard({
	title,
	action,
	children,
}: {
	title: string;
	action?: ReactNode;
	children: ReactNode;
}) {
	return (
		<section className="staff-profile-card">
			<div className="staff-profile-card-heading">
				<h2>{title}</h2>
				{action}
			</div>
			{children}
		</section>
	);
}

type KpiItem = { label: string; value: ReactNode };

/** One area of work, laid out the same way on every card: the lead figure
 * with its period, the share done as a meter and three supporting figures. */
function KpiCard({
	icon,
	title,
	action,
	value,
	label,
	period,
	items,
	meter,
}: {
	icon: ReactNode;
	title: string;
	action?: ReactNode;
	value: ReactNode;
	label: string;
	period: string;
	items: [KpiItem, KpiItem, KpiItem];
	meter: { label: string; done: number; total: number };
}) {
	const share =
		meter.total > 0 ? Math.round((meter.done / meter.total) * 100) : 0;
	return (
		<section className="staff-kpi">
			<header className="staff-kpi-head">
				<span className="staff-kpi-icon" aria-hidden="true">
					{icon}
				</span>
				<h2>{title}</h2>
				{action}
			</header>
			<div className="staff-kpi-lead">
				<strong>{value ?? "—"}</strong>
				<span>{label}</span>
				<small>{period}</small>
			</div>
			<div className="staff-kpi-meter">
				<div className="staff-kpi-meter-label">
					<span>{meter.label}</span>
					<span>{meter.total > 0 ? `${share}%` : "—"}</span>
				</div>
				<div
					className="staff-kpi-meter-track"
					role="meter"
					aria-label={meter.label}
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={share}
				>
					<span style={{ width: `${share}%` }} />
				</div>
			</div>
			<dl className="staff-kpi-items">
				{items.map((item) => (
					<div key={item.label}>
						<dt>{item.label}</dt>
						<dd>{item.value ?? "—"}</dd>
					</div>
				))}
			</dl>
		</section>
	);
}

/** A card for an area without figures yet, the same size as the others. */
function KpiEmpty({
	icon,
	title,
	text,
}: {
	icon: ReactNode;
	title: string;
	text: string;
}) {
	return (
		<section className="staff-kpi">
			<header className="staff-kpi-head">
				<span className="staff-kpi-icon" aria-hidden="true">
					{icon}
				</span>
				<h2>{title}</h2>
			</header>
			<p className="staff-kpi-empty">{text}</p>
		</section>
	);
}

type KpiProps = Omit<Parameters<typeof KpiCard>[0], "action">;

const month = () => t("за 30 дней");

/** The same figures for an area, wherever the profile shows them. */
function chatsKpi(
	report: NonNullable<NonNullable<StaffProfile["chats"]>["report"]>,
): KpiProps {
	return {
		icon: sectionIcons.chats,
		title: t("Чаты"),
		value: report.conversations,
		label: t("диалогов"),
		period: month(),
		meter: {
			label: t("Решено из диалогов"),
			done: report.resolved ?? 0,
			total: report.conversations ?? 0,
		},
		items: [
			{ label: t("Решено"), value: report.resolved },
			{ label: t("Первый ответ"), value: duration(report.firstResponse) },
			{ label: t("Время решения"), value: duration(report.resolution) },
		],
	};
}

function mailKpi(mail: NonNullable<StaffProfile["mail"]>): KpiProps {
	return {
		icon: sectionIcons.mail,
		title: t("Почта"),
		value: mail.sent30,
		label: t("отправлено писем"),
		period: t("за 30 дней · всего {count}", { count: mail.sent }),
		meter: {
			label: t("Закрыто из назначенных"),
			done: mail.closed,
			total: mail.open + mail.pending + mail.closed,
		},
		items: [
			{ label: t("Открытые"), value: mail.open },
			{ label: t("Ждут ответа"), value: mail.pending },
			{ label: t("Закрыто"), value: mail.closed },
		],
	};
}

function ticketsKpi(tickets: NonNullable<StaffProfile["tickets"]>): KpiProps {
	return {
		icon: sectionIcons.tickets,
		title: t("Тикеты"),
		value: tickets.resolved30,
		label: t("решено тикетов"),
		period: t("за 30 дней · всего {count}", { count: tickets.resolved }),
		meter: {
			label: t("Решено из назначенных"),
			done: tickets.resolved,
			total: tickets.active + tickets.resolved,
		},
		items: [
			{ label: t("В работе"), value: tickets.active },
			{ label: t("Решено"), value: tickets.resolved },
			{ label: t("Создано"), value: tickets.created },
		],
	};
}

function bindsKpi(binds: NonNullable<StaffProfile["binds"]>): KpiProps {
	return {
		icon: sectionIcons.binds,
		title: t("Бинды и материалы"),
		value: binds.personal,
		label: t("личных биндов"),
		period: t("за всё время"),
		meter: {
			label: t("Поделился из личных"),
			done: Math.min(binds.shared, binds.personal),
			total: binds.personal,
		},
		items: [
			{ label: t("Личные"), value: binds.personal },
			{ label: t("Предложения"), value: binds.proposals },
			{ label: t("Поделился"), value: binds.shared },
		],
	};
}

function chatsEmpty(chats: NonNullable<StaffProfile["chats"]>) {
	return (
		<KpiEmpty
			icon={sectionIcons.chats}
			title={t("Чаты")}
			text={
				chats.connected
					? t("Отчёт Chatwoot сейчас недоступен.")
					: t("Сотрудник не подключён к чатам.")
			}
		/>
	);
}

function Overview({
	profile,
	onOpen,
}: {
	profile: StaffProfile;
	onOpen: (section: ProfileSection) => void;
}) {
	const more = (section: ProfileSection) =>
		profile.viewer.sections.includes(section) ? (
			<button
				type="button"
				className="staff-profile-link"
				onClick={() => onOpen(section)}
			>
				{t("Подробнее")}
			</button>
		) : null;
	const { chats, mail, tickets, binds } = profile;
	return (
		<div className="staff-kpis">
			{chats &&
				(chats.connected && chats.report ? (
					<KpiCard {...chatsKpi(chats.report)} action={more("chats")} />
				) : (
					chatsEmpty(chats)
				))}
			{mail && <KpiCard {...mailKpi(mail)} action={more("mail")} />}
			{tickets && <KpiCard {...ticketsKpi(tickets)} action={more("tickets")} />}
			{binds && <KpiCard {...bindsKpi(binds)} />}
		</div>
	);
}

function ChatsSection({ profile }: { profile: StaffProfile }) {
	const chats = profile.chats;
	if (!chats) return null;
	const report = chats.connected ? chats.report : null;
	return (
		<div className="staff-kpis">
			{report ? <KpiCard {...chatsKpi(report)} /> : chatsEmpty(chats)}
			{report && (
				<KpiCard
					icon={sectionIcons.chats}
					title={t("Скорость ответа")}
					value={duration(report.reply)}
					label={t("в среднем на ответ")}
					period={month()}
					meter={{
						label: t("Решено из диалогов"),
						done: report.resolved ?? 0,
						total: report.conversations ?? 0,
					}}
					items={[
						{ label: t("Первый ответ"), value: duration(report.firstResponse) },
						{ label: t("Время решения"), value: duration(report.resolution) },
						{ label: t("Заметки наставника"), value: chats.notes ?? "—" },
					]}
				/>
			)}
		</div>
	);
}

function MailSection({ profile }: { profile: StaffProfile }) {
	const mail = profile.mail;
	const all = can(
		useAuthStore((s) => s.session?.user.access),
		"mail.manage",
	);
	if (!mail) return null;
	return (
		<div className="staff-profile-grid">
			<div className="staff-kpi-stack">
				<KpiCard {...mailKpi(mail)} />
				{!all && (
					<p className="staff-profile-note">
						{t("Учитываются только ящики, к которым есть доступ у вас.")}
					</p>
				)}
			</div>
			<SectionCard title={t("Почтовые ящики")}>
				{mail.mailboxes.length ? (
					<table className="staff-profile-table staff-profile-table--cards">
						<thead>
							<tr>
								<th scope="col">{t("Ящик")}</th>
								<th scope="col">{t("Доступ")}</th>
								<th scope="col">{t("Отправлено")}</th>
								<th scope="col">{t("Взято в работу")}</th>
							</tr>
						</thead>
						<tbody>
							{mail.mailboxes.map((box) => (
								<tr key={box.id}>
									<td>
										<span className="block break-all">{box.address}</span>
										{box.department && (
											<small className="text-xs text-muted">
												{box.department}
											</small>
										)}
									</td>
									<td data-label={t("Доступ")}>
										{box.access ? t("Есть") : t("Нет")}
									</td>
									<td data-label={t("Отправлено")}>{box.sent}</td>
									<td data-label={t("Взято в работу")}>{box.assigned}</td>
								</tr>
							))}
						</tbody>
					</table>
				) : (
					<p className="staff-profile-empty">
						{t("Нет общих с вами почтовых ящиков.")}
					</p>
				)}
			</SectionCard>
		</div>
	);
}

function TicketsSection({ profile }: { profile: StaffProfile }) {
	const tickets = profile.tickets;
	if (!tickets) return null;
	return (
		<div className="staff-profile-grid">
			<KpiCard {...ticketsKpi(tickets)} />
			<SectionCard
				title={t("Последние тикеты")}
				action={
					<Link to="/tickets" className="staff-profile-link">
						{t("Все тикеты")}
					</Link>
				}
			>
				{tickets.recent.length ? (
					<ul className="staff-profile-list">
						{tickets.recent.map((ticket) => (
							<li key={ticket.id}>
								<span className="staff-profile-list-main">
									<strong>
										T-{ticket.number} · {ticket.title}
									</strong>
									<small>
										{ticket.relation === "assignee"
											? t("Исполнитель")
											: t("Автор")}
										{" · "}
										{tv(
											ticketPriorities[
												ticket.priority as keyof typeof ticketPriorities
											],
										) ?? ticket.priority}
										{" · "}
										{formatDateTime(ticket.updated_at, {
											dateStyle: "short",
											timeStyle: "short",
										})}
									</small>
								</span>
								<span className="ticket-chip" data-status={ticket.status}>
									{tv(
										ticketStatuses[
											ticket.status as keyof typeof ticketStatuses
										],
									) ?? ticket.status}
								</span>
							</li>
						))}
					</ul>
				) : (
					<p className="staff-profile-empty">
						{t("Тикетов, которые видите вы, нет.")}
					</p>
				)}
			</SectionCard>
		</div>
	);
}

const accessActions: Record<string, string> = {
	"user.update": t("Изменение доступа"),
	"user.create": t("Создан аккаунт"),
	"user.password": t("Пароль изменён администратором"),
	"user.password.requested": t("Запрошена смена пароля"),
	"user.delete": t("Аккаунт удалён"),
	"user.delete.requested": t("Запрошено удаление аккаунта"),
	"user.mfa.reset": t("2FA отключена администратором"),
	"user.mfa.reset.requested": t("Запрошено отключение 2FA"),
	"user.sessions.revoke": t("Сессии завершены администратором"),
	"user.sessions.revoke.requested": t("Запрошено завершение сессий"),
	"role.save": t("Сохранение роли"),
	"role.delete": t("Удаление роли"),
	"content.publish": t("Опубликован общий справочник"),
	"content.binds_import": t("Импорт общих биндов"),
	"session.logout": t("Выход из сессии"),
	"session.logout.requested": t("Запрошен выход из сессии"),
	"password.change": t("Сменил(а) свой пароль"),
	"sessions.revoke_others": t("Завершил(а) другие свои сессии"),
	"sessions.revoke_others.requested": t("Запрошено завершение других сессий"),
	"library.bind.transfer": t("Передача бинда"),
	"bind.save": t("Сохранение бинда"),
	"bind.reset": t("Сброс бинда"),
	"bind.proposal.reject": t("Отклонено предложение бинда"),
	"telegram.link.approve": t("Подключён Telegram"),
	"profile.update": t("Изменил(а) своё имя или аватар"),
};
const ticketActions: Record<string, string> = {
	created: t("Создал(а) тикет"),
	status: t("Сменил(а) статус тикета"),
	assignee: t("Назначение по тикету"),
	priority: t("Сменил(а) приоритет тикета"),
	comment: t("Комментарий к тикету"),
};
const mailActions: Record<string, string> = {
	open: t("Взял(а) письмо в работу"),
	pending: t("Отметил(а) письмо: ждём ответа"),
	closed: t("Закрыл(а) письмо"),
};
const loginActions: Record<string, string> = {
	login_approved: t("Вход подтверждён"),
	login_rejected: t("Вход отклонён"),
	password_changed: t("Пароль изменён"),
	sessions_revoked: t("Сессии завершены"),
};

function describe(item: ProfileActivity) {
	const detail = item.detail as Record<
		string,
		string | number | boolean | null
	>;
	if (item.kind === "ticket")
		return {
			title: ticketActions[item.action] ?? item.action,
			detail: `T-${detail.number} · ${detail.title ?? ""}`,
		};
	if (item.kind === "mail")
		return {
			title: mailActions[item.action] ?? item.action,
			detail: String(detail.mailbox ?? ""),
		};
	if (item.kind === "login") {
		const device = deviceLabels[detail.device as keyof typeof deviceLabels];
		const client = [device, detail.browser, detail.os]
			.filter(Boolean)
			.join(" · ");
		const admin = detail.ip != null || detail.source != null;
		return {
			title: loginActions[item.action] ?? item.action,
			detail: admin ? "" : client,
			// Administrators see where a sign-in came from, one fact per column.
			columns: admin
				? [
						{ label: t("Устройство"), value: client || "—" },
						{ label: t("IP-адрес"), value: String(detail.ip ?? "—") },
						{ label: t("Откуда вход"), value: String(detail.source ?? "—") },
					]
				: undefined,
		};
	}
	return {
		title: accessActions[item.action] ?? item.action,
		detail: detail.self
			? t("Выполнил(а): {name}", { name: String(detail.actor ?? "—") })
			: String(detail.target ?? ""),
	};
}

const activityIcons: Record<ProfileActivity["kind"], ReactNode> = {
	ticket: <Ticket size={14} />,
	mail: <Mail size={14} />,
	access: <KeyRound size={14} />,
	login: <ShieldCheck size={14} />,
};

const HISTORY_PAGE = 10;

function ActivityList({ items }: { items: ProfileActivity[] }) {
	const [page, setPage] = useState(0);
	const pages = Math.max(1, Math.ceil(items.length / HISTORY_PAGE));
	const current = Math.min(page, pages - 1);
	const shown = items.slice(
		current * HISTORY_PAGE,
		(current + 1) * HISTORY_PAGE,
	);
	const list = items.length ? (
		<ol className="staff-profile-timeline">
			{shown.map((item) => {
				const text = describe(item);
				return (
					<li
						key={`${item.kind}-${item.at}-${item.action}-${JSON.stringify(item.detail)}`}
						data-kind={item.kind}
					>
						<span className="staff-profile-timeline-icon" aria-hidden="true">
							{activityIcons[item.kind]}
						</span>
						<div className="staff-profile-list-main">
							<strong>{text.title}</strong>
							{text.detail && <small>{text.detail}</small>}
							{"columns" in text && text.columns && (
								<dl className="staff-profile-login-cols">
									{text.columns.map((column) => (
										<div key={column.label}>
											<dt>{column.label}</dt>
											<dd>{column.value}</dd>
										</div>
									))}
								</dl>
							)}
						</div>
						<time dateTime={item.at}>
							{formatDateTime(item.at, {
								dateStyle: "short",
								timeStyle: "short",
							})}
						</time>
					</li>
				);
			})}
		</ol>
	) : (
		<p className="staff-profile-empty">{t("Действий пока нет.")}</p>
	);
	return (
		<SectionCard title={t("История")}>
			{list}
			{pages > 1 && (
				<nav className="staff-profile-pager" aria-label={t("Страницы истории")}>
					<Button
						size="small"
						disabled={current === 0}
						onClick={() => setPage(current - 1)}
					>
						{t("Назад")}
					</Button>
					<span>{t("{page} из {pages}", { page: current + 1, pages })}</span>
					<Button
						size="small"
						disabled={current >= pages - 1}
						onClick={() => setPage(current + 1)}
					>
						{t("Дальше")}
					</Button>
				</nav>
			)}
		</SectionCard>
	);
}

function useCatalog(enabled: boolean) {
	return useQuery({
		queryKey: ["accounts", "catalog"],
		queryFn: ({ signal }) => accessApi("catalog", undefined, {}, signal),
		enabled,
		staleTime: 30_000,
	});
}

function AccessSection({ profile }: { profile: StaffProfile }) {
	const identity = useAuthStore((s) => s.session?.user);
	const access = identity?.access;
	const client = useQueryClient();
	const canCatalog = can(access, "users.manage") || can(access, "roles.manage");
	const catalog = useCatalog(canCatalog);
	const roles = catalog.data?.roles ?? [];
	const permissions = catalog.data?.permissions ?? [];
	const owner = access?.roles.some((r) => r.id === "creator") ?? false;
	const overrides = profile.overrides ?? { grant: [], deny: [] };
	const user = profile.user;
	const { busy, error, notice, mutate, dialogs } = useAccessMutation({
		roles,
		permissions,
		subject: { user: { ...user, overrides } },
		onDone: () => {
			void client.invalidateQueries({ queryKey: profileKey(user.id) });
		},
	});
	// A Creator edits every account, other Creators and their own included;
	// everyone else edits only staff whose highest role is below their own.
	const ownLevel = roleLevel(roles, access?.roles);
	const below = roleLevel(roles, user.roles) < ownLevel;
	const covered = (profile.permissions ?? []).every((p) =>
		access?.permissions.includes(p),
	);
	const editable =
		profile.viewer.manage &&
		(owner ||
			(!profile.viewer.self &&
				!user.roles.includes("creator") &&
				below &&
				covered));
	const assignable = roles.filter(
		(r) =>
			owner ||
			(r.id !== "creator" &&
				(r.level ?? 0) < ownLevel &&
				r.permissions.every((p) => access?.permissions.includes(p))),
	);
	const visible = (
		aiInterfaceEnabled()
			? permissions
			: permissions.filter((p) => !isAIPermission(p.id))
	).filter((p) => p.id !== "monitor.write");
	const editablePermissions = visible.filter(
		(p) => !p.creator_only && (owner || access?.permissions.includes(p.id)),
	);
	const protection = owner
		? ""
		: profile.viewer.self
			? t(
					"Свои роли и права изменить нельзя. Пароль, 2FA и сессии — в личном кабинете.",
				)
			: user.roles.includes("creator")
				? t("Аккаунт Creator защищён от изменений другими пользователями.")
				: profile.viewer.manage && !editable
					? below
						? t(
								"Для изменения этого аккаунта нужны права не ниже прав сотрудника.",
							)
						: t("Изменять можно только сотрудников с ролью ниже вашей.")
					: "";

	if (editable && catalog.isPending)
		return <LoadingState message={t("Загрузка…")} />;
	return (
		<div className="staff-profile-access">
			{dialogs}
			{protection && <p className="employee-info">{protection}</p>}
			{error && (
				<p role="alert" className="text-red-400">
					{error}
				</p>
			)}
			{notice && <output className="staff-profile-notice">{notice}</output>}
			{editable ? (
				<EditUser
					key={`${user.id}-${user.version}`}
					user={user}
					roles={assignable.concat(
						roles.filter(
							(r) =>
								user.roles.includes(r.id) &&
								!assignable.some((a) => a.id === r.id),
						),
					)}
					permissions={permissions}
					editablePermissions={editablePermissions}
					overrides={overrides}
					busy={busy}
					self={profile.viewer.self}
					onSave={mutate}
				/>
			) : (
				<ReadOnlyAccess
					profile={profile}
					permissions={permissions.length ? permissions : undefined}
				/>
			)}
		</div>
	);
}

function ReadOnlyAccess({
	profile,
	permissions,
}: {
	profile: StaffProfile;
	permissions?: Permission[];
}) {
	const effective = profile.permissions ?? [];
	const name = (id: string) =>
		permissions?.find((p) => p.id === id)?.name ?? id;
	const groups = effective
		.filter((id) => aiInterfaceEnabled() || !isAIPermission(id))
		.reduce<Record<string, string[]>>((all, id) => {
			const key = permissionGroup(id);
			all[key] ??= [];
			all[key].push(id);
			return all;
		}, {});
	return (
		<div className="staff-profile-grid">
			<SectionCard title={t("Роли")}>
				<div className="staff-profile-chips">
					{profile.roles.length ? (
						profile.roles.map((role) => (
							<span key={role.id} className="staff-profile-chip">
								{role.name}
							</span>
						))
					) : (
						<span className="text-muted">{t("Без роли")}</span>
					)}
				</div>
			</SectionCard>
			<SectionCard
				title={t("Доступно сейчас · {count}", { count: effective.length })}
			>
				{Object.entries(groups).map(([group, ids]) => (
					<div key={group} className="staff-profile-permission-group">
						<h3>{permissionGroupLabels[group] ?? group}</h3>
						<div className="staff-profile-chips">
							{ids.map((id) => (
								<span
									key={id}
									className="staff-profile-chip"
									data-tone={
										profile.overrides?.grant.includes(id) ? "accent" : undefined
									}
								>
									{name(id)}
								</span>
							))}
						</div>
					</div>
				))}
				{Boolean(profile.overrides?.deny.length) && (
					<div className="staff-profile-permission-group">
						<h3>{t("Запрещено индивидуально")}</h3>
						<div className="staff-profile-chips">
							{profile.overrides?.deny.map((id) => (
								<span
									key={id}
									className="staff-profile-chip"
									data-tone="danger"
								>
									{name(id)}
								</span>
							))}
						</div>
					</div>
				)}
			</SectionCard>
		</div>
	);
}

function SecuritySection({ profile }: { profile: StaffProfile }) {
	const client = useQueryClient();
	const identity = useAuthStore((s) => s.session?.user);
	const access = identity?.access;
	const owner = access?.roles.some((r) => r.id === "creator") ?? false;
	const user = profile.user;
	const catalog = useCatalog(true);
	const roles = catalog.data?.roles ?? [];
	const { error, notice, mutate, dialogs } = useAccessMutation({
		roles,
		permissions: catalog.data?.permissions ?? [],
		subject: { user: { ...user, overrides: profile.overrides } },
		onDone: (action) => {
			if (action === "user.delete") window.location.assign("/admin#users");
			else void client.invalidateQueries({ queryKey: profileKey(user.id) });
		},
	});
	const disabled =
		!owner &&
		(user.roles.includes("creator") ||
			roleLevel(roles, user.roles) >= roleLevel(roles, access?.roles) ||
			(profile.permissions ?? []).some(
				(p) => !access?.permissions.includes(p),
			));
	return (
		<div className="staff-profile-grid">
			{dialogs}
			{error && (
				<p role="alert" className="text-red-400">
					{error}
				</p>
			)}
			{notice && <output className="staff-profile-notice">{notice}</output>}
			<section className="staff-profile-card">
				{disabled && (
					<p className="employee-info mb-4">
						{t(
							"Для изменения этого аккаунта нужны права не ниже прав сотрудника.",
						)}
					</p>
				)}
				{!disabled && <InvitationStatus user={user} onSave={mutate} />}
				<UserAccountActions user={user} disabled={disabled} onSave={mutate} />
			</section>
			<section className="staff-profile-card">
				<LoginHistoryPanel userId={user.id} embedded />
			</section>
		</div>
	);
}

function BindsSection({ userId }: { userId: string }) {
	const binds = useQuery<Bind[]>({
		queryKey: ["accounts", "profile-binds", userId],
		queryFn: () => sharedBindsService.personal(userId),
	});
	return (
		<SectionCard title={t("Личные бинды")}>
			{binds.isPending && <LoadingState message={t("Загрузка…")} />}
			{binds.isError && <p role="alert">{binds.error.message}</p>}
			{binds.data &&
				(binds.data.length ? (
					<div className="space-y-2">
						{binds.data.map((bind) => (
							<details
								key={bind.id}
								className="rounded-lg border border-border p-3"
							>
								<summary>{bind.translations[0]?.title || bind.slug}</summary>
								<p className="whitespace-pre-wrap text-sm">
									{bind.translations[0]?.content}
								</p>
							</details>
						))}
					</div>
				) : (
					<p className="staff-profile-empty">{t("Личных биндов нет.")}</p>
				))}
		</SectionCard>
	);
}
