import { Link } from "@tanstack/react-router";
import {
	ArrowUpRight,
	BookOpen,
	Calculator,
	Gift,
	Mail,
	MessagesSquare,
	ShieldCheck,
} from "lucide-react";
import { t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { canAccessPage } from "../../../shared/access.js";

const guides = [
	{
		title: t("Чаты"),
		to: "/inbox",
		icon: MessagesSquare,
		steps: [
			t(
				"Включите приём в разделе «Чаты». Назначенные диалоги появляются в списке «Мои чаты».",
			),
			t(
				"Чтобы взять диалог вручную, откройте очередь проекта и нажмите «Взять в работу».",
			),
			t(
				"Для передачи диалога нажмите «Передать», выберите коллегу из проекта и подтвердите. Когда вопрос решён, нажмите «Завершить».",
			),
		],
	},
	{
		title: t("База знаний"),
		to: "/binds",
		icon: BookOpen,
		steps: [
			t(
				"Откройте бинд через дерево папок или глобальный поиск. На компьютере поиск открывается по Ctrl+K или ⌘K.",
			),
			t(
				"Выберите язык материала и скопируйте подходящий фрагмент. Часто используемые бинды можно добавить в избранное.",
			),
		],
	},
	{
		title: t("Рабочая почта"),
		to: "/mail",
		icon: Mail,
		steps: [
			t(
				"Выберите подключённый ящик и откройте цепочку. Проверьте получателя и адрес отправителя перед ответом.",
			),
		],
	},
	{
		title: t("Депозитные бонусы"),
		to: "/bonuses",
		icon: Gift,
		steps: [
			t(
				"Выберите проект и сверьте условия бонуса. Если нужно рассчитать сумму, откройте калькулятор.",
			),
		],
	},
	{
		title: t("Калькулятор бонусов"),
		to: "/bonuses",
		hash: "calculator",
		icon: Calculator,
		steps: [
			t(
				"Откройте калькулятор, выберите нужные условия, введите сумму и проверьте результат.",
			),
		],
	},
	{
		title: t("Почты проектов"),
		to: "/project-emails",
		icon: Mail,
		steps: [
			t("Найдите проект в справочнике и скопируйте нужный адрес из карточки."),
		],
	},
] as const;

export function ManualPage() {
	const access = useAuthStore((state) => state.session?.user.access);
	return (
		<div className="supportos-scroll min-h-0 flex-1 overflow-auto px-4 py-6 sm:px-8 sm:py-9">
			<div className="mx-auto max-w-5xl space-y-6">
				<header className="space-y-2">
					<h1 className="text-3xl font-semibold tracking-tight">
						{t("Мануал SupportOS")}
					</h1>
					<p className="text-sm text-muted">
						{t(
							"Основные сценарии работы. Логотип SupportOS в левом верхнем углу возвращает на главную.",
						)}
					</p>
				</header>
				<section
					id="two-factor"
					aria-labelledby="manual-2fa-heading"
					className="space-y-3 rounded-2xl border border-accent/35 bg-accent/10 p-4 sm:p-5"
				>
					<h2
						id="manual-2fa-heading"
						className="flex items-center gap-2 text-base font-semibold"
					>
						<ShieldCheck
							className="shrink-0 text-accent"
							size={20}
							aria-hidden="true"
						/>{" "}
						{t("Настройка 2FA")}
					</h2>
					<ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-muted">
						<li>
							{t("Установите Google Authenticator на телефон из")}{" "}
							<a
								className="text-accent underline underline-offset-4"
								href="https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2"
								target="_blank"
								rel="noopener"
							>
								Google Play
							</a>{" "}
							{t("или")}{" "}
							<a
								className="text-accent underline underline-offset-4"
								href="https://apps.apple.com/app/google-authenticator/id388497605"
								target="_blank"
								rel="noopener"
							>
								App Store
							</a>
							.
						</li>
						<li>
							{t("Откройте")}{" "}
							<Link
								className="text-accent underline underline-offset-4"
								to="/settings"
								hash="security"
							>
								{t("«Безопасность»")}
							</Link>{" "}
							{t(
								"и нажмите «Включить 2FA», затем «Подключить Google Authenticator».",
							)}
						</li>
						<li>
							{t(
								"Нажмите «+» в Authenticator и отсканируйте QR-код SupportOS. Если сайт открыт на том же телефоне, выберите «Ввести ключ вручную» и добавьте ключ в Authenticator с типом «По времени».",
							)}
						</li>
						<li>
							{t(
								"Введите шестизначный код из записи SupportOS и подтвердите подключение. При следующих входах используйте текущий код из приложения.",
							)}
						</li>
					</ol>
				</section>
				<div className="grid gap-3 md:grid-cols-2">
					{guides.map(({ icon: Icon, ...guide }) => {
						const hash = "hash" in guide ? guide.hash : "";
						if (!canAccessPage(access, guide.to, hash)) return null;
						return (
							<section
								key={guide.title}
								className="space-y-3 rounded-2xl border border-border bg-surface p-4 sm:p-5"
							>
								<h2 className="flex items-center gap-2 text-base font-semibold">
									<Icon className="text-accent" size={18} aria-hidden="true" />{" "}
									{guide.title}
								</h2>
								<ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-muted">
									{guide.steps.map((step) => (
										<li key={step}>{step}</li>
									))}
								</ol>
								<Link
									to={guide.to}
									hash={hash}
									aria-label={t("Открыть раздел «{title}»", {
										title: guide.title,
									})}
									className="inline-flex min-h-10 items-center gap-1.5 text-sm text-accent underline-offset-4 hover:underline"
								>
									{t("Открыть раздел")}{" "}
									<ArrowUpRight size={14} aria-hidden="true" />
								</Link>
							</section>
						);
					})}
				</div>
			</div>
		</div>
	);
}
