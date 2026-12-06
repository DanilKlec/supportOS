import { t } from "@/shared/i18n";
import { authenticatedFetch } from "./authenticated-fetch";

export type TeamMember = {
	id: string;
	display_name: string;
	email: string;
	manual: boolean;
	byRole: boolean;
};
export type Team = {
	id: string;
	name: string;
	description: string;
	role_id: string | null;
	role: { id: string; name: string } | null;
	chatwoot_team_id: number | null;
	members: TeamMember[];
	mailboxes: string[];
	noChatAccount: string[];
};
export type TeamDirectory = {
	teams: Team[];
	roles: { id: string; name: string }[];
	people: { id: string; display_name: string; email: string }[];
	chat: { connected: boolean; error: string };
};
export type TeamChatResult = {
	ok: boolean;
	error?: string;
	missing?: string[];
};

async function request<T>(action: string, body?: unknown): Promise<T> {
	const response = await authenticatedFetch(
		`/api/teams?${new URLSearchParams({ action })}`,
		body === undefined
			? {}
			: {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				},
	);
	const result = await response.json().catch(() => ({}));
	if (!response.ok)
		throw Object.assign(
			new Error(result.error ?? t("Не удалось загрузить команды.")),
			{ status: response.status },
		);
	return result;
}

export const teamsService = {
	list: () => request<TeamDirectory>("list"),
	save: (team: {
		id?: string;
		name: string;
		description: string;
		roleId: string | null;
	}) => request<{ team: Team; chat: TeamChatResult }>("save", team),
	addMember: (team: string, userId: string) =>
		request<{ chat: TeamChatResult }>("member", { team, userId }),
	removeMember: (team: string, userId: string) =>
		request<{ chat: TeamChatResult }>("member", { team, userId, remove: true }),
	remove: (id: string) => request<{ ok: true }>("delete", { id }),
};
