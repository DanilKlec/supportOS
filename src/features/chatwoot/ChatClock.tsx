import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useState,
} from "react";
import { t } from "@/shared/i18n";

const ChatClock = createContext(0);
const millisecondsPerSecond = 1000;
export const firstReplyTargetSeconds = 20;

export function ChatClockProvider({ children }: { children: ReactNode }) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		let timer: number | undefined;
		const update = () => {
			window.clearTimeout(timer);
			const current = Date.now();
			setNow(current);
			if (!document.hidden) {
				timer = window.setTimeout(
					update,
					millisecondsPerSecond - (current % millisecondsPerSecond),
				);
			}
		};
		update();
		document.addEventListener("visibilitychange", update);
		window.addEventListener("pageshow", update);
		return () => {
			window.clearTimeout(timer);
			document.removeEventListener("visibilitychange", update);
			window.removeEventListener("pageshow", update);
		};
	}, []);
	return <ChatClock.Provider value={now}>{children}</ChatClock.Provider>;
}

export function useChatClock() {
	return useContext(ChatClock);
}

export function chatElapsedTime(timestamp: number, now: number) {
	const since =
		timestamp > 1e12 ? timestamp : timestamp * millisecondsPerSecond;
	const total = Math.max(0, Math.floor((now - since) / millisecondsPerSecond));
	if (total < 60) return t("{total} с", { total });
	const seconds = String(total % 60).padStart(2, "0");
	const minutes = Math.floor(total / 60);
	if (minutes < 60) return t("{minutes} мин {seconds} с", { minutes, seconds });
	const hours = Math.floor(minutes / 60);
	const elapsed = `${hours % 24}:${String(minutes % 60).padStart(2, "0")}:${seconds}`;
	return hours < 24
		? elapsed
		: t("{floor} д {elapsed}", { floor: Math.floor(hours / 24), elapsed });
}

export function WaitingTime({
	timestamp,
	className,
	firstReply = false,
}: {
	timestamp: number;
	className: string;
	firstReply?: boolean;
}) {
	const now = useChatClock();
	const since =
		timestamp > 1e12 ? timestamp : timestamp * millisecondsPerSecond;
	const seconds = Math.floor(Math.max(0, now - since) / millisecondsPerSecond);
	const overdue = firstReply && seconds >= firstReplyTargetSeconds;
	return (
		<span
			className={`${className} tabular-nums${overdue ? " chat-reply-overdue" : ""}`}
			title={
				firstReply
					? t("Первый ответ за {firstReplyTargetSeconds} с", {
							firstReplyTargetSeconds,
						})
					: t("Время ожидания ответа")
			}
		>
			{t("Ждёт")} {chatElapsedTime(timestamp, now)}
			{firstReply && (
				<span className="chat-reply-target">
					{" "}
					/ {firstReplyTargetSeconds} {t("с")}
				</span>
			)}
		</span>
	);
}
