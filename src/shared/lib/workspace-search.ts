export type WorkspaceSearchDestination =
	| { archiveEmail: string }
	| { chatId: number }
	| { mailboxId: string };

declare module "@tanstack/history" {
	interface HistoryState {
		workspaceSearch?: WorkspaceSearchDestination;
	}
}
