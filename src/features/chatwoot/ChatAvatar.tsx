import { useState } from "react";

export function initials(name?: string) {
	return (name || "?")
		.trim()
		.split(/\s+/)
		.slice(0, 2)
		.map((part) => part[0])
		.join("")
		.toUpperCase();
}
export function ChatAvatar({ src, name }: { src?: string; name?: string }) {
	const [failed, setFailed] = useState<string>();
	return src && /^https:\/\//i.test(src) && src !== failed ? (
		<img
			src={src}
			alt=""
			loading="lazy"
			referrerPolicy="no-referrer"
			onError={() => setFailed(src)}
			className="size-full rounded-full object-cover"
		/>
	) : (
		initials(name)
	);
}
