import { Component, type ReactNode, useEffect, useState } from "react";
import { SupportOSLogo } from "@/components/brand/SupportOSLogo";
import { Button } from "@/components/ui/Button";
import { BrandLoader } from "@/components/ui/Spinner";
import { t } from "@/shared/i18n";

declare global {
	interface Window {
		supportosRecover?: () => Promise<void>;
	}
}

export function recoverApplication() {
	if (window.supportosRecover) return window.supportosRecover();
	window.location.reload();
}

export function ApplicationStatus({ failed = false }: { failed?: boolean }) {
	const [slow, setSlow] = useState(false);
	useEffect(() => {
		const timer = window.setTimeout(() => setSlow(true), 12000);
		return () => window.clearTimeout(timer);
	}, []);
	if (!failed)
		// Same ring, same place as the start screen in index.html: while the app
		// loads the agent sees one spinner, not a sequence of cards.
		return (
			<main
				className="app-loading-screen fixed inset-0 z-40 flex flex-col items-center justify-center bg-background p-6 text-foreground"
				aria-label={t("Состояние приложения")}
			>
				<BrandLoader />
				<p
					role="status"
					className={
						slow
							? "mt-5 max-w-sm text-center text-sm leading-6 text-muted"
							: "sr-only"
					}
				>
					{slow
						? t(
								"Загрузка занимает больше времени. Проверьте соединение или повторите попытку.",
							)
						: t("Загружаем рабочее пространство и проверяем доступ…")}
				</p>
				{slow && (
					<Button
						className="mt-4"
						variant="primary"
						onClick={() => void recoverApplication()}
					>
						{t("Загрузить заново")}
					</Button>
				)}
			</main>
		);
	return (
		<main className="flex min-h-dvh items-center justify-center bg-background p-6 text-foreground">
			<section
				className="w-full max-w-sm rounded-2xl border border-border bg-surface p-6 text-center"
				aria-label={t("Состояние приложения")}
			>
				<SupportOSLogo className="mx-auto mb-5 h-10 w-10" />
				<h1 className="text-lg font-semibold">
					{t("Не удалось открыть страницу")}
				</h1>
				<p role="alert" className="mt-3 text-sm leading-6 text-muted">
					{t(
						"Соединение прервалось или версия приложения обновилась. Загрузите страницу ещё раз.",
					)}
				</p>
				<Button
					className="mt-5"
					variant="primary"
					onClick={() => void recoverApplication()}
				>
					{t("Загрузить заново")}
				</Button>
			</section>
		</main>
	);
}

export function ApplicationError() {
	return <ApplicationStatus failed />;
}

export class ApplicationBoundary extends Component<
	{ children: ReactNode },
	{ failed: boolean }
> {
	state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	render() {
		return this.state.failed ? <ApplicationError /> : this.props.children;
	}
}
