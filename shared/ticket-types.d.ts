export type TicketStatus = 'new' | 'in_progress' | 'need_info' | 'resolved' | 'rejected' | 'closed';
export type TicketPriority = 'normal' | 'high' | 'urgent';
export type TicketField = {
	id: string;
	label: string;
	kind: 'select' | 'text';
	required?: boolean;
	options?: string[];
};
export type TicketType = {
	id: string;
	name: string;
	team: string;
	priority: TicketPriority;
	fields: TicketField[];
	/** Set for types from the admin directory. */
	position?: number;
	archived?: boolean;
};
export const ticketTypes: TicketType[];
export const ticketStatuses: Record<TicketStatus, string>;
export const ticketPriorities: Record<TicketPriority, string>;
export const openTicketStatuses: TicketStatus[];
export function ticketType(id: string): TicketType | null;
export function ticketNumber(number: number): string;
export const ticketSla: Record<TicketPriority, { response: number; resolve: number }>;
export function ticketSlaDeadlines(
	priority: TicketPriority,
	createdAt: string | Date,
	pausedMs?: number,
): { responseDueAt: string; resolveDueAt: string };
export type TicketSlaState = {
	kind: 'response' | 'resolve' | 'paused';
	dueAt: string | null;
	leftMs: number | null;
	level: 'ok' | 'warning' | 'breached' | 'paused';
};
export function ticketSlaState(
	ticket: {
		status: TicketStatus;
		priority: TicketPriority;
		firstResponseAt?: string | null;
		responseDueAt?: string | null;
		resolveDueAt?: string | null;
		slaPausedAt?: string | null;
	},
	now?: number,
): TicketSlaState | null;
