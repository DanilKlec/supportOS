export interface ChatCapabilities {
	role: 'creator' | 'admin' | 'qc' | 'shift' | 'support';
	supervise: boolean;
	manageRouting: boolean;
	manageProjects: boolean;
	manageWebhooks: boolean;
	deleteProjects: boolean;
	manageAllChats: boolean;
	reviewNotes: boolean;
}
export function chatCapabilities(access: unknown): ChatCapabilities;
export function chatConversationAccess(
	capabilities: ChatCapabilities,
	context: { assigneeId: number; agentId: number; member: boolean; unassigned: boolean; active: boolean },
): { read: boolean; write: boolean; note: boolean; take: boolean; seeIp: boolean };
