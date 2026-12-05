import { avatarUrl } from "@/shared/lib/avatar";

/** Avatar picture inside an existing avatar badge, or the initials when there is none. */
export function AvatarContent({
	path,
	initials,
}: {
	path?: string | null;
	initials: string;
}) {
	const src = avatarUrl(path);
	return src ? (
		<img className="ui-avatar-image" src={src} alt="" loading="lazy" />
	) : (
		<>{initials}</>
	);
}
