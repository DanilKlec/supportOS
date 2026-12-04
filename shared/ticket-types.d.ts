export type TicketStatus = 'new' | 'in_progress' | 'need_info' | 'resolved' | 'rejected' | 'closed';
export type TicketPriority = 'normal' | 'high' | 'urgent';
export type TicketField = {
	id: string;
	label: string;
	kind: 'select' | 'text';
	required?: boolean;
	options?: string[];
};
export type TicketType = { id: string; name: string; team: string; priority: TicketPriority; fields: TicketField[] };
export const ticketTypes: TicketType[];
export const ticketStatuses: Record<TicketStatus, string>;
export const ticketPriorities: Record<TicketPriority, string>;
export const openTicketStatuses: TicketStatus[];
export function ticketType(id: string): TicketType | null;
export function ticketNumber(number: number): string;
