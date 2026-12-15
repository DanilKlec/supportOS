import { useQuery } from "@tanstack/react-query";
import {
	createFileRoute,
	lazyRouteComponent,
	useRouterState,
} from "@tanstack/react-router";
import { BarChart3, Mail, Ticket } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { mailService } from "@/services/mail.service";
import { t } from "@/shared/i18n";
import { useAuthStore } from "@/store/auth.store";
import { can } from "../../shared/access.js";
import "@/features/mail-cases/mail-cases.css";

const BuiltInTickets = lazy(() =>
	import("@/features/tickets/TicketsPage").then((module) => ({
		default: module.TicketsPage,
	})),
);

const TicketsSection = lazyRouteComponent(
	() => import("@/features/zammad/ZammadPage"),
	"TicketsSection",
);

const MailCasesPage = lazy(() =>
	import("@/features/mail-cases/MailCasesPage").then((module) => ({
		default: module.MailCasesPage,
	})),
);

const MailCaseStats = lazy(() =>
	import("@/features/mail-cases/MailCaseStats").then((module) => ({
		default: module.MailCaseStats,
	})),
);

type Section = "mail" | "tickets" | "stats";
const storageKey = "supportos-tickets-section";

function TicketsRoute() {
	const access = useAuthStore((state) => state.session?.user.access);
	// Letters are the main work of whoever reads the team's mailboxes.
	// The letters tab shows to whoever works with at least one mailbox.
	const boxes = useQuery({
		queryKey: ["mail-cases", "mailboxes"],
		queryFn: async ({ signal }) => (await mailService.list(signal)).mailboxes,
		enabled: can(access, "mail.use"),
		staleTime: 60_000,
		retry: false,
	});
	const mail = Boolean(boxes.data?.length);
	const [section, setSection] = useState<Section>(() => {
		const saved = localStorage.getItem(storageKey) as Section | null;
		return saved === "tickets" || saved === "stats" || saved === "mail"
			? saved
			: "mail";
	});
	const destination = useRouterState({
		select: (state) => state.location.state.workspaceSearch,
	});
	useEffect(() => {
		if (destination && "mailCase" in destination) setSection("mail");
		else if (destination && "ticketId" in destination) setSection("tickets");
	}, [destination]);
	useEffect(() => localStorage.setItem(storageKey, section), [section]);
	const shown: Section = mail ? section : "tickets";
	const tickets = (
		<TicketsSection
			offline={
				<Suspense fallback={null}>
					<BuiltInTickets />
				</Suspense>
			}
		/>
	);
	if (boxes.isPending && boxes.fetchStatus !== "idle") return null;
	if (!mail) return tickets;
	return (
		<div className="tickets-sections">
			<nav className="tickets-sections-bar" aria-label={t("Разделы тикетов")}>
				<div className="tickets-tabs" role="tablist">
					<button
						type="button"
						role="tab"
						aria-selected={shown === "mail"}
						onClick={() => setSection("mail")}
					>
						<Mail size={14} aria-hidden="true" /> {t("Письма")}
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={shown === "tickets"}
						onClick={() => setSection("tickets")}
					>
						<Ticket size={14} aria-hidden="true" /> {t("Тикеты")}
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={shown === "stats"}
						onClick={() => setSection("stats")}
					>
						<BarChart3 size={14} aria-hidden="true" /> {t("Аналитика писем")}
					</button>
				</div>
			</nav>
			<div className="tickets-sections-body">
				<Suspense fallback={null}>
					{shown === "mail" ? (
						<MailCasesPage />
					) : shown === "stats" ? (
						<MailCaseStats />
					) : (
						tickets
					)}
				</Suspense>
			</div>
		</div>
	);
}

export const Route = createFileRoute("/tickets")({ component: TicketsRoute });
