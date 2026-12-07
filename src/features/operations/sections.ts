import {
	Activity,
	BookOpen,
	BookText,
	Bot,
	ClipboardCheck,
	FileClock,
	FlaskConical,
	FolderKanban,
	History,
	Inbox,
	KeyRound,
	Languages,
	LayoutDashboard,
	LogIn,
	type LucideIcon,
	Mail,
	MailPlus,
	MessageSquareText,
	Plug,
	ScanSearch,
	ScrollText,
	ShieldCheck,
	SlidersHorizontal,
	ThumbsUp,
	Ticket,
	SquareKanban,
	Users,
	UsersRound,
} from "lucide-react";
import type { WorkspaceSection } from "@/features/operations/OperationsWorkspace";
import { t } from "@/shared/i18n";

const adminIcons: Record<string, LucideIcon> = {
	overview: LayoutDashboard,
	users: Users,
	"invitation-template": MailPlus,
	roles: KeyRound,
	teams: UsersRound,
	"ticket-catalog": Ticket,
	plane: SquareKanban,
	logins: LogIn,
	access: ShieldCheck,
	mailboxes: Mail,
	"platform-projects": FolderKanban,
	integrations: Plug,
	jobs: FileClock,
	"system-health": Activity,
	ai: Bot,
	knowledge: BookOpen,
	rules: ScrollText,
	projects: BookText,
	glossary: Languages,
	playground: MessageSquareText,
	tests: FlaskConical,
	feedback: ThumbsUp,
	models: SlidersHorizontal,
	learning: ShieldCheck,
	usage: Activity,
	logs: FileClock,
	audit: ClipboardCheck,
	flags: SlidersHorizontal,
};
export const adminSections: WorkspaceSection[] = [
	[
		"overview",
		t("Панель администратора"),
		t("Обзор"),
		t("Состояние платформы, доступов и интеграций."),
	],
	[
		"users",
		t("Пользователи"),
		t("Команда"),
		t("Сотрудники, доступы и история изменений."),
	],
	[
		"invitation-template",
		t("Письмо-приглашение"),
		t("Команда"),
		t("Шаблон письма для новых сотрудников и повторных приглашений."),
	],
	[
		"roles",
		t("Роли и доступы"),
		t("Команда"),
		t("Роли и эффективные разрешения. Системные ограничения сохраняются."),
	],
	[
		"teams",
		t("Команды"),
		t("Команда"),
		t("Единые команды для тикетов, чатов и почты: участники и связь с ролью."),
	],
	[
		"ticket-catalog",
		t("Справочник тикетов"),
		t("Команда"),
		t("Типы тикетов и куда они уходят, списки выбора в полях и макросы."),
	],
	[
		"plane",
		t("Plane"),
		t("Команда"),
		t("Превью: задачи для разработчиков из тикетов и обратная синхронизация."),
	],
	[
		"logins",
		t("Журнал входов"),
		t("Команда"),
		t("Кто, когда и откуда входил: устройство, IP и страница входа."),
	],
	[
		"access",
		t("Проверка доступов"),
		t("Команда"),
		t("Проверка доступов по реальным данным аккаунтов и ролей."),
	],
	[
		"mailboxes",
		t("Почтовые ящики"),
		t("Платформа"),
		t("Подключение Gmail и Google Workspace, управление доступом сотрудников."),
	],
	[
		"platform-projects",
		t("Проекты"),
		t("Платформа"),
		t("Источники проектов и границы их конфигурации."),
	],
	[
		"integrations",
		t("Интеграции"),
		t("Платформа"),
		t("Настройки и подтверждённое состояние подключений."),
	],
	[
		"jobs",
		t("Задачи и автоматизация"),
		t("Платформа"),
		t("Фоновые операции и доступные сигналы выполнения."),
	],
	[
		"system-health",
		t("Состояние системы"),
		t("Платформа"),
		t("Доступность источников. Отсутствие телеметрии не означает исправность."),
	],
	[
		"ai",
		t("Обзор искусственного интеллекта"),
		t("Искусственный интеллект"),
		t("Состояние помощника и доступные сигналы качества."),
	],
	[
		"knowledge",
		t("AI знания"),
		t("Искусственный интеллект"),
		t("Проверенные знания для помощника."),
	],
	[
		"rules",
		t("Правила ответов"),
		t("Искусственный интеллект"),
		t("Правила подготовки ответов помощником."),
	],
	[
		"projects",
		t("Инструкции проектов"),
		t("Искусственный интеллект"),
		t("Процессы и ограничения проектов для помощника."),
	],
	[
		"glossary",
		t("Глоссарий"),
		t("Искусственный интеллект"),
		t("Термины и переводы для помощника."),
	],
	[
		"playground",
		t("Проверка ответа"),
		t("Искусственный интеллект"),
		t("Проверка ответов и использованных источников."),
	],
	[
		"tests",
		t("Тесты"),
		t("Искусственный интеллект"),
		t("Проверки типовых вопросов перед публикацией."),
	],
	[
		"feedback",
		t("Отзывы операторов"),
		t("Искусственный интеллект"),
		t("Оценки ответов помощника и работа над ошибками."),
	],
	[
		"models",
		t("Модели и маршрутизация"),
		t("Искусственный интеллект"),
		t("Используемая модель и маршрутизация задач."),
	],
	[
		"learning",
		t("Обучение и безопасность"),
		t("Искусственный интеллект"),
		t("Политика накопления знаний и проверки изменений."),
	],
	[
		"usage",
		t("Использование и расходы"),
		t("Искусственный интеллект"),
		t("Потребление и бюджет — только по данным серверной телеметрии."),
	],
	[
		"logs",
		t("Журналы искусственного интеллекта"),
		t("Искусственный интеллект"),
		t("Источники, решения маршрутизации и безопасность ответов."),
	],
	[
		"audit",
		t("Аудит"),
		t("Система"),
		t("Кто и когда изменил доступы: состояние до и после."),
	],
	[
		"flags",
		t("Флаги функций"),
		t("Система"),
		t("Управляемые сервером функции платформы."),
	],
].map(([id, label, group, description]) => ({
	id,
	label,
	group,
	description,
	icon: adminIcons[id],
}));

