import { useInfiniteQuery } from "@tanstack/react-query";
import { History, RefreshCw } from "lucide-react";
import { useId } from "react";
import { Badge, Button, Panel } from "@/components/ui";
import {
	type LoginEventType,
	loadLoginHistory,
} from "@/services/login-history.service";
import { useAuthStore } from "@/store/auth.store";
import { can } from "../../../shared/access.js";
import "@/features/settings/account.css";
import { localeTag, t } from "@/shared/i18n";

const eventLabels: Record<LoginEventType, string> = {
	login_approved: t("Вход подтверждён"),
	login_rejected: t("Вход отклонён"),
	password_changed: t("Пароль изменён"),
	sessions_revoked: t("Сессии завершены"),
};
export const deviceLabels = {
	desktop: t("Компьютер"),
	mobile: t("Телефон"),
	tablet: t("Планшет"),
};
const telegramLabels = {
	approved: t("Подтверждено"),
	rejected: t("Отклонено"),
	not_confirmed: t("Не подтверждалось"),
};

export function LoginHistoryPanel({
	userId,
	embedded = false,
}: {
	userId?: string;
	embedded?: boolean;
}) {
	const headingId = useId();
	const identity = useAuthStore((state) => state.session);
	const permitted =
		userId && userId !== identity?.user.id
			? can(identity?.user.access, "users.manage")
			: can(identity?.user.access, "work") ||
				can(identity?.user.access, "users.manage");
	const history = useInfiniteQuery({
		queryKey: [
			"login-history",
			identity?.user.id,
			identity?.sessionId,
			userId ?? identity?.user.id,
		],
		queryFn: ({ pageParam, signal }) =>
			loadLoginHistory(userId, pageParam, signal),
		initialPageParam: undefined as string | undefined,
		getNextPageParam: (last) => last.nextCursor ?? undefined,
		enabled: Boolean(identity?.sessionId && permitted),
		gcTime: 0,
		staleTime: 30_000,
		retry: false,
		refetchOnWindowFocus: "always",
	});
	const Wrapper = embedded ? "section" : Panel;
	const events = history.data?.pages.flatMap((page) => page.events) ?? [];
	return (
		<Wrapper
			className={embedded ? "min-w-0 space-y-3" : "account-card"}
			aria-labelledby={headingId}
		>
			<div className="account-card-header">
				<div className="min-w-0">
					<h3 id={headingId}>{t("История входов")}</h3>
					<p>{t("Входы и важные изменения в вашем аккаунте.")}</p>
				</div>
				<Button
					variant="secondary"
					className="account-icon-button"
					aria-label={t("Обновить историю")}
					title={t("Обновить историю")}
					loading={history.isFetching}
					disabled={!identity?.sessionId || !permitted}
					onClick={() => void history.refetch()}
				>
					<RefreshCw size={15} aria-hidden="true" />
				</Button>
			</div>
			{!permitted ? (
				<p className="text-sm text-muted">
					{t("Нет доступа к истории входов.")}
				</p>
			) : !identity?.sessionId ? (
				<p className="text-sm text-muted">
					{t("Войдите в аккаунт, чтобы увидеть историю входов.")}
				</p>
			) : history.isPending ? (
				<output className="block">{t("Загрузка истории…")}</output>
			) : history.isError ? (
				<p role="alert">{history.error.message}</p>
			) : !events.length ? (
				<p className="text-sm text-muted">
					{t("Событий безопасности пока нет.")}
				</p>
			) : (
				<ul className="account-event-list">
					{events.map((event) => (
						<li key={event.id} className="account-event-row">
							<span className="account-event-icon">
								<History size={16} aria-hidden="true" />
							</span>
							<div className="account-event-content">
								<div className="account-event-title">
									<span className="font-semibold">
										{eventLabels[event.event_type]}
									</span>
									{event.session_id &&
										event.session_id === identity?.sessionId && (
											<Badge>{t("Текущая сессия")}</Badge>
										)}
								</div>
								<div className="account-event-meta">
									<span>
										{[
											event.device ? deviceLabels[event.device] : null,
											event.browser,
											event.os,
										]
											.filter(Boolean)
											.join(" · ") || t("Устройство не указано")}
									</span>
									{event.ip && <span className="font-mono">{event.ip}</span>}
									<span>
										{Number.isNaN(Date.parse(event.created_at))
											? t("Время не указано")
											: new Date(event.created_at).toLocaleString(localeTag())}
									</span>
								</div>
								<details className="account-row-details">
									<summary>{t("Подробности события")}</summary>
									<dl className="account-technical-grid">
										<div className="min-w-0">
											<dt className="text-muted">{t("ID сессии")}</dt>
											<dd className="break-all font-mono">
												{event.session_id || t("Не указано")}
											</dd>
										</div>
										{event.telegram_result && (
											<div>
												<dt className="text-muted">
													{t("Подтверждение Telegram")}
												</dt>
												<dd>{telegramLabels[event.telegram_result]}</dd>
											</div>
										)}
										{event.ip && (
											<div className="min-w-0">
												<dt className="text-muted">{t("IP-адрес")}</dt>
												<dd className="break-all font-mono">{event.ip}</dd>
											</div>
										)}
										{event.source && (
											<div className="min-w-0">
												<dt className="text-muted">{t("Откуда вход")}</dt>
												<dd className="break-all">{event.source}</dd>
											</div>
										)}
										{event.ip_hash && (
											<div className="min-w-0">
												<dt className="text-muted">{t("Отпечаток IP")}</dt>
												<dd className="break-all font-mono">{event.ip_hash}</dd>
											</div>
										)}
									</dl>
								</details>
							</div>
						</li>
					))}
				</ul>
			)}
			{history.hasNextPage && !history.isError && permitted && (
				<div className="ui-actions">
					<Button
						loading={history.isFetchingNextPage}
						disabled={history.isFetching}
						onClick={() => void history.fetchNextPage()}
					>
						{t("Показать ещё")}
					</Button>
				</div>
			)}
		</Wrapper>
	);
}
