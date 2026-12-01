import { createHash, randomBytes } from "node:crypto";
import { api, chatwootRequest, itemList, validChatId } from "./client.js";

const internalDomain = "vip.supportos.invalid";
export const isManagedVipEmail = (email) =>
	typeof email === "string" && /^profile-[0-9a-f]{40}@vip\.supportos\.invalid$/i.test(email);

export async function createManagedVipUser(cfg, platformToken, owner, teamId, requestId, displayName) {
	const fingerprint = createHash("sha256")
		.update(JSON.stringify([cfg.base, cfg.accountId, owner, teamId, requestId]))
		.digest("hex").slice(0, 40);
	const email = `profile-${fingerprint}@${internalDomain}`;
	let user;
	try {
		user = await chatwootRequest({ ...cfg, token: platformToken }, "/platform/api/v1/users", {
			method: "POST", timeout: 6000, body: {
				email, name: displayName, display_name: displayName,
				password: `Aa1!${randomBytes(32).toString("base64url")}`,
			},
		});
	} catch {
		throw failure("Не удалось создать VIP-профиль через интеграцию Chatwoot. Повторите попытку.");
	}
	if (!validChatId(user?.id) || user?.email?.toLowerCase() !== email)
		throw failure("Chatwoot не подтвердил создание VIP-профиля.");
	return { id: Number(user.id), email };
}

export async function ensureManagedVipAgent(cfg, user, displayName) {
	const path = `/accounts/${cfg.accountId}/agents`;
	const find = async () => itemList(await api(cfg, path, { timeout: 5000 }))
		.find((agent) => Number(agent.id) === user.id);
	let agent = await find();
	if (!agent) {
		try {
			agent = await api(cfg, path, {
				method: "POST", timeout: 6000, body: { agent: {
					email: user.email, name: displayName, role: "agent", availability: "offline", auto_offline: true,
				} },
			});
		} catch (error) {
			agent = await find().catch(() => undefined);
			if (!agent && error.chatwootStatus === 402)
				throw failure("В Chatwoot закончились места для агентов.", 409);
			if (!agent) throw failure("Chatwoot не смог подключить VIP-профиль к рабочему аккаунту.");
		}
	}
	if (Number(agent?.id) !== user.id || agent?.email?.toLowerCase() !== user.email || agent.role !== "agent")
		throw failure("Chatwoot не подтвердил права VIP-профиля.");
	return agent;
}

function failure(message, status = 502) {
	return Object.assign(new Error(message), { status });
}
