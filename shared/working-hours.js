// The response target (SLA) counts only working time: the days and hours the
// team answers letters, in the team's time zone. The default is round the clock.

export const allDay = { days: [1, 2, 3, 4, 5, 6, 7], from: 0, to: 24, timeZone: 'Europe/Bucharest' };

const weekdays = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
const formats = new Map();

function format(timeZone) {
	let found = formats.get(timeZone);
	if (!found) {
		try {
			found = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
		} catch {
			found = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
		}
		formats.set(timeZone, found);
	}
	return found;
}

function local(at, timeZone) {
	const parts = Object.fromEntries(format(timeZone).formatToParts(new Date(at)).map(({ type, value }) => [type, value]));
	return { day: weekdays[parts.weekday] ?? 1, hour: Number(parts.hour) % 24, minute: Number(parts.minute) };
}

export function normalizeHours(hours) {
	const days = (Array.isArray(hours?.days) ? hours.days : allDay.days).map(Number).filter((day) => day >= 1 && day <= 7);
	const from = Number.isInteger(hours?.from) ? Math.min(Math.max(hours.from, 0), 23) : 0;
	const to = Number.isInteger(hours?.to) ? Math.min(Math.max(hours.to, from + 1), 24) : 24;
	return { days: days.length ? [...new Set(days)] : allDay.days, from, to, timeZone: hours?.timeZone || allDay.timeZone };
}

export function isAllDay(hours) {
	const value = normalizeHours(hours);
	return value.days.length === 7 && value.from === 0 && value.to === 24;
}

const minute = 60_000;

/** Walks working time from `start`: calls `take(free)` with the working minutes left in each window. */
function walk(start, hours, step) {
	const value = normalizeHours(hours);
	let at = start;
	for (let guard = 0; guard < 2000; guard += 1) {
		const { day, hour, minute: minutes } = local(at, value.timeZone);
		const working = value.days.includes(day) && hour >= value.from && hour < value.to;
		if (working) {
			const left = (value.to - hour) * 60 - minutes;
			const next = step(at, left);
			if (next === null) return;
			at = next;
		} else {
			// Jump to the next whole hour and look again.
			at += (60 - minutes) * minute - (new Date(at).getUTCSeconds() * 1000 + new Date(at).getUTCMilliseconds());
		}
	}
}

/** The moment `minutes` of working time have passed since `start`. */
export function addWorkingMinutes(start, minutes, hours) {
	const begin = new Date(start).getTime();
	if (isAllDay(hours)) return begin + minutes * minute;
	let rest = minutes;
	let result = begin;
	walk(begin, hours, (at, left) => {
		if (rest <= left) {
			result = at + rest * minute;
			return null;
		}
		rest -= left;
		return at + left * minute;
	});
	return result;
}

/** Working minutes between two moments. */
export function workingMinutesBetween(start, end, hours) {
	const begin = new Date(start).getTime();
	const finish = new Date(end).getTime();
	if (!(finish > begin)) return 0;
	if (isAllDay(hours)) return (finish - begin) / minute;
	let total = 0;
	walk(begin, hours, (at, left) => {
		const until = at + left * minute;
		if (until >= finish) {
			total += (finish - at) / minute;
			return null;
		}
		total += left;
		return until;
	});
	return total;
}
