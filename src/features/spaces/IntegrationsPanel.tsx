import { useQuery } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import { TranslatorSettingsPage } from "@/features/translator/TranslatorSettingsPage";
import { authenticatedFetch } from "@/services/authenticated-fetch";
import { t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { useTranslatorStore } from "@/store/translator.store";
import { aiInterfaceEnabled, can } from "../../../shared/access.js";
import { AISettingsPage } from "./AISettingsPage";
export function IntegrationsPanel() {
	const hash = useRouterState({ select: (s) => s.location.hash });
	const user = useAuthStore((s) => s.session?.user);
	const configured = useAuthStore((s) => s.configured);
	const provider = useTranslatorStore((s) => s.provider);
	const ai = useQuery({
		queryKey: ["admin-overview-ai", user?.id],
		enabled: aiInterfaceEnabled() && can(user?.access, "technical"),
		queryFn: async () => {
			const r = await authenticatedFetch("/api/ai/status");
			const d = await r.json();
			if (!r.ok) throw new Error(t("Не удалось проверить AI"));
			return d;
		},
	});
	if (!can(user?.access, "technical")) return null;
	const showAI = aiInterfaceEnabled();
	if (
		showAI &&
		(hash === "integrations-ai" || hash === "integrations-translator")
	)
		return (
			<div className="space-y-4">
				<Link className="space-tab" to="/admin" hash="integrations-settings">
					{t("← Все интеграции")}
				</Link>
				{hash === "integrations-ai" ? (
					<AISettingsPage />
				) : (
					<TranslatorSettingsPage embedded />
				)}
			</div>
		);
	return (
		<div className="divide-y divide-border">
			{showAI && (
				<>
					<section className="py-4">
						<h3 className="font-semibold">AI</h3>
						{can(user?.access, "technical") ? (
							<>
								<p className="text-sm text-muted">
									{ai.isPending
										? t("Проверяем…")
										: ai.error
											? t("Проверка недоступна")
											: ai.data?.configured
												? t("Настроен")
												: t("Не настроен")}{" "}
									{ai.data?.provider}
								</p>
								{ai.error && (
									<button type="button" onClick={() => void ai.refetch()}>
										{t("Повторить")}
									</button>
								)}
								<Link className="space-tab" to="/admin" hash="integrations-ai">
									{t("Настроить AI →")}
								</Link>
							</>
						) : (
							<p>{t("Настройки доступны администратору интеграций.")}</p>
						)}
					</section>
					<section className="py-4">
						<h3>{t("Переводчик")}</h3>
						<p className="text-sm text-muted">
							{t("Провайдер:")} {provider}
							{t(". Доступность проверяется при переводе.")}
						</p>
						{can(user?.access, "technical") && (
							<Link
								className="space-tab"
								to="/admin"
								hash="integrations-translator"
							>
								{t("Настроить →")}
							</Link>
						)}
					</section>
				</>
			)}
			<section className="py-4">
				<h3>Supabase</h3>
				<p className="text-sm text-muted">
					{configured
						? t("Подключение настроено")
						: t("Подключение не настроено")}
				</p>
			</section>
			<section className="py-4">
				<h3>{t("API спортивных событий")}</h3>
				<p className="text-sm text-muted">
					{t("Доступность проверяется при загрузке событий.")}
				</p>
			</section>
		</div>
	);
}
