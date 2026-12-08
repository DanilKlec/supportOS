import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
	Activity,
	ArrowRight,
	ArrowUpRight,
	BarChart3,
	BookOpen,
	Calculator,
	Clock3,
	Gift,
	Headphones,
	LayoutPanelLeft,
	Mail,
	Mailbox,
	MessagesSquare,
	Radio,
	RefreshCw,
	ShieldCheck,
	SlidersHorizontal,
	Ticket,
} from "lucide-react";
import { chatwootService } from "@/services/chatwoot.service";
import { useAuthStore } from "@/store/auth.store";
import { ToolsMenu } from "@/widgets/Topbar/ToolsMenu";
import { canAccessPage } from "../../../shared/access.js";
import { workspaceReferences } from "../spaces/navigation";
import "./dashboard.css";
import { localeTag, t } from "@/shared/i18n";

const [emails, bonuses, calculator] = workspaceReferences;
const sections = [
	{
		title: t("Рабочие разделы"),
		cards: [
			{
				to: "/inbox",
				label: t("Чаты"),
				description: t("Диалоги с игроками и очередь"),
				icon: MessagesSquare,
				tone: "blue",
			},
			{
				to: "/binds",
				label: t("База знаний"),
				description: t("Бинды, папки и избранное"),
				icon: BookOpen,
				tone: "blue",
			},
			{
				to: "/mail",
				label: t("Рабочая почта"),
				description: t("Входящие и ответы с общих ящиков"),
				icon: Mail,
				tone: "green",
			},
			{
				to: "/tickets",
				label: t("Тикеты"),
				description: t("Запросы игроков для команд"),
				icon: Ticket,
				tone: "amber",
			},
		],
	},
	{
		title: t("Справочники и инструменты"),
		cards: [
			{
				...bonuses,
				description: t("Условия акций по проектам"),
				icon: Gift,
				tone: "amber",
			},
			{
				...calculator,
				description: t("Расчёт суммы бонуса"),
				icon: Calculator,
				tone: "blue",
			},
			{
				...emails,
				description: t("Адреса и контакты проектов"),
				icon: Mailbox,
				tone: "green",
			},
		],
	},
	{
		title: t("Команда и управление"),
		cards: [
			{
				to: "/qc",
				label: t("Контроль качества"),
				description: t("Материалы, предложения и проверки"),
				icon: ShieldCheck,
				tone: "blue",
			},
			{
				to: "/team",
				label: t("Активность команды"),
				description: t("Работа операторов и показатели смены"),
				icon: Activity,
				tone: "green",
			},
			{
				to: "/productivity",
				label: t("Продуктивность команды"),
				description: t("Аналитика тикетов по командам и агентам"),
				icon: BarChart3,
				tone: "blue",
			},
			{
				to: "/admin",
				label: t("Администрирование"),
				description: t("Пользователи, права и интеграции"),
				icon: SlidersHorizontal,
				tone: "violet",
			},
		],
	},
] as const;

const counts = new Intl.NumberFormat(localeTag());
const updatedAt = new Intl.DateTimeFormat(localeTag(), {
	hour: "2-digit",
	minute: "2-digit",
});

