export class BonusInputError extends Error {}

const MAX_ROWS = 100;
const clean = (s) => s.normalize('NFKC').trim();
const aliases = {
 project: ['проекты','проект','projects','project'],
 name: ['название','бонус','bonus','name','bonus_name'],
 bonus_type: ['тип','тип бонуса','type','bonus_type'],
 segment: ['сегмент','сегмент игроков','segment'],
 date_start: ['начало','дата начала','date_start','start'],
 date_end: ['конец','дата окончания','date_end','end'],
 accrual: ['начисление','тип начисления','accrual'],
 extra: ['доп. параметры','дополнительные условия','extra'],
 free_spins: ['фриспины','free spins','fs','free_spins'],
 bonus_pct: ['бонус (%)','процент','bonus_pct'],
 min_deposit: ['мин. депозит','мин депозит','min deposit','min_deposit'],
 wager_bonus: ['вейджер бонуса','wager bonus','wager_bonus'],
 wager_fs: ['вейджер фриспинов','wager fs','wager_fs'],
 max_bonus: ['макс. бонус','max bonus amount','max_bonus'],
 max_release_bonus: ['max release for bonus','max_release_bonus'],
 max_win_fs: ['max win for fs','max_win_fs'],
 max_release_fs: ['max release for fs','max_release_fs'],
 slot: ['слот','slot'],
 bet_size: ['ставка','размер ставки','bet_size'],
 notes: ['условия','примечания','notes'],
};
const known = new Map(Object.entries(aliases).flatMap(([key, values]) => values.map((v) => [v, key])));
function fail(message) { throw new BonusInputError(message); }
function normalizeValue(value, label, max) {
 if (typeof value !== 'string' && typeof value !== 'number') fail(`Поле «${label}» должно быть текстом или числом.`);
 const text = clean(String(value));
 if (text.length > max || /[\u0000-\u0008\u000b-\u001f\u007f]/u.test(text)) fail(`Проверьте длину и символы поля «${label}».`);
 return text;
}

function date(value, label) {
 if (!value) return null;
 const dmy = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value);
 const iso = dmy ? `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}` : value;
 if (!/^(?:19|20)\d{2}-\d{2}-\d{2}$/.test(iso)) fail(`Укажите ${label} как ДД.ММ.ГГГГ или ГГГГ-ММ-ДД.`);
 const parsed = new Date(iso + 'T00:00:00Z');
 if (Number.isNaN(+parsed) || parsed.toISOString().slice(0, 10) !== iso) fail(`Некорректная дата: ${label}.`);
 return iso;
}

function parseBlocks(text) {
 if (text.startsWith('{') || text.startsWith('[') || text.startsWith('```')) {
  const raw = text.replace(/^```(?:json)?\s*\n/i, '').replace(/\n```\s*$/, '');
  let value;
  try { value = JSON.parse(raw); } catch { fail('Некорректный JSON. Проверьте поля или отправьте строки «Поле: значение».'); }
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return Array.isArray(value.bonuses) ? value.bonuses : [value];
  fail('Ожидается объект или массив бонусов.');
 }
 return text.split(/^\s*---\s*$/m).map((block) => {
  const row = Object.create(null);
  let last;
  for (const source of block.split(/\r?\n/)) {
   const line = source.trim().replace(/^[-•]\s*/, '');
   if (!line) continue;
   // Allow Slack bold wrapping around labels, without interpreting the body as markup.
   const parsed = /^\*?([^:*]{1,55})(?:\*?:\*?)\s*(.*)$/.exec(line);
   if (!parsed && last === 'notes') { row.notes += '\n' + line; continue; }
   const key = parsed && known.get(clean(parsed[1]).toLowerCase());
   if (!key) fail('Неизвестная строка. Используйте «Название: …», «Проекты: …», «Тип: …» и остальные поля по шаблону.');
   if (Object.hasOwn(row, key)) fail('Одно поле указано дважды. Разделяйте разные бонусы строкой ---.');
   row[key] = parsed[2];
   last = key;
  }
  return row;
 });
}

/** aliases: lower-case project name -> code, e.g. «betflare» -> BEF. */
export function parseBonusCommand(payload, projectSet, aliases = new Map()) {
 const text = clean(String(payload ?? ''));
 if (!text || text.length > 24_000) fail('Добавьте условия бонуса текстом (до 24 000 символов).');
 if (/docs\.google\.com\/spreadsheets/i.test(text)) fail('Google Таблицы не читаются. Вставьте условия бонуса текстом.');
 const blocks = parseBlocks(text);
 if (!blocks.length || blocks.length > MAX_ROWS) fail('В одной команде допустимо от 1 до 100 бонусов.');
 const rows = [];
 for (const block of blocks) {
  if (!block || typeof block !== 'object' || Array.isArray(block)) fail('У каждого бонуса должны быть поля.');
  const values = Object.create(null);
  if (block.fields !== undefined && (!block.fields || typeof block.fields !== 'object' || Array.isArray(block.fields))) fail('Некорректный объект полей.');
  for (const [label, value] of [...Object.entries(block), ...Object.entries(block.fields ?? {})]) {
   if (label === 'fields') continue;
   const key = known.get(clean(label).toLowerCase());
   if (!key || Object.hasOwn(values, key)) fail('Неизвестное или дублированное поле бонуса.');
   values[key] = key === 'project' && Array.isArray(value)
    ? value.map((v) => normalizeValue(v, 'проект', 30)).join(',')
    : normalizeValue(value, label, key === 'name' ? 180 : 2000);
  }
  const { project, name, bonus_type, segment, date_start, date_end, ...fields } = values;
  if (!project || !name || !bonus_type) fail('Обязательные поля: «Проекты», «Название», «Тип».');
  if (bonus_type.length > 80 || segment?.length > 180) fail('Слишком длинный тип бонуса или сегмент.');
  // «ego.games» is written with a dot; its code in SupportOS is EGO-GAMES.
  const projects = [...new Set(project.split(/[\s,;/]+/).filter(Boolean)
   .map((code) => aliases.get(code.toLowerCase()) ?? code.toUpperCase().replaceAll('.', '-')))];
  if (!projects.length || projects.some((code) => !projectSet.has(code))) fail('В команде есть неизвестный код проекта.');
  const start = date(date_start, 'начало'), end = date(date_end, 'конец');
  if ((start && !end) || (!start && end)) fail('Укажите обе даты или оставьте обе пустыми.');
  if (start && start > end) fail('Дата окончания раньше даты начала.');
  for (const code of projects) {
   rows.push({ project: code, name, bonus_type, segment: segment ?? '', date_start: start, date_end: end, fields });
   if (rows.length > MAX_ROWS) fail('С учётом проектов в одной команде максимум 100 записей.');
  }
 }
 return rows;
}
