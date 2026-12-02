import { api } from './client.js';

function invalidResponse() {
	return Object.assign(new Error('Chatwoot не подтвердил данные профиля.'), { status: 502 });
}

export function isOperatorProfileKey(key) {
	return typeof key === 'string' && (key === 'default' || /^[1-9]\d{0,17}$/.test(key));
}

export async function operatorProfiles(credentials, teamId, edit) {
	const path = `/accounts/${credentials.accountId}/operator_chat_profiles`;
	let options;
	if (edit) {
		const body = new FormData();
		body.set('operator_profile[name]', edit.name);
		if (edit.avatar) body.set('operator_profile[avatar]', edit.avatar);
		options = { method: edit.key ? 'PATCH' : 'POST', body };
	}
	const result = await api(credentials, edit?.key ? `${path}/${edit.key}` : path, options);
	if (!Array.isArray(result?.profiles)) throw invalidResponse();
	const profiles = result.profiles.flatMap((profile) => {
		const id = String(profile?.key ?? '');
		const name = typeof profile?.name === 'string' ? profile.name.trim() : '';
		if (!isOperatorProfileKey(id) || !name) return [];
		const avatar = typeof profile.avatar_url === 'string' && /^https:\/\//i.test(profile.avatar_url) ? profile.avatar_url : undefined;
		return [{ id, name, avatar, teamId }];
	});
	const primary = profiles.find(({ id }) => id === 'default');
	return {
		profiles: profiles.filter(({ id }) => id !== 'default'),
		...(primary ? { primaryProfile: { name: primary.name, avatar: primary.avatar } } : {}),
	};
}

function operatorAssignment(value, credentials, conversationId, agentId) {
	if (value?.account_id !== Number(credentials.accountId) || value?.conversation_id !== Number(conversationId) ||
		value?.user_id !== agentId || value?.assignee_id !== agentId || typeof value.required !== 'boolean')
		throw Object.assign(new Error('Назначение чата изменилось. Обновите диалог.'), { status: 409 });
	const snapshot = value.identity;
	if (!snapshot) return { eligible: value.required && value.can_choose === true, identity: null };
	if (!Number.isSafeInteger(snapshot.snapshot_id) || snapshot.snapshot_id <= 0 || typeof snapshot.name !== 'string')
		throw invalidResponse();
	return { eligible: true, identity: { profileId: null, name: snapshot.name } };
}

export async function getOperatorAssignment(credentials, conversationId, agentId) {
	const response = await api(credentials, `/accounts/${credentials.accountId}/conversations/${conversationId}`);
	return operatorAssignment((response?.payload ?? response)?.operator_profile, credentials, conversationId, agentId);
}

export async function chooseOperatorProfile(credentials, conversationId, agentId, profileKey) {
	const response = await api(credentials, `/accounts/${credentials.accountId}/conversations/${conversationId}/operator_profile`, {
		method: 'POST', body: { profile_key: profileKey },
	}).catch((error) => {
		if (error.chatwootStatus === 409)
			throw Object.assign(new Error('Выбор профиля изменился. Обновите диалог.'), { status: 409 });
		throw error;
	});
	const { identity } = operatorAssignment(response, credentials, conversationId, agentId);
	if (!identity || response.required) throw invalidResponse();
	return { identity };
}
