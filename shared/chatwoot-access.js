import { can } from './access.js';

export function chatCapabilities(access) {
	// Decisions come from permissions; role ids only pick the display label,
	// so a custom role with the same permissions works the same way.
	const work = can(access, 'chats.use');
	const roles = new Set(access?.roles?.map((role) => role.id));
	const creator = work && can(access, 'technical');
	const admin = work && (can(access, 'chats.manage') || creator);
	const qc = work && can(access, 'chats.quality');
	const supervise = work && (admin || can(access, 'monitor.read'));
	return {
		role: creator && roles.has('creator') ? 'creator' : admin ? 'admin' : qc ? 'qc' : roles.has('shift') ? 'shift' : 'support',
		supervise,
		manageRouting: supervise && (admin || qc),
		manageProjects: admin,
		manageWebhooks: creator,
		deleteProjects: creator,
		manageAllChats: admin,
		reviewNotes: supervise && (qc || admin),
	};
}

export function chatConversationAccess(capabilities, { assigneeId, agentId, member, unassigned, active }) {
	const own = member && agentId > 0 && assigneeId === agentId;
	const canRead = capabilities.supervise || own || (member && active && unassigned);
	return {
		read: canRead,
		write: canRead && (capabilities.manageAllChats || own),
		note: canRead && (capabilities.reviewNotes || own),
		take: member && active && unassigned,
		seeIp: canRead && (capabilities.supervise || own),
	};
}
