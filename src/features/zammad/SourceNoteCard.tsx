import { ExternalLink, Mail, MessageCircle } from "lucide-react";
import { t, tv } from "@/shared/i18n";
import { TranslatedBlock } from "@/shared/translation/content-translation";
import type { SourceNote } from "./source-note";

/** Only links back into this SupportOS (a chat or a letter) are opened from a ticket. */
function ownLink(href: string | null) {
	if (!href || !URL.canParse(href)) return null;
	const url = new URL(href);
	if (url.origin !== window.location.origin) return null;
	if (url.pathname !== "/inbox" && url.pathname !== "/mail") return null;
	return url;
}

/** The player's own messages, shown in full at the top of the ticket. */
export function PlayerQuotes({ note }: { note: SourceNote }) {
	if (!note.quotes.length) return null;
	return (
		<ul className="zammad-quotes" aria-label={t("Обращение игрока")}>
			{note.quotes.map((quote, index) => {
				const Icon = quote.where === "письмо" ? Mail : MessageCircle;
				return (
					// biome-ignore lint/suspicious/noArrayIndexKey: quotes never move within a note
					<li key={index} className="zammad-quote">
						<span className="zammad-quote-head">
							<Icon size={13} aria-hidden="true" />
							<strong>
								{quote.from === "Игрок" ? t("Игрок") : quote.from}
							</strong>
							<span className="ticket-muted">
								{quote.where === "письмо" ? t("письмо") : t("чат")}
								{quote.at && ` · ${quote.at}`}
							</span>
						</span>
						<span className="zammad-quote-body">
							<TranslatedBlock text={quote.text}>{quote.text}</TranslatedBlock>
						</span>
					</li>
				);
			})}
		</ul>
	);
}

/** The note SupportOS writes when it creates a ticket, laid out as a request card. */
export function SourceNoteCard({
	note,
	author,
	when,
}: {
	note: SourceNote;
	author: string;
	when: string;
}) {
	const link = ownLink(note.sourceUrl);
	return (
		<article className="zammad-request" aria-label={t("Запрос")}>
			<header className="zammad-request-head">
				<strong>{t("Запрос")}</strong>
				<span className="ticket-muted">
					{author} · {when}
				</span>
				{link && (
					<a className="zammad-request-link" href={link.href}>
						<ExternalLink size={12} aria-hidden="true" />
						{link.pathname === "/mail" ? t("Открыть письмо") : t("Открыть чат")}
					</a>
				)}
			</header>
			{note.fields.length > 0 && (
				<dl className="zammad-request-fields">
					{note.fields.map(([label, value]) => (
						<div key={label}>
							<dt>{tv(label)}</dt>
							<dd>{tv(value)}</dd>
						</div>
					))}
				</dl>
			)}
			{note.quotes.length > 0 && (
				<section className="zammad-request-section">
					<h5>{t("Обращение игрока")}</h5>
					<PlayerQuotes note={note} />
				</section>
			)}
			{note.details && (
				<section className="zammad-request-section">
					<h5>{t("Подробности")}</h5>
					<p className="zammad-request-details">
						<TranslatedBlock text={note.details}>
							{note.details}
						</TranslatedBlock>
					</p>
				</section>
			)}
		</article>
	);
}
