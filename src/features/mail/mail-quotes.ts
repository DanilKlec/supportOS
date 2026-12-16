import type { TicketCandidate } from "@/features/tickets/CreateTicketDialog";
import type { MailMessage } from "@/services/mail.service";
import { plainFromMailPreview } from "./MailHtmlPreview";

/** Where a reply starts quoting the earlier letters. */
const quoteStart =
	/^(On .{4,200} wrote:|.{4,200} (пишет|написал\(а\)|написал|написала):|-{2,} ?(Original Message|Исходное сообщение) ?-{2,}|From: .+|От: .+)$/i;

/** Only what the sender wrote in this letter, without the quoted thread below it. */
export function ownMailText(message: Pick<MailMessage, "text" | "html">) {
	const full = (message.text || plainFromMailPreview(message.html)).replaceAll(
		"\r",
		"",
	);
	const lines: string[] = [];
	for (const line of full.split("\n")) {
		if (quoteStart.test(line.trim())) break;
		if (line.startsWith(">")) continue;
		lines.push(line);
	}
	const own = lines
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
	return own || full.trim();
}

const senderName = (from: string) =>
	(/^(.*?)\s*<[^<>]+>$/.exec(from.trim())?.[1] ?? from)
		.trim()
		.replace(/^"|"$/g, "") || from;

/** The letters of a thread that can be attached to a ticket, oldest first. */
export function mailCandidates(
	messages: MailMessage[],
	address: string,
	limit = 30,
): TicketCandidate[] {
	const ours = address.toLowerCase();
	return messages
		.map((message) => ({
			from: senderName(message.from),
			at: message.date > 0 ? new Date(message.date).toISOString() : null,
			text: (
				ownMailText(message) ||
				(message.attachments?.length
					? `📎 ${message.attachments.map((file) => file.name).join(", ")}`
					: "")
			).slice(0, 4000),
			incoming: !ours || !message.from.toLowerCase().includes(ours),
			files: (message.attachments ?? []).map((file) => ({
				name: file.name,
				messageId: message.id,
				fileId: file.id,
			})),
		}))
		.filter((item) => item.text || item.files.length)
		.slice(-limit);
}
