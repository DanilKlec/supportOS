import { useQuery } from "@tanstack/react-query";
import {
	AlertTriangle,
	ArrowDownLeft,
	ArrowUpRight,
	BadgeCheck,
	ChevronDown,
	ExternalLink,
	Landmark,
} from "lucide-react";
import { useState } from "react";
import { shortTime } from "@/features/zammad/ticket-format";
import {
	type BackofficePlayer,
	playersService,
} from "@/services/players.service";
import { formatNumber, t, tv } from "@/shared/i18n";
import "./players.css";

const kycLabel: Record<NonNullable<BackofficePlayer["kyc"]>, string> = {
	verified: "Верифицирован",
	pending: "На проверке",
	rejected: "Отклонён",
	not_started: "Не начат",
};

function amount(value: number | null, currency: string | null) {
	if (value === null) return "—";
	const text = formatNumber(value, { maximumFractionDigits: 2 });
	return currency ? `${text} ${currency}` : text;
}

/**
 * The player as the back office sees them: balance, deposits, withdrawals waiting, bonuses
 * with their wager, verification and flags. Shown beside a ticket, a letter or a chat, so
 * support does not switch to the back office for the usual questions.
 */
export function BackofficeCard({
	email,
	login,
	project,
}: {
	email?: string | null;
	login?: string | null;
	project?: string | null;
}) {
	const [open, setOpen] = useState(false);
	const query = {
		email: email?.includes("@") ? email.trim().toLowerCase() : "",
		login: login?.trim() ?? "",
		project: project?.trim() ?? "",
	};
	const found = useQuery({
		queryKey: ["players", query.email, query.login, query.project],
		queryFn: ({ signal }) => playersService.find(query, signal),
		enabled: Boolean(query.email || query.login),
		staleTime: 60_000,
		retry: false,
	});
	if (!query.email && !query.login) return null;
	const player = found.data?.player;
	const demo = found.data?.source === "demo";
	return (
		<section className="bo-card" aria-label={t("Бэк-офис")}>
			<header>
				<h4>
					<Landmark size={14} aria-hidden="true" />
					{t("Бэк-офис")}
				</h4>
				{demo && (
					<span
						className="bo-demo"
						title={t(
							"Бэк-офис не подключён: показаны примерные данные. Подключение описано в docs/backoffice.md.",
						)}
					>
						{t("Демо")}
					</span>
				)}
				{found.data?.link && (
					<a
						className="bo-link"
						href={found.data.link}
						target="_blank"
						rel="noreferrer"
					>
						{t("Открыть")}
						<ExternalLink size={12} aria-hidden="true" />
					</a>
				)}
			</header>
			{found.isPending && <p className="ticket-muted">{t("Загрузка…")}</p>}
			{found.isError && (
				<p className="ticket-muted">
					{found.error instanceof Error
						? found.error.message
						: t("Не удалось получить данные игрока.")}
				</p>
			)}
			{found.isSuccess && !player && (
				<p className="ticket-muted">{t("Игрок не найден в бэк-офисе.")}</p>
			)}
			{player && (
				<>
					<div className="bo-tags">
						{player.kyc && (
							<span className="bo-chip" data-kyc={player.kyc}>
								<BadgeCheck size={12} aria-hidden="true" />
								KYC: {t(kycLabel[player.kyc])}
							</span>
						)}
						{player.vipLevel && (
							<span className="bo-chip">VIP {player.vipLevel}</span>
						)}
						{player.flags.map((flag) => (
							<span className="bo-chip" data-flag="true" key={flag}>
								<AlertTriangle size={12} aria-hidden="true" />
								{tv(flag)}
							</span>
						))}
					</div>
					<dl className="bo-figures">
						<div>
							<dt>{t("Баланс")}</dt>
							<dd>{amount(player.balance.real, player.currency)}</dd>
						</div>
						<div>
							<dt>{t("Бонусный")}</dt>
							<dd>{amount(player.balance.bonus, player.currency)}</dd>
						</div>
						<div>
							<dt>
								{t("Депозиты")}
								{player.deposits.count !== null &&
									` · ${player.deposits.count}`}
							</dt>
							<dd>{amount(player.deposits.total, player.currency)}</dd>
						</div>
						<div data-alert={Boolean(player.withdrawals.pending) || undefined}>
							<dt>{t("Вывод ждёт")}</dt>
							<dd>
								{player.withdrawals.pending
									? amount(player.withdrawals.pending, player.currency)
									: t("нет")}
							</dd>
						</div>
					</dl>
					{player.bonuses.map((bonus) => {
						const share =
							bonus.wager && bonus.wagered !== null
								? Math.min(1, bonus.wagered / bonus.wager)
								: null;
						return (
							<div className="bo-bonus" key={bonus.name}>
								<div>
									<strong>{tv(bonus.name)}</strong>
									{bonus.expiresAt && (
										<span className="ticket-muted">
											{t("до {when}", { when: shortTime(bonus.expiresAt) })}
										</span>
									)}
								</div>
								{share !== null && (
									<>
										<progress value={share} max={1} />
										<span className="ticket-muted">
											{t("Отыграно {done} из {total}", {
												done: amount(bonus.wagered, player.currency),
												total: amount(bonus.wager, player.currency),
											})}
										</span>
									</>
								)}
							</div>
						);
					})}
					{player.payments.length > 0 && (
						<div className="bo-payments">
							<button
								type="button"
								aria-expanded={open}
								onClick={() => setOpen((value) => !value)}
							>
								{t("Последние платежи")}
								<ChevronDown size={13} aria-hidden="true" />
							</button>
							{open && (
								<ul>
									{player.payments.map((payment) => (
										<li
											key={`${payment.kind}-${payment.at}-${payment.amount}-${payment.method}-${payment.status}`}
										>
											{payment.kind === "deposit" ? (
												<ArrowDownLeft size={13} aria-label={t("Депозит")} />
											) : (
												<ArrowUpRight size={13} aria-label={t("Вывод")} />
											)}
											<span className="bo-amount">
												{amount(payment.amount, player.currency)}
											</span>
											<span className="ticket-muted bo-meta">
												{[payment.method, tv(payment.status)]
													.filter(Boolean)
													.join(" · ")}
											</span>
											{payment.at && (
												<span className="ticket-muted bo-when">
													{shortTime(payment.at)}
												</span>
											)}
										</li>
									))}
								</ul>
							)}
						</div>
					)}
				</>
			)}
		</section>
	);
}
