// Team productivity counted from the copy of Zammad tickets.
// Every figure is for one period; the same figures for the period just
// before it show the trend.

const CLOSED_TYPES = new Set(['closed', 'merged', 'removed']);
const MINUTE = 60_000;

export function median(values) {
	const list = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
	if (!list.length) return null;
	const middle = Math.floor(list.length / 2);
	return list.length % 2 ? list[middle] : (list[middle - 1] + list[middle]) / 2;
}

const inRange = (value, from, to) => {
	const at = value ? Date.parse(value) : Number.NaN;
	return at >= from && at < to;
};

/** True when the ticket missed its first-response or solution deadline. */
export function breachedSla(ticket, now) {
	const late = (done, due) => due && (done ? Date.parse(done) : now) > Date.parse(due);
	return Boolean(late(ticket.first_response_at, ticket.first_response_escalation_at) || late(ticket.close_at, ticket.close_escalation_at));
}

function zonedParts(tz) {
	let format;
	try {
		format = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' });
	} catch {
		format = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', hour: 'numeric', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' });
	}
	const days = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
	return (value) => {
		const parts = Object.fromEntries(format.formatToParts(new Date(value)).map(({ type, value: part }) => [type, part]));
		return { day: days[parts.weekday] ?? 0, hour: Number(parts.hour) % 24, date: `${parts.year}-${parts.month}-${parts.day}` };
	};
}

function emptyFigures() {
	return { created: 0, closed: 0, replies: 0, notes: 0, touched: 0, firstResponses: 0, frtMedianMin: null, resolutionMedianMin: null, slaBreaches: 0, reopened: 0, openNow: 0 };
}

/**
 * Figures for one period. `owner(ticket)` and `author(article)` give the key
 * a row is counted under (an agent or a team); null skips it.
 */
function figures({ tickets, articles, events, from, to, now, keyOfTicket, keyOfArticle }) {
	const result = new Map();
	const at = (key) => {
		if (key == null) return null;
		if (!result.has(key)) result.set(key, { ...emptyFigures(), frt: [], resolution: [], touchedIds: new Set() });
		return result.get(key);
	};
	const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
	const firstReply = new Map();
	for (const article of articles) {
		if (article.sender !== 'Agent' || article.internal) continue;
		const seen = firstReply.get(article.ticket_id);
		if (!seen || Date.parse(article.created_at) < Date.parse(seen.created_at)) firstReply.set(article.ticket_id, article);
	}
	for (const ticket of tickets) {
		if (inRange(ticket.created_at, from, to)) {
			const row = at(keyOfTicket(ticket));
			if (row) {
				row.created += 1;
				if (breachedSla(ticket, Math.min(now, to))) row.slaBreaches += 1;
			}
			const reply = firstReply.get(ticket.id);
			const responder = reply ? at(keyOfArticle(reply, ticket)) : null;
			const answeredAt = reply?.created_at ?? ticket.first_response_at;
			if (answeredAt && (responder ?? row)) {
				const target = responder ?? row;
				target.firstResponses += 1;
				target.frt.push((Date.parse(answeredAt) - Date.parse(ticket.created_at)) / MINUTE);
			}
		}
		if (inRange(ticket.close_at, from, to) && CLOSED_TYPES.has(ticket.state_type)) {
			const row = at(keyOfTicket(ticket));
			if (row) {
				row.closed += 1;
				row.resolution.push((Date.parse(ticket.close_at) - Date.parse(ticket.created_at)) / MINUTE);
			}
		}
		if (to >= now && !CLOSED_TYPES.has(ticket.state_type)) {
			const row = at(keyOfTicket(ticket));
			if (row) row.openNow += 1;
		}
	}
	for (const article of articles) {
		if (article.sender !== 'Agent' || !inRange(article.created_at, from, to)) continue;
		const row = at(keyOfArticle(article, byId.get(article.ticket_id)));
		if (!row) continue;
		if (article.internal) row.notes += 1;
		else row.replies += 1;
		row.touchedIds.add(article.ticket_id);
	}
	for (const event of events) {
		if (event.kind !== 'reopen' || !inRange(event.at, from, to)) continue;
		const ticket = byId.get(event.ticket_id);
		const row = at(ticket ? keyOfTicket(ticket) : null);
		if (row) row.reopened += 1;
	}
	for (const row of result.values()) {
		row.touched = row.touchedIds.size;
		row.frtMedianMin = median(row.frt);
		row.resolutionMedianMin = median(row.resolution);
		delete row.frt;
		delete row.resolution;
		delete row.touchedIds;
	}
	return result;
}

/**
 * Productivity for [from, to) and the period of the same length before it.
 * users: Zammad people (id, name, email, user_id); groups: id, name, team_id;
 * teams: id, name. `team` limits every figure to that team's tickets;
 * `agent` (a Zammad person id) turns the totals, days and hours into that person's own.
 */
