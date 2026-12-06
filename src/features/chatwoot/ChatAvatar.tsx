import { useState } from "react";
import { initials } from "@/shared/lib/avatar";

export { initials };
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
