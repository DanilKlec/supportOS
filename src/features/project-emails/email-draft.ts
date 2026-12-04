import type {
	ProjectEmailAddress,
	ProjectEmailRecord,
} from "@/entities/project-email";
import { emailAddresses } from "../../../shared/project-emails.js";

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

export const EMPTY_DRAFT: EmailDraft = { projectName: "", addresses: [] };

export function slugify(value: string) {
	const slug = value
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");

	return slug || `project-${Date.now()}`;
}

export function normalizeEmail(value: string) {
	return value.trim().toLowerCase();
}

export function isEmail(value: string) {
	if (!value.trim()) return true;

	return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/** Normalized record ready for the store; keeps the id and slug of `existing`. */
export function toRecord(draft: EmailDraft, existing?: ProjectEmailRecord) {
	const projectName = draft.projectName.trim();

	return {
		id: existing?.id ?? createId("project-email"),
		projectName,
		slug: existing?.slug ?? slugify(projectName),
		addresses: draft.addresses.map((row, order) => ({
			...row,
			order,
			type: row.type.trim(),
			email: normalizeEmail(row.email),
			note: row.note?.trim(),
		})),
		sourceHash: existing?.sourceHash,
		updatedAt: new Date().toISOString(),
	};
}

/** Records whose project name, address types, emails or notes contain `query`. */
export function filterEmailRecords(
	records: ProjectEmailRecord[],
	query: string,
) {
	const value = query.trim().toLowerCase();

	return records.filter((record) =>
		[
			record.projectName,
			...emailAddresses(record).flatMap((row) => [
				row.type,
				row.email,
				row.note || "",
			]),
		]
			.join(" ")
			.toLowerCase()
			.includes(value),
	);
}
