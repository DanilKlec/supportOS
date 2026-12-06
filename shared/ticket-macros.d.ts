import type { TicketStatus } from './ticket-types.js';

export type TicketMacro = { id: string; name: string; status: TicketStatus; comment: string; teams?: string[] };
export const ticketMacros: TicketMacro[];
export function ticketMacrosFor(team: string): TicketMacro[];
