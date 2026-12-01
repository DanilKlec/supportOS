import { useEffect, useState } from "react";

const notificationEvent = "supportos-mail-notification-change";

function readingEnabled(key: string) {
	try {
		return key !== "" && localStorage.getItem(key) !== "false";
	} catch {
		return false;
	}
}

export function useMailNotificationPreference(userId?: string) {
	const key = userId ? `supportos:mail:notifications:${userId}` : "";
	const [enabled, setEnabled] = useState(() => readingEnabled(key));
	useEffect(() => {
		const update = () => setEnabled(readingEnabled(key));
		update();
		window.addEventListener(notificationEvent, update);
		window.addEventListener("storage", update);
		return () => {
			window.removeEventListener(notificationEvent, update);
			window.removeEventListener("storage", update);
		};
	}, [key]);
	const change = (value: boolean) => {
		if (!key) return;
		try {
			localStorage.setItem(key, String(value));
		} catch {
			return;
		}
		window.dispatchEvent(new Event(notificationEvent));
	};
	return [enabled, change] as const;
}
