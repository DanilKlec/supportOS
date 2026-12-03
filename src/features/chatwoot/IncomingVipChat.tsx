import { type QueryClient, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
	type ChatwootConversation,
	chatwootService,
	type VipReplyProfile,
	type VipReplyProfiles,
} from "@/services/chatwoot.service";
import { assignedChatsKey } from "./chat-alerts";
import { VipIdentityDialog, vipChatIdentityKey } from "./VipIdentityDialog";

export function IncomingVipChat({
	notificationClient,
	vip,
	paused,
	openChats,
	onOpen,
	onEditProfiles,
}: {
	notificationClient: QueryClient;
	vip: VipReplyProfiles | undefined;
	paused: boolean;
	openChats: ReadonlyArray<{ id: number }>;
	onOpen: (chat: ChatwootConversation) => void;
	onEditProfiles: () => void;
}) {
	const prior = useRef<Set<number> | null>(null);
	const [pending, setPending] = useState<number[]>([]);
	const snapshot = useQuery<
		Awaited<ReturnType<typeof chatwootService.conversations>>
	>({ queryKey: assignedChatsKey, enabled: false }, notificationClient);
	const rows = snapshot.data?.payload ?? snapshot.data?.data?.payload;

	useEffect(() => {
		if (!rows) return;
		const ids = new Set(rows.map(({ id }) => id));
		const previous = prior.current;
		prior.current = ids;
		if (!previous) return;
		const openIds = new Set(openChats.map(({ id }) => id));
		const added = rows
			.filter(({ id }) => !previous.has(id) && !openIds.has(id))
			.map(({ id }) => id);
		setPending((current) => {
			const remaining = current.filter((id) => ids.has(id) && !openIds.has(id));
			if (!added.length && remaining.length === current.length) return current;
			return [...remaining, ...added];
		});
	}, [openChats, rows]);

	const rowsById = new Map(rows?.map((row) => [row.id, row]));
	const chat = pending
		.map((id) => rowsById.get(id))
		.find(
			(row) =>
				row &&
				!openChats.some(({ id }) => id === row.id) &&
				canChooseVipProfile(vip, row),
		);
	const chatId = chat?.id ?? null;
	const identity = useQuery({
		queryKey: vipChatIdentityKey(chatId),
		queryFn: ({ signal }) =>
			chatwootService.vipChatIdentity(chatId as number, signal),
		enabled: !paused && chatId != null,
		staleTime: 0,
		retry: false,
	});
	const skip = () =>
		setPending((current) => current.filter((id) => id !== chatId));
	useEffect(() => {
		if (chatId == null || identity.isFetching) return;
		if (
			identity.isError ||
			(identity.data && (!identity.data.eligible || identity.data.identity))
		) {
			setPending((current) => current.filter((id) => id !== chatId));
		}
	}, [chatId, identity.data, identity.isError, identity.isFetching]);

	if (
		!chat ||
		paused ||
		identity.isFetching ||
		!identity.data?.eligible ||
		identity.data.identity
	)
		return null;
	const teamProfiles =
		vip?.profiles.filter((profile) => matchesChatTeam(profile, chat, vip)) ??
		[];
	return (
		<VipIdentityDialog
			key={chat.id}
			conversationId={chat.id}
			assigned
			profiles={teamProfiles.filter(({ ready }) => ready !== false)}
			primaryProfile={vip?.primaryProfile}
			previous={identity.data?.previous}
			onEditProfiles={onEditProfiles}
			onClose={skip}
			onChosen={() => {
				skip();
				onOpen(chat);
			}}
		/>
	);
}

export function matchesChatTeam(
	profile: VipReplyProfile,
	chat: ChatwootConversation | undefined,
	vip?: VipReplyProfiles,
) {
	const teamId = chat?.team_id ?? chat?.meta?.team?.id;
	if (vip?.native) return vip.teams?.some(({ id }) => id === teamId) ?? false;
	return teamId ? profile.teamId === teamId : !profile.teamOnly;
}

export function canChooseVipProfile(
	vip: VipReplyProfiles | undefined,
	chat: ChatwootConversation | undefined,
) {
	const teamId = chat?.team_id ?? chat?.meta?.team?.id;
	return Boolean(
		vip?.profiles.some((profile) => matchesChatTeam(profile, chat, vip)) ||
			(vip?.canCreate && vip.teams?.some(({ id }) => id === teamId)),
	);
}
