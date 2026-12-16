export type WorkingHours = {
	days: number[];
	from: number;
	to: number;
	timeZone: string;
};
export const allDay: WorkingHours;
export function normalizeHours(hours?: Partial<WorkingHours> | null): WorkingHours;
export function isAllDay(hours?: Partial<WorkingHours> | null): boolean;
export function addWorkingMinutes(
	start: string | number | Date,
	minutes: number,
	hours?: Partial<WorkingHours> | null,
): number;
export function workingMinutesBetween(
	start: string | number | Date,
	end: string | number | Date,
	hours?: Partial<WorkingHours> | null,
): number;