const hiddenAdminNavigationSections = new Set([
	"access",
	"platform-projects",
	"jobs",
	"system-health",
	"models",
	"learning",
	"usage",
	"logs",
	"flags",
]);

adminSections.forEach((section) => {
	if (hiddenAdminNavigationSections.has(section.id)) {
		section.hiddenFromNavigation = true;
	}
});

export const adminHashRedirects: Record<string, string> = {
	access: "roles",
	"platform-projects": "integrations",
	jobs: "integrations",
	"system-health": "overview",
	models: "ai",
	learning: "ai",
	usage: "ai",
	logs: "ai",
	flags: "overview",
};

const qcIcons: Record<string, LucideIcon> = {
	overview: LayoutDashboard,
	inbox: Inbox,
	materials: BookOpen,
	problems: ScanSearch,
	history: History,
};
export const qcSections: WorkspaceSection[] = [
	[
		"overview",
		t("Обзор"),
		t("Контроль качества"),
		t("Что сейчас требует вашего внимания."),
	],
	[
		"inbox",
		t("Очередь проверки"),
		t("Контроль качества"),
		t("Откройте проблему, проверьте контекст и выберите следующее действие."),
	],
	[
		"materials",
		t("Материалы"),
		t("Контроль качества"),
		t("Рабочие материалы команды: бинды, почты и welcome-бонусы."),
	],
	[
		"problems",
		t("Проблемы материалов"),
		t("Контроль качества"),
		t("Найдите похожие материалы и недостающие переводы."),
	],
	[
		"history",
		t("История"),
		t("Контроль качества"),
		t("История изменений и версии материалов."),
	],
].map(([id, label, group, description]) => ({
	id,
	label,
	group,
	description,
	icon: qcIcons[id],
}));

export const qcHashRedirects: Record<string, string> = {
	candidates: "inbox",
	conflicts: "duplicates",
	reviews: "inbox",
	trends: "overview",
};
