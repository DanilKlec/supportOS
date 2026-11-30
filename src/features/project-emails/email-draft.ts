import type { ProjectEmailAddress } from "@/entities/project-email";

export interface EmailDraft {
	projectName: string;
	addresses: ProjectEmailAddress[];
}

export function createId(prefix: string) {
	const random =
		typeof crypto !== "undefined" && "randomUUID" in crypto
			? crypto.randomUUID()
			: `${Date.now()}-${Math.random().toString(36).slice(2)}`;

	return `${prefix}-${random}`;
}
