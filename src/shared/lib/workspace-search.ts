export type WorkspaceSearchDestination =
	| { archiveEmail: string }
	| { chatId: number }
	| { mailboxId: string; threadId?: string; subject?: string }
	| { mailCase: { boxId: string; threadId: string } }
	| { ticketId: string };

declare module "@tanstack/history" {
	interface HistoryState {
		workspaceSearch?: WorkspaceSearchDestination;
	}
}
