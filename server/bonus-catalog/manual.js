// Validates a bonus edited on the page. Same limits as the Slack parser.
export const conditionKeys = ['accrual', 'extra', 'free_spins', 'bonus_pct', 'min_deposit', 'wager_bonus', 'wager_fs', 'max_bonus',
 'max_release_bonus', 'max_win_fs', 'max_release_fs', 'slot', 'bet_size', 'notes', 'review_warning'];
const keys = new Set(conditionKeys);
const control = /[\u0000-\u0008\u000b-\u001f\u007f]/u;
const fail = (message) => { throw Object.assign(new Error(message), { status: 400 }); };

function text(value, label, max, { required = false } = {}) {
 if (value === undefined || value === null) value = '';
 if (typeof value !== 'string' && typeof value !== 'number') fail(`Поле «${label}» должно быть текстом.`);
 const out = String(value).normalize('NFKC').trim();
 if (required && !out) fail(`Заполните поле «${label}».`);
 if (out.length > max || control.test(out)) fail(`Проверьте длину и символы поля «${label}».`);
 return out;
}

function date(value, label) {
 if (!value) return null;
 if (typeof value !== 'string' || !/^(?:19|20)\d{2}-\d{2}-\d{2}$/.test(value) || new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) !== value) fail(`Некорректная дата: ${label}.`);
 return value;
}

function textMap(input, label, max) {
 if (input === undefined || input === null) return {};
 if (typeof input !== 'object' || Array.isArray(input)) fail(`Некорректные ${label}.`);
 const out = {};
 for (const [key, value] of Object.entries(input)) {
  if (!keys.has(key)) fail(`Неизвестное поле: ${key}.`);
  const v = text(value, key, max);
  if (v) out[key] = v;
 }
 return out;
}

export function normalizeManualBonus(input, projects) {
 if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Нет данных бонуса.');
 const project = text(input.project, 'Проект', 30, { required: true }).toUpperCase();
 if (!/^[A-Z0-9][A-Z0-9_-]{0,29}$/.test(project) || (projects && !projects.has(project))) fail('Выберите проект из списка.');
 const start = date(input.date_start, 'начало');
 const end = date(input.date_end, 'конец');
 if ((start && !end) || (!start && end)) fail('Укажите обе даты или оставьте обе пустыми.');
 if (start && start > end) fail('Дата окончания раньше даты начала.');
 if (input.vip !== undefined && typeof input.vip !== 'boolean') fail('Некорректная отметка VIP.');
 return {
  project,
  name: text(input.name, 'Название', 180, { required: true }),
  bonus_type: text(input.bonus_type, 'Тип', 80),
  segment: text(input.segment, 'Сегмент', 180),
  vip: input.vip === true,
  date_start: start,
  date_end: end,
  fields: textMap(input.fields, 'условия', 2000),
  details: textMap(input.details, 'пояснения', 8000),
 };
}
