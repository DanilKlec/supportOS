// Turns a BonusHub backup (Админка → Резервная копия → JSON) into SQL for the
// Supabase SQL Editor. Moves only bonuses; existing ones (same project, name and
// start) are skipped, so running it twice is safe.
//
//   node scripts/bonushub-to-sql.mjs bonushub-backup.json > bonushub-import.sql
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const conditionKeys = ['accrual', 'extra', 'free_spins', 'bonus_pct', 'min_deposit', 'wager_bonus', 'wager_fs', 'max_bonus',
 'max_release_bonus', 'max_win_fs', 'max_release_fs', 'slot', 'bet_size'];
const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
const code = (v) => str(v).toUpperCase().replace(/[^A-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);

export function convertBonus(b) {
 const fields = {};
 for (const key of conditionKeys) if (str(b[key])) fields[key] = str(b[key]).slice(0, 2000);
 // BonusHub custom fields have no column here: keep them readable in the notes.
 const custom = Object.entries(b.custom ?? {}).filter(([, v]) => str(v)).map(([k, v]) => `${k}: ${str(v)}`);
 if (custom.length) fields.notes = custom.join('\n').slice(0, 2000);
 const details = {};
 for (const [key, value] of Object.entries(b.notes ?? {})) if (str(value)) details[key] = str(value).slice(0, 8000);
 const start = str(b.date_start).slice(0, 10) || null;
 const end = str(b.date_end).slice(0, 10) || null;
 return {
  project: code(b.project), name: str(b.name).slice(0, 180) || '—', bonus_type: str(b.bonus_type).slice(0, 80),
  segment: str(b.segment).slice(0, 180), vip: b.vip === true,
  // The catalogue needs both dates or none; a single date becomes a one-day period.
  date_start: start ?? end, date_end: end ?? start,
  fields, details, archived: b.archived === true,
  created_by: str(b.created_by).slice(0, 120) || 'BonusHub', created_at: b.created_at || null, updated_at: b.updated_at || null,
 };
}

export function toSql(bonuses, chunk = 200) {
 const rows = bonuses.map(convertBonus).filter((r) => /^[A-Z0-9][A-Z0-9_-]{0,29}$/.test(r.project)
  && !(r.date_start && r.date_end && r.date_start > r.date_end));
 const out = ['-- Перенос бонусов из BonusHub в справочник SupportOS. Повторный запуск дублей не создаёт.', 'begin;'];
 for (let i = 0; i < rows.length; i += chunk) {
  out.push(`select public.supportos_bonus_import($bonushub$${JSON.stringify(rows.slice(i, i + chunk))}$bonushub$::jsonb);`);
 }
 out.push('commit;', `-- Бонусов в файле: ${rows.length} из ${bonuses.length}.`,
  "select count(*) as imported from public.supportos_bonus_catalog where source = 'import';");
 return { sql: out.join('\n') + '\n', kept: rows.length, skipped: bonuses.length - rows.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const file = process.argv[2];
 if (!file) { console.error('node scripts/bonushub-to-sql.mjs <backup.json>'); process.exit(1); }
 const data = JSON.parse(await readFile(file, 'utf8'));
 const bonuses = data.tables?.bonuses ?? data.bonuses ?? (Array.isArray(data) ? data : null);
 if (!Array.isArray(bonuses)) { console.error('В файле нет таблицы bonuses.'); process.exit(1); }
 const { sql, kept, skipped } = toSql(bonuses);
 process.stdout.write(sql);
 console.error(`Бонусов: ${kept}, пропущено с ошибками: ${skipped}.`);
}
