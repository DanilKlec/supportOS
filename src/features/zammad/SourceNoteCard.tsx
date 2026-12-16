import { ExternalLink, Mail, MessageCircle } from "lucide-react";
import type { ReactNode } from "react";
import { t, tv } from "@/shared/i18n";
import { TranslatedBlock } from "@/shared/translation/content-translation";
import type { SourceNote } from "./source-note";
import {
	fullTime,
	languageName,
	parseNoteTime,
	shortTime,
} from "./ticket-format";

/** The note's time in the agent's own time zone, the exact one on hover. */
function NoteTime({ at }: { at: string }) {
	const date = parseNoteTime(at);
	if (!date) return <>{at}</>;
	return (
		<time dateTime={date.toISOString()} title={fullTime(date)}>
			{shortTime(date)}
		</time>
	);
}

const languageFields = new Set(["Язык", "Язык игрока"]);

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
								{quote.at && (
									<>
										{" · "}
										<NoteTime at={quote.at} />
									</>
								)}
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
	children,
}: {
	note: SourceNote;
	author: string;
	when: string;
	/** The files that came with the player's messages. */
	children?: ReactNode;
}) {
	const link = ownLink(note.sourceUrl);
	// Without fields it is more messages from the player, added to the ticket later.
	const label = note.fields.length ? t("Запрос") : t("Новые сообщения игрока");
	return (
		<article className="zammad-request" aria-label={label}>
			<header className="zammad-request-head">
				<strong>{label}</strong>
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
							<dd>
								{languageFields.has(label) ? languageName(value) : tv(value)}
							</dd>
						</div>
					))}
				</dl>
			)}
			{note.quotes.length > 0 && note.fields.length > 0 && (
				<section className="zammad-request-section">
					<h5>{t("Обращение игрока")}</h5>
					<PlayerQuotes note={note} />
				</section>
			)}
			{note.quotes.length > 0 && !note.fields.length && (
				<PlayerQuotes note={note} />
			)}
			{children}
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