export function productivity({ tickets: allTickets, articles: allArticles, events: allEvents, users, groups, teams, team = null, agent = null, from, to, now = Date.now(), tz = 'UTC' }) {
	const span = to - from;
	const people = new Map(users.map((user) => [user.id, user]));
	const groupTeam = new Map(groups.map((group) => [group.id, group.team_id ?? null]));
	const teamNames = new Map(teams.map((item) => [item.id, item.name]));
	const linked = new Set(groupTeam.values());
	const teamList = teams.filter((item) => linked.has(item.id)).map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
	const tickets = team ? allTickets.filter((ticket) => groupTeam.get(ticket.group_id) === team) : allTickets;
	const kept = new Set(tickets.map((ticket) => ticket.id));
	const articles = team ? allArticles.filter((article) => kept.has(article.ticket_id)) : allArticles;
	const events = team ? allEvents.filter((event) => kept.has(event.ticket_id)) : allEvents;
	const ticketById = new Map(tickets.map((ticket) => [ticket.id, ticket]));
	const teamOf = (ticket) => (ticket ? groupTeam.get(ticket.group_id) ?? null : null);
	const periods = [{ from, to }, { from: from - span, to: from }];
	const run = (keyOfTicket, keyOfArticle) => periods.map((period) => figures({ tickets, articles, events, ...period, now, keyOfTicket, keyOfArticle }));

	const [totalNow, totalBefore] = run(() => 'all', () => 'all');
	const [agentsNow, agentsBefore] = run((ticket) => ticket.owner_id ?? null, (article) => article.created_by_id ?? null);
	const [teamsNow, teamsBefore] = run(teamOf, (article, ticket) => teamOf(ticket ?? ticketById.get(article.ticket_id)));

	const agentKeys = new Set([...agentsNow.keys()].filter((id) => people.get(id)?.agent !== false));
	// Without a filter every active agent is listed, idle ones too; a team shows only who worked on its tickets.
	if (!team) for (const person of users) if (person.agent && person.active !== false) agentKeys.add(person.id);
	const agents = [...agentKeys].map((id) => {
		const person = people.get(id);
		return {
			id,
			name: person?.name || person?.email || `#${id}`,
			email: person?.email ?? '',
			userId: person?.user_id ?? null,
			...(agentsNow.get(id) ?? emptyFigures()),
			before: agentsBefore.get(id) ?? emptyFigures(),
		};
	}).filter((agent) => agent.created || agent.closed || agent.replies || agent.notes || agent.openNow || agent.before.closed || agent.before.replies || (!team && people.get(agent.id)?.agent))
		.sort((a, b) => b.closed - a.closed || b.replies - a.replies || a.name.localeCompare(b.name));

	const teamRows = [...new Set([...teamsNow.keys(), ...teamsBefore.keys()])].map((id) => ({
		id,
		name: teamNames.get(id) ?? id,
		...(teamsNow.get(id) ?? emptyFigures()),
		before: teamsBefore.get(id) ?? emptyFigures(),
	})).sort((a, b) => b.closed - a.closed || a.name.localeCompare(b.name));

	const zoned = zonedParts(tz);
	const heatmap = Array.from({ length: 7 }, () => Array(24).fill(0));
	const days = new Map();
	const day = (date) => {
		if (!days.has(date)) days.set(date, { date, created: 0, closed: 0, replies: 0 });
		return days.get(date);
	};
	for (let at = from; at < to; at += 86_400_000) day(zoned(at).date);
	const own = (article) => agent == null || article.created_by_id === agent;
	const owned = (ticket) => agent == null || ticket.owner_id === agent;
	for (const article of articles) {
		if (article.sender !== 'Agent' || article.internal || !own(article) || !inRange(article.created_at, from, to)) continue;
		const part = zoned(article.created_at);
		heatmap[part.day][part.hour] += 1;
		day(part.date).replies += 1;
	}
	for (const ticket of tickets) {
		if (!owned(ticket)) continue;
		if (inRange(ticket.created_at, from, to)) day(zoned(ticket.created_at).date).created += 1;
		if (inRange(ticket.close_at, from, to) && CLOSED_TYPES.has(ticket.state_type)) day(zoned(ticket.close_at).date).closed += 1;
	}
	const totals = (agent == null ? totalNow.get('all') : agentsNow.get(agent)) ?? emptyFigures();
	const unassignedOpen = to >= now && agent == null ? tickets.filter((ticket) => !ticket.owner_id && !CLOSED_TYPES.has(ticket.state_type)).length : 0;
	// Everyone who can be picked, whatever the period: the filter lists the whole team.
	const agentList = users.filter((person) => person.agent && person.active !== false)
		.map((person) => ({ id: person.id, name: person.name || person.email || `#${person.id}`, userId: person.user_id ?? null }))
		.sort((a, b) => a.name.localeCompare(b.name));
	return {
		from: new Date(from).toISOString(),
		to: new Date(to).toISOString(),
		totals: { ...totals, unassignedOpen },
		before: (agent == null ? totalBefore.get('all') : agentsBefore.get(agent)) ?? emptyFigures(),
		agent,
		agentList,
		agents,
		teams: teamRows,
		team,
		teamList,
		daily: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
		heatmap,
	};
}
