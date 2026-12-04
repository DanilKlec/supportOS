import { Link, useRouterState } from "@tanstack/react-router";
import { BookOpen, Calculator, Gift, Mail } from "lucide-react";
import { workspaceReferences } from "@/features/spaces/navigation";
import { useAuthStore } from "@/store/auth.store";
import { canAccessPage } from "../../../shared/access.js";
import "./workspace-navigation.css";
import { t } from "@/shared/i18n";

const [emails, bonuses, calculator] = workspaceReferences;
const links = [
	{ to: "/binds", hash: "", label: t("Бинды"), icon: BookOpen },
	{ ...emails, label: t("Почты"), icon: Mail },
	{ ...bonuses, label: t("Бонусы"), icon: Gift },
	{ ...calculator, label: t("Калькулятор"), icon: Calculator },
] as const;
export function WorkspaceDock() {
	const access = useAuthStore((s) => s.session?.user.access);
	const hash = useRouterState({ select: (s) => s.location.hash });
	const pathname = useRouterState({
		select: (s) => s.location.pathname.replace(/\/+$/, "") || "/",
	});
	const visibleLinks = links.filter((item) =>
		canAccessPage(access, item.to, item.hash),
	);
	if (!visibleLinks.length) return null;
	return (
		<footer className="workspace-dock">
			<div>
				<nav aria-label={t("Рабочие справочники")}>
					{visibleLinks.map(({ to, hash: targetHash, label, icon: Icon }) => (
						<Link
							key={to + targetHash}
							to={to}
							hash={targetHash}
							// Our aria-current decides; the router would also mark same-path links with another hash.
							activeOptions={{ exact: true, includeHash: true }}
							aria-label={label}
							title={label}
							aria-current={
								pathname === to &&
								(targetHash
									? hash.includes(targetHash)
									: !hash.includes("calculator"))
									? "page"
									: undefined
							}
							className="workspace-dock-link"
						>
							<Icon size={17} strokeWidth={1.6} aria-hidden="true" />
							<span>{label}</span>
						</Link>
					))}
				</nav>
			</div>
		</footer>
	);
}
