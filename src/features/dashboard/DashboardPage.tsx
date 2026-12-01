import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
	Activity,
	Archive,
	ArrowRight,
	ArrowUpRight,
	BookOpen,
	Calculator,
	Clock3,
	Database,
	Gift,
	Headphones,
	Keyboard,
	LayoutPanelLeft,
	Mail,
	Mailbox,
	MessagesSquare,
	Palette,
	Radio,
	RefreshCw,
	ShieldCheck,
	SlidersHorizontal,
	UserRound,
} from "lucide-react";
import { chatwootService } from "@/services/chatwoot.service";
import { useAuthStore } from "@/store/auth.store";
import { can, canAccessPage } from "../../../shared/access.js";
import { workspaceReferences } from "../spaces/navigation";
import "./dashboard.css";

const [emails, bonuses, calculator] = workspaceReferences;
const sections = [
	{
		title: "Рабочие разделы",
		cards: [
			{
				to: "/inbox",
				label: "Чаты",
				description: "Диалоги с игроками и очередь",
				icon: MessagesSquare,
				tone: "blue",
			},
			{
				to: "/binds",
				label: "База знаний",
				description: "Бинды, папки и избранное",
				icon: BookOpen,
				tone: "blue",
			},
			{
				to: "/mail",
				label: "Рабочая почта",
				description: "Входящие и ответы с общих ящиков",
				icon: Mail,
				tone: "green",
			},
		],
	},
	{
		title: "Справочники и инструменты",
		cards: [
			{
				...bonuses,
				description: "Условия акций по проектам",
				icon: Gift,
				tone: "amber",
			},
			{
				...calculator,
				description: "Расчёт суммы бонуса",
				icon: Calculator,
				tone: "blue",
			},
			{
				...emails,
				description: "Адреса и контакты проектов",
				icon: Mailbox,
				tone: "green",
			},
		],
	},
	{
		title: "Команда и управление",
		cards: [
			{
				to: "/qc",
				label: "Контроль качества",
				description: "Материалы, предложения и проверки",
				icon: ShieldCheck,
				tone: "blue",
			},
			{
				to: "/team",
				label: "Активность команды",
				description: "Работа операторов и показатели смены",
				icon: Activity,
				tone: "green",
			},
			{
				to: "/admin",
				label: "Администрирование",
				description: "Пользователи, права и интеграции",
				icon: SlidersHorizontal,
				tone: "violet",
			},
		],
	},
] as const;

const personalLinks = [
	{ to: "/archive", hash: "", label: "Личный архив", icon: Archive },
	{ to: "/settings", hash: "", label: "Профиль", icon: UserRound },
	{ to: "/settings", hash: "appearance", label: "Оформление", icon: Palette },
	{ to: "/settings", hash: "data", label: "Импорт и экспорт", icon: Database },
] as const;

const counts = new Intl.NumberFormat("ru-RU");
const updatedAt = new Intl.DateTimeFormat("ru-RU", {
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
			label: "В обработке",
			value: summary.data?.handling,
			icon: MessagesSquare,
			tone: "blue",
		},
		{
			label: "В очереди",
			value: summary.data?.waiting,
			icon: Clock3,
			tone: "amber",
		},
		{
			label: "Приём включён",
			value: summary.data?.accepting,
			icon: Headphones,
			tone: "green",
		},
		{
			label: "Агенты онлайн",
			value: summary.data?.online,
			icon: Radio,
			tone: "violet",
		},
	] as const;
	const missing = metrics.filter(({ value }) => value == null).length;
	const summaryStatus = summary.isPending
		? "Получаем данные"
		: missing === metrics.length
			? "Сводка недоступна"
			: missing || summary.isError
				? "Данные обновлены частично"
				: `Обновлено в ${updatedAt.format(summary.dataUpdatedAt)}`;

	return (
		<div className="dashboard supportos-scroll">
			<div className="dashboard-inner">
				<header className="dashboard-hero">
					<div className="dashboard-hero-copy">
						<p className="dashboard-eyebrow">
							<LayoutPanelLeft size={16} aria-hidden="true" /> Рабочее
							пространство
						</p>
						<h1>Главная</h1>
						<p>Чаты, материалы и инструменты для работы в одной вкладке.</p>
						<div className="dashboard-hero-actions">
							{canOpenChats && (
								<Link to="/inbox" className="ui-button ui-button--primary">
									<MessagesSquare size={17} aria-hidden="true" /> Открыть чаты{" "}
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
									<h2 id="dashboard-summary-heading">Состояние смены</h2>
									<output>{summaryStatus}</output>
								</div>
								<button
									type="button"
									className="ui-button ui-button--ghost ui-button--icon"
									aria-label="Обновить сводку"
									title="Обновить сводку"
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
					<h2 id="dashboard-help-heading">Справка</h2>
					<div className="dashboard-help-grid">
						<Link
							className="dashboard-card dashboard-help-card"
							to="/manual"
							aria-labelledby="dashboard-manual-label"
						>
							<span className="dashboard-icon" data-tone="blue">
								<BookOpen size={19} aria-hidden="true" />
							</span>
							<span className="dashboard-help-copy">
								<span
									id="dashboard-manual-label"
									className="dashboard-card-title"
								>
									Мануал по работе
								</span>
								<span className="dashboard-card-description">
									Чаты, бинды, почта и справочники
								</span>
							</span>
							<ArrowUpRight size={17} aria-hidden="true" />
						</Link>
						<a
							className="dashboard-card dashboard-help-card"
							href="/2fa.html"
							aria-labelledby="dashboard-2fa-label"
						>
							<span className="dashboard-icon" data-tone="green">
								<ShieldCheck size={19} aria-hidden="true" />
							</span>
							<span className="dashboard-help-copy">
								<span id="dashboard-2fa-label" className="dashboard-card-title">
									Настройка 2FA
								</span>
								<span className="dashboard-card-description">
									Подключение Google Authenticator
								</span>
							</span>
							<ArrowUpRight size={17} aria-hidden="true" />
						</a>
					</div>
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
							<div className="dashboard-cards">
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
				<section className="dashboard-section" aria-label="Личные инструменты">
					<h2>Личные инструменты</h2>
					<div className="dashboard-utilities">
						{can(access, "binds.read") && (
							<button
								type="button"
								onClick={() =>
									window.dispatchEvent(new Event("supportos:library"))
								}
							>
								<BookOpen size={16} aria-hidden="true" /> Рабочая подборка
							</button>
						)}
						{personalLinks
							.filter(({ to, hash }) => canAccessPage(access, to, hash))
							.map(({ to, hash, label, icon: Icon }) => (
								<Link key={label} to={to} hash={hash}>
									<Icon size={16} aria-hidden="true" /> {label}
								</Link>
							))}
						<button
							type="button"
							onClick={() =>
								window.dispatchEvent(new Event("supportos:workspace-view"))
							}
						>
							<LayoutPanelLeft size={16} aria-hidden="true" /> Рабочий вид
						</button>
						<button
							type="button"
							onClick={() =>
								window.dispatchEvent(new Event("supportos:shortcuts"))
							}
						>
							<Keyboard size={16} aria-hidden="true" /> Горячие клавиши
						</button>
					</div>
				</section>
			</div>
		</div>
	);
}
