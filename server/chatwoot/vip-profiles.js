import { createHash } from "node:crypto";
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
	return db(env, `${scope(cfg)}&operator_user_id=eq.${encodeURIComponent(userId)}&enabled=eq.true&select=team_id,operator_agent_id,vip_agent_id,sealed_token`);
}

export async function addVipProfile(env, cfg, { teamId, operatorUserId, operatorAgentId, vipAgentId, token }) {
	const sealed = token ? sealChatwootCredential(env, cfg, tokenSubject(operatorUserId, vipAgentId), token) : null;
	const body = {
		account_key: account(cfg),
		team_id: teamId,
		operator_user_id: operatorUserId,
		operator_agent_id: operatorAgentId,
		vip_agent_id: vipAgentId,
		...(sealed ? { sealed_token: sealed } : {}),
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
		throw Object.assign(new Error("Профиль уже связан с сотрудником или у сотрудника есть активный VIP-профиль."), { status: 409 });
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