export function DashboardPage() {
	const user = useAuthStore((state) => state.session?.user);
	const access = user?.access;
	const canOpenChats = canAccessPage(access, "/inbox");
	const summary = useQuery({
		queryKey: ["chatwoot", "dashboard-summary", user?.id],
		queryFn: ({ signal }) => chatwootService.dashboardSummary(signal),
		enabled: canOpenChats,
		staleTime: 30000,
		refetchInterval: 60000,
		refetchIntervalInBackground: false,
		retry: false,
	});
	const metrics = [
		{
			label: t("В обработке"),
			value: summary.data?.handling,
			icon: MessagesSquare,
			tone: "blue",
		},
		{
			label: t("В очереди"),
			value: summary.data?.waiting,
			icon: Clock3,
			tone: "amber",
		},
		{
			label: t("Приём включён"),
			value: summary.data?.accepting,
			icon: Headphones,
			tone: "green",
		},
		{
			label: t("Агенты онлайн"),
			value: summary.data?.online,
			icon: Radio,
			tone: "violet",
		},
	] as const;
	const missing = metrics.filter(({ value }) => value == null).length;
	const summaryStatus = summary.isPending
		? t("Получаем данные")
		: missing === metrics.length
			? t("Сводка недоступна")
			: missing || summary.isError
				? t("Данные обновлены частично")
				: t("Обновлено в {format}", {
						format: updatedAt.format(summary.dataUpdatedAt),
					});

	return (
		<div className="dashboard supportos-scroll">
			<div className="dashboard-inner">
				<header className="dashboard-hero">
					<div className="dashboard-hero-copy">
						<p className="dashboard-eyebrow">
							<LayoutPanelLeft size={16} aria-hidden="true" />{" "}
							{t("Рабочее пространство")}
						</p>
						<h1>{t("Главная")}</h1>
						<p>
							{t("Чаты, материалы и инструменты для работы в одной вкладке.")}
						</p>
						<div className="dashboard-hero-actions">
							{canOpenChats && (
								<Link to="/inbox" className="ui-button ui-button--primary">
									<MessagesSquare size={17} aria-hidden="true" />{" "}
									{t("Открыть чаты")}{" "}
									<ArrowRight
										className="dashboard-hero-arrow"
										size={15}
										aria-hidden="true"
									/>
								</Link>
							)}
						</div>
					</div>
					{canOpenChats && (
						<section
							className="dashboard-summary"
							aria-labelledby="dashboard-summary-heading"
							aria-busy={summary.isFetching}
						>
							<div className="dashboard-summary-heading">
								<div>
									<h2 id="dashboard-summary-heading">{t("Состояние смены")}</h2>
									<output>{summaryStatus}</output>
								</div>
								<button
									type="button"
									className="ui-button ui-button--ghost ui-button--icon"
									aria-label={t("Обновить сводку")}
									title={t("Обновить сводку")}
									disabled={summary.isFetching}
									onClick={() => void summary.refetch()}
								>
									<RefreshCw size={16} aria-hidden="true" />
								</button>
							</div>
							<dl className="dashboard-metrics">
								{metrics.map(({ label, value, icon: Icon, tone }) => (
									<div className="dashboard-metric" key={label}>
										<dt>
											<Icon size={15} data-tone={tone} aria-hidden="true" />{" "}
											{label}
										</dt>
										<dd>{value == null ? "—" : counts.format(value)}</dd>
									</div>
								))}
							</dl>
						</section>
					)}
				</header>
				<section
					className="dashboard-section"
					aria-labelledby="dashboard-help-heading"
				>
					<h2 id="dashboard-help-heading">{t("Справка")}</h2>
					<Link className="dashboard-card dashboard-help-card" to="/manual">
						<span className="dashboard-icon" data-tone="blue">
							<BookOpen size={19} aria-hidden="true" />
						</span>
						<span className="dashboard-help-copy">
							<span className="dashboard-card-title">
								{t("Мануал по работе")}
							</span>
							<span className="dashboard-card-description">
								{t("Рабочие разделы и настройка 2FA")}
							</span>
						</span>
						<ArrowUpRight size={17} aria-hidden="true" />
					</Link>
				</section>
				{sections.map(({ title, cards }) => {
					const visible = cards.filter((card) =>
						canAccessPage(access, card.to, "hash" in card ? card.hash : ""),
					);
					if (!visible.length) return null;
					return (
						<section
							className="dashboard-section"
							key={title}
							aria-label={title}
						>
							<h2>{title}</h2>
							<div className="dashboard-cards" data-count={visible.length}>
								{visible.map(({ icon: Icon, tone, ...card }) => (
									<Link
										className="dashboard-card"
										key={card.label}
										to={card.to}
										hash={"hash" in card ? card.hash : ""}
									>
										<span className="dashboard-icon" data-tone={tone}>
											<Icon size={20} strokeWidth={1.65} aria-hidden="true" />
										</span>
										<ArrowUpRight
											className="dashboard-card-arrow"
											size={17}
											aria-hidden="true"
										/>
										<span className="dashboard-card-title">{card.label}</span>
										<span className="dashboard-card-description">
											{card.description}
										</span>
									</Link>
								))}
							</div>
						</section>
					);
				})}
				<section
					className="dashboard-section"
					aria-label={t("Инструменты пространства")}
				>
					<h2>{t("Инструменты пространства")}</h2>
					<ToolsMenu />
				</section>
			</div>
		</div>
	);
}
