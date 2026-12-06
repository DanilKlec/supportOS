import type { InvitationTemplate } from "../../../shared/staff-invitation.js";

export type ManagedRole = {
	id: string;
	name: string;
	description: string;
	is_system: boolean;
	version: number;
	permissions: string[];
	/** Place in the hierarchy: Support 10, Shift 20, QC 30, Admin 40, Creator 100. */
	level?: number;
};
export type Permission = {
	id: string;
	name: string;
	description: string;
	creator_only: boolean;
};
export type User = {
	id: string;
	email: string;
	display_name: string;
	status: string;
	version: number;
	roles: string[];
	/** Number of individual permissions, in the users list. */
	overrides?: number;
	created_at?: string;
	avatar_path?: string | null;
};
export type Overrides = { grant: string[]; deny: string[] };
export type ProfileSection =
	| "overview"
	| "chats"
	| "mail"
	| "tickets"
	| "activity"
	| "access"
	| "security"
	| "binds";
export type ProfileActivity = {
	kind: "ticket" | "mail" | "access" | "login";
	at: string;
	action: string;
	detail: Record<string, unknown>;
};
export type StaffProfile = {
	user: User & { created_at: string };
	roles: { id: string; name: string }[];
	permissions?: string[];
	overrides?: Overrides;
	viewer: { self: boolean; manage: boolean; sections: ProfileSection[] };
	mail: {
		sent: number;
		sent30: number;
		open: number;
		pending: number;
		closed: number;
		mailboxes: {
			id: string;
			address: string;
			department: string | null;
			access: boolean;
			sent: number;
			assigned: number;
		}[];
	} | null;
	tickets: {
		created: number;
		created30: number;
		active: number;
		resolved: number;
		resolved30: number;
		recent: {
			id: string;
			number: number;
			title: string;
			status: string;
			priority: string;
			team: string;
			updated_at: string;
			relation: "author" | "assignee";
		}[];
	} | null;
	binds: { personal: number; proposals: number; shared: number } | null;
	chats: {
		connected: boolean;
		error?: boolean;
		availability?: string | null;
		online?: boolean;
		accepting?: boolean;
		lastSeen?: string | null;
		report?: {
			conversations: number | null;
			resolved: number | null;
			firstResponse: number | null;
			resolution: number | null;
			reply: number | null;
		} | null;
		notes?: number | null;
	} | null;
	activity: ProfileActivity[];
};
export type Audit = {
	id: number;
	actor_label: string;
	action: string;
	target_id: string;
	created_at: string;
	before_data: AuditSnapshot | null;
	after_data: AuditSnapshot | null;
};

/** Safe fields consumed by the access audit UI; other server fields are retained. */
export type AuditSnapshot = {
	[key: string]: unknown;
	email?: string;
	name?: string;
	display_name?: string;
	version?: number;
	records?: number;
	source_bind_id?: string;
	status?: string;
	translations?: { language: string; title: string; content: string }[];
	roles?: (string | { id: string })[];
	permissions?: string[];
};

export type AccessResponses = {
	catalog: { roles: ManagedRole[]; permissions: Permission[] };
	users: { users: User[]; total: number; hasMore?: boolean };
	audit: { rows: Audit[]; hasMore: boolean };
	invitation: { pending: boolean; canResend: boolean; sentAt: string | null };
	profile: StaffProfile;
	"invitation-template": InvitationSettings;
};
export type InvitationDraft = {
	senderId: string | null;
	template: InvitationTemplate;
	revision: number;
};
export type InvitationSettings = InvitationDraft & {
	senders: { id: string; address: string }[];
	gmailConfigured: boolean;
};
export type AccessMutationResponse = {
	ok?: boolean;
	warning?: string;
	invited?: boolean;
};
