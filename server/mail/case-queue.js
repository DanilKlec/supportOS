import { db } from '../supabase-rest.js';

const columns = 'mailbox_id,gmail_thread_id,case_number,status,assignee_id,player_email,player_name,subject,snippet,tag_ids,inbound_count,reply_count,first_inbound_at,last_inbound_at,first_reply_at,last_reply_at,closed_at,team_id';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const threadId = /^[a-z0-9_-]{1,1600}$/i;
const normalize = (name) => name.trim().toLowerCase();

/** Mailbox ACL is established by the caller. Query a ranked row per URL-safe batch,
 * not a page of the UI queue. Older unanswered arrivals never disappear from rank. */
export async function nextMailCase(env, mailboxes, names = [], exclude = '', read = db) {
 const ids = [...mailboxes.keys()].filter((id) => uuid.test(id));
 if (!ids.length) return null;
 let teams = [];
 if (names.length) {
  const wanted = new Set(names.map(normalize));
  teams = (await read(env, 'supportos_teams?select=id,name') ?? [])
   .filter((team) => uuid.test(team.id) && wanted.has(normalize(team.name))).map((team) => team.id);
  if (!teams.length) return null;
 }
 const [box, thread] = exclude.startsWith('mail:') ? exclude.slice(5).split(':') : [];
 let best = null;
 const due = (row) => row.last_inbound_at ? Date.parse(row.last_inbound_at) : Number.POSITIVE_INFINITY;
 const order = (a, b) => due(a) - due(b) ||
  Date.parse(a.first_inbound_at) - Date.parse(b.first_inbound_at) ||
  a.mailbox_id.localeCompare(b.mailbox_id) || a.gmail_thread_id.localeCompare(b.gmail_thread_id);
 for (let start = 0; start < ids.length; start += 100) {
  const query = new URLSearchParams({
   select: columns, mailbox_id: 'in.(' + ids.slice(start, start + 100).join(',') + ')',
   status: 'eq.open', assignee_id: 'is.null', first_inbound_at: 'not.is.null',
   order: 'last_inbound_at.asc.nullslast,first_inbound_at.asc,mailbox_id.asc,gmail_thread_id.asc', limit: '1',
  });
  if (teams.length) query.set('team_id', 'in.(' + teams.join(',') + ')');
  if (uuid.test(box ?? '') && threadId.test(thread ?? ''))
   query.set('or', '(mailbox_id.neq.' + box + ',gmail_thread_id.neq.' + thread + ')');
  const [candidate] = await read(env, 'supportos_mail_threads?' + query) ?? [];
  if (candidate && (!best || order(candidate, best) < 0)) best = candidate;
 }
 return best;
}
