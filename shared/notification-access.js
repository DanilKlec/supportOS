import { can } from './access.js';

export function canPublishTeamNotice(access) {
	return can(access, 'team.notices');
}
