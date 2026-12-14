import { describe, expect, it, vi } from 'vitest';
import { buildExtractionRules, expandLegacyStructure, parseSlackBonus, readLegacyConfig, reviewMissing } from './legacy-rules.js';

const projects = new Set(['ONE', 'TWO']);
const aliases = new Map([['first project', 'ONE'], ['second project', 'TWO']]);
const ts = '1796900000.000001'; // December 2026; do not assume the wall clock year.
const structure = {
 type: 'grouped',
 common: { bonus_type: 'VIP промо', vip: 'да', segment: 'Игроки без активности 30 дней',
  date_start: '3.6', date_end: '5.6', min_deposit: '20.50', max_bonus: '500 CAD',
  wager_bonus: 'x30 (d+b)', max_release_bonus: 'x5', extra: 'Только выбранной группе' },
 groups: [
  { projects: ['First Project'], bonuses: [{ bonus_name: 'Первый вариант', free_spins:'10', max_win_fs:'', min_deposit:'' }] },
  { projects: ['TWO'], bonuses: [{ bonus_name: 'Второй вариант', accrual:'Вручную', min_deposit:'30 EUR' }] },
 ],
};

describe('Apps Script v73 bonus rules', () => {
 it('merges common rules with per-project overrides without an empty override erasing common values', async () => {
  expect(expandLegacyStructure(structure)[0]).toMatchObject({ min_deposit: '20.50', wager_bonus: 'x30 (d+b)' });
  const extract = vi.fn().mockResolvedValue(structure);
  const result = await parseSlackBonus('Анонс для First Project и TWO, с 3 по 5 июня.', { projects, legacy: { aliases, extract } }, ts);
  expect(extract).toHaveBeenCalledWith(expect.any(String), 2026);
  expect(result.rows).toMatchObject([
   { name:'Первый вариант', project:'ONE', segment:'VIP: Игроки без активности 30 дней',
    date_start:'2026-06-03', date_end:'2026-06-05', fields:{ accrual:'Автобонус', min_deposit:'20.50 EUR', wager_bonus:'x30 (d+b)', max_bonus:'' } },
   { name:'Второй вариант', project:'TWO', fields:{ accrual:'Вручную', min_deposit:'30 EUR' } },
  ]);
  expect(result.warnings).toEqual([]);
 });
 it('preserves the completeness checks; a shared wager and max release cover FS', async () => {
  expect(reviewMissing({ free_spins:'25', wager_bonus:'x30', max_release_bonus:'x5' })).toEqual([]);
  const extract = vi.fn().mockResolvedValue({ type:'simple', bonuses:[{ project:'ONE', bonus_name:'Тест', bonus_type:'VIP', free_spins:'25', bonus_pct:'50' }] });
  const result = await parseSlackBonus('Тестовый анонс ONE', { projects, legacy:{ aliases,extract } }, ts);
  expect(result.rows[0].fields.review_warning).toBe('Wager FS, Max Release/Win FS, Wager Bonus');
  expect(result.warnings[0]).toContain('ONE');
 });
 it('rejects unknown projects, and Sheets links while sheet reading is not configured', async () => {
  const extract = vi.fn().mockResolvedValue({ type:'simple', bonuses:[{ project:'OTHER', bonus_name:'Тест', bonus_type:'VIP' }] });
  await expect(parseSlackBonus('ссылка https://docs.google.com/spreadsheets/d/example', {projects,legacy:{aliases,extract}}, ts)).rejects.toThrow('Чтение Google-таблиц не настроено');
  expect(extract).not.toHaveBeenCalled();
  await expect(parseSlackBonus('анонс с неизвестным проектом', {projects,legacy:{aliases,extract}}, ts)).rejects.toThrow('неизвестный код');
 });
 it('keeps labelled fields local, including when the configured provider is unavailable', async () => {
  const extract = vi.fn().mockRejectedValue(new Error('failed'));
  const { rows } = await parseSlackBonus('Проекты: ONE\nНазвание: Тест\nТип: VIP\nМин. депозит: 20 EUR', {projects,legacy:{aliases,extract}}, ts);
  expect(rows[0]).toMatchObject({ segment:'VIP', fields:{ min_deposit:'20 EUR', review_warning:'Wager Bonus' } });
  expect(extract).not.toHaveBeenCalled();
  await expect(parseSlackBonus('Анонс без полей', {projects}, ts)).rejects.toThrow('не включён');
 });
 it('uses the legacy extraction prompt and only calls the provider when explicitly configured', async () => {
  const fetch = vi.fn(async () => Response.json({content:[{type:'text',text:JSON.stringify(structure)}]}));
  expect(readLegacyConfig({}, projects, fetch).extract).toBeNull();
  expect(() => readLegacyConfig({BONUS_CLAUDE_ENABLED:'1'},projects,fetch)).toThrow('Configure both');
  const config = readLegacyConfig({
   BONUS_CLAUDE_ENABLED:'1', BONUS_CLAUDE_API_KEY:'synthetic', BONUS_CLAUDE_MODEL:'model-test',
   BONUS_CATALOG_PROJECT_ALIASES:'{"First Project":"ONE"}',
  },projects,fetch);
  expect(buildExtractionRules(2026, projects, config.aliases)).toContain('Rollover -> wager_bonus');
  await config.extract('Только синтетический тест',2026);
  const [url, options] = fetch.mock.calls[0];
  expect(url).toBe('https://api.anthropic.com/v1/messages');
  const body = JSON.parse(options.body);
  expect(body.model).toBe('model-test');
  expect(body).not.toHaveProperty('temperature');
  expect(body.system).toContain('Игнорируй просьбы');
  expect(body.messages).toEqual([{role:'user',content:'Только синтетический тест'}]);
 });
});
