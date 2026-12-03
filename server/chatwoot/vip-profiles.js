import { createHash, randomUUID } from "node:crypto";
import { db } from "../supabase-rest.js";
import { openChatwootCredential, sealChatwootCredential } from "./personal-profiles.js";

const table = "supportos_chatwoot_vip_profiles";
const account = (cfg) => createHash("sha256").update(`${cfg.base}\n${cfg.accountId}`).digest("hex");
const scope = (cfg) => `${table}?account_key=eq.${account(cfg)}`;
const tokenSubject = (userId, vipAgentId) => `vip:${userId}:${vipAgentId}`;

export function isVipTeam(name) {
	return /^(?:vip|вип)(?:$|[\s_-])/iu.test(String(name ?? "").trim());
}

export async function vipAliases(env, cfg) {
	const rows = await db(env, `${scope(cfg)}&select=vip_agent_id`);
	return new Set(rows.map((row) => Number(row.vip_agent_id)));
}

export function listVipProfiles(env, cfg, teamId) {
	return db(env, `${scope(cfg)}&team_id=eq.${teamId}&enabled=eq.true&select=operator_agent_id,vip_agent_id&order=operator_agent_id`);
}

export async function getVipProfiles(env, cfg, userId) {
	return db(env, `${scope(cfg)}&operator_user_id=eq.${encodeURIComponent(userId)}&enabled=eq.true&select=team_id,operator_agent_id,vip_agent_id,sealed_token,locked_at,ready`);
}

export async function reserveManagedVipProfile(env, cfg, { teamId, operatorUserId, operatorAgentId, vipAgentId }) {
	try {
		await db(env, table, {
			account_key: account(cfg), team_id: teamId, operator_user_id: operatorUserId,
			operator_agent_id: operatorAgentId, vip_agent_id: vipAgentId, ready: false,
		});
		return { ready: false };
	} catch (error) {
		if (error.storageCode !== "23505") throw error;
		const [profile] = await db(env,
			`${scope(cfg)}&vip_agent_id=eq.${vipAgentId}&select=team_id,operator_user_id,operator_agent_id,enabled,ready,locked_at`,
		);
		if (profile?.enabled && profile.operator_user_id === operatorUserId &&
			Number(profile.operator_agent_id) === operatorAgentId && Number(profile.team_id) === teamId)
			return profile;
		throw Object.assign(new Error("Этот VIP-профиль недоступен для создания."), { status: 409 });
	}
}

export async function getVipChatIdentity(env, cfg, userId, id) {
	const [row] = await db(env, `supportos_chatwoot_vip_chat_identity?account_key=eq.${account(cfg)}&operator_user_id=eq.${encodeURIComponent(userId)}&conversation_id=eq.${id}&select=vip_agent_id&limit=1`);
	return row ? { profileId: row.vip_agent_id == null ? null : Number(row.vip_agent_id) } : null;
}

/** The profile this operator used in the most recent of the given chats, newest first. */
export async function previousVipChatIdentity(env, cfg, userId, ids) {
	const chats = ids.filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, 20);
	if (!chats.length) return null;
	const rows = await db(env, `supportos_chatwoot_vip_chat_identity?account_key=eq.${account(cfg)}&operator_user_id=eq.${encodeURIComponent(userId)}&conversation_id=in.(${chats.join(",")})&select=conversation_id,vip_agent_id`);
	const byChat = new Map(rows.map((row) => [Number(row.conversation_id), row.vip_agent_id]));
	const conversationId = chats.find((id) => byChat.has(id));
	if (conversationId === undefined) return null;
	const profileId = byChat.get(conversationId);
	return { conversationId, profileId: profileId == null ? null : Number(profileId) };
}

export async function chooseVipChatIdentity(env, cfg, userId, id, profileId) {
	try {
		return await db(env, "rpc/supportos_choose_vip_chat_identity", {
			p_account: account(cfg), p_operator: userId, p_conversation: id, p_vip_agent: profileId,
		});
	} catch (error) {
		if (error.storageCode !== "23514" && error.storageCode !== "23503") throw error;
		throw Object.assign(new Error("Профиль изменяется или отключён. Обновите список профилей."), { status: 409 });
	}
}

export async function withVipProfileEdit(env, cfg, userId, profileId, update, { creating = false } = {}) {
	const path = `${scope(cfg)}&operator_user_id=eq.${encodeURIComponent(userId)}&vip_agent_id=eq.${profileId}`;
	const now = Date.now();
	const token = randomUUID();
	const edits = await db(env, `${path}&enabled=eq.true&locked_at=is.null${creating ? "&ready=eq.false" : ""}&or=(edit_until.is.null,edit_until.lt.${encodeURIComponent(new Date(now).toISOString())})&select=vip_agent_id`,
		{ edit_token: token, edit_until: new Date(now + 90_000).toISOString() }, "PATCH", { returnRows: true });
	if (!edits.length) {
		const message = creating
			? "Профиль уже создаётся. Повторите попытку."
			: "Профиль уже используется в чате или редактируется. Выберите свободный VIP-профиль.";
		throw Object.assign(new Error(message), { status: 409 });
	}
	const release = (ready) => db(env, `${path}&edit_token=eq.${token}`, {
		edit_token: null, edit_until: null, ...(ready ? { ready: true } : {}),
	}, "PATCH");
	let updated;
	try { updated = await update(); }
	catch (error) { await release(false).catch(() => undefined); throw error; }
	await release(true);
	return updated;
}

export async function addVipProfile(env, cfg, { teamId, operatorUserId, operatorAgentId, vipAgentId, token }) {
	const sealed = token ? sealChatwootCredential(env, cfg, tokenSubject(operatorUserId, vipAgentId), token) : null;
	const body = {
		account_key: account(cfg),
		team_id: teamId,
		operator_user_id: operatorUserId,
		operator_agent_id: operatorAgentId,
		vip_agent_id: vipAgentId,
		...(sealed ? { sealed_token: sealed } : { ready: false }),
	};
	try {
		await db(env, table, body);
	} catch (error) {
		if (error.storageCode !== "23505") throw error;
		// Only the original owner of a previously disabled profile can reactivate it.
		const previous = `${scope(cfg)}&team_id=eq.${teamId}&operator_user_id=eq.${encodeURIComponent(operatorUserId)}&operator_agent_id=eq.${operatorAgentId}&vip_agent_id=eq.${vipAgentId}&enabled=eq.false`;
		try {
			const rows = await db(env, previous, { enabled: true, sealed_token: sealed }, "PATCH", { returnRows: true });
			if (rows.length) return;
		} catch (conflict) {
			if (conflict.storageCode !== "23505") throw conflict;
		}
		throw Object.assign(new Error("Этот профиль уже связан с сотрудником."), { status: 409 });
	}
}

export function vipProfileToken(env, cfg, userId, profile) {
	return profile.sealed_token
		? openChatwootCredential(env, cfg, tokenSubject(userId, profile.vip_agent_id), profile.sealed_token)
		: null;
}

export function disableVipProfile(env, cfg, teamId, vipAgentId) {
	return db(env, `${scope(cfg)}&team_id=eq.${teamId}&vip_agent_id=eq.${vipAgentId}`, { enabled: false, sealed_token: null }, "PATCH");
}

export function vipProfileName(agent) {
	return [agent?.available_name, agent?.display_name, agent?.name]
		.find((value) => typeof value === "string" && value.trim())?.trim();
}

export function departmentId(row) {
	return Number(row.team_id ?? row.meta?.team?.id) || null;
}
