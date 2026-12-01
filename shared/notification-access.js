import { can } from './access.js';

export function canPublishTeamNotice(access) {
	return can(access, 'work') && Array.isArray(access.roles) &&
		access.roles.some((role) => ['qc', 'admin', 'creator'].includes(role.id));
}
