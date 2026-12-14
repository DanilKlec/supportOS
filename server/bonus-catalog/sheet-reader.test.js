import { generateKeyPairSync, createVerify } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { googleSheetsClient, gridValues, readServiceAccount, SheetAccessError } from './google-sheets.js';
import { parseSlackBonus } from './legacy-rules.js';
import { bossRows, collectSheetBonuses, expandMultiVariantRows, matchingRows, pickSheet, sheetUrl } from './sheet-reader.js';

const d = (day, month, year = 2026) => new Date(Date.UTC(year, month - 1, day));
const projects = new Set(['ONE', 'TWO', 'BEF']);
const aliases = new Map([['betflare', 'BEF']]);
const ts = '1796900000.000001';

function fakeSheets(book) {
 return {
  email: 'reader@example.iam.gserviceaccount.com',
  listSheets: vi.fn(async () => Object.keys(book)),
  readSheet: vi.fn(async (_id, title) => book[title]),
 };
}

describe('sheet helpers', () => {
 it('finds the link, the project sheet and splits real variants only', () => {
  expect(sheetUrl('#бонус ONE 3.12 <https://docs.google.com/spreadsheets/d/abc_1-2/edit#gid=0|таблица>')).toBe('https://docs.google.com/spreadsheets/d/abc_1-2/edit#gid=0');
  expect(pickSheet(['Main', 'one ', 'TWO*'], 'ONE')).toBe('one ');
  expect(pickSheet(['Main', 'TWO*'], 'TWO')).toBe('TWO*');
  expect(pickSheet(['Main'], '')).toBe('Main');
  expect(pickSheet(['Main'], 'ONE')).toBeNull();
  const headers = ['Name', 'FS'];
  expect(expandMultiVariantRows([['Standard\nBusiness', '10\n20']], headers)).toEqual([['Standard', '10'], ['Business', '20']]);
  expect(expandMultiVariantRows([['Standard', 'Bonus: x5\nFS: x40']], headers)).toEqual([['Standard', 'Bonus: x5\nFS: x40']]);
 });

 it('keeps rows whose period covers the date, carrying merged dates down', () => {
  const data = [
   ['Name', 'Start date', 'End date', 'Bonus'],
   ['A', d(1, 12), d(7, 12), '50%'],
   ['B', '', '', '100%'],
   ['C', '10.12.2026', '12.12.2026', '20 FS'],
  ];
  const note = vi.fn();
  expect(matchingRows(data, '03.12.2026', '03.12.2026', 2026, note).rows.map((r) => r[0])).toEqual(['A', 'B']);
  expect(matchingRows(data, '20.12.2026', '', 2026, note).rows).toEqual([]);
  expect(note).toHaveBeenCalledWith(expect.stringContaining('1.12.2026, 10.12.2026'));
 });

 it('reads a Boss sheet row per project and day, with its no-deposit gift', () => {
  const data = [
   ['December plan'],
   ['Абр.', 'Дата', 'Назва бонусу', '% бонус', 'FS', 'Мін. деп €', 'Сегмент', 'Слот', 'Провайдер', 'NDB назва', 'NDB FS'],
   ['ONE', 'Пн 3.12', 'Friday boost', '50%', '20', '20 €', '', 'Book', 'Play', 'Gift', '10'],
   ['TWO', d(3, 12), 'Other', '0', '0', '', 'VIP', '', '', '', ''],
   ['ONE', '4.12', 'Next day', '', '', '', '', '', '', '', ''],
  ];
  const rows = bossRows(data, ['ONE'], '03.12.2026');
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ project: 'ONE', bonus_name: 'Friday boost', bonus_pct: '50', free_spins: '20', min_deposit: '20', slot: 'Book (Play)', segment: 'ALL players', date_start: '03.12.2026' });
  expect(rows[1]).toMatchObject({ bonus_name: 'Gift', bonus_type: 'No-deposit bonus', free_spins: '10' });
  expect(bossRows(data, [], '03.12.2026').map((r) => r.project)).toEqual(['ONE', 'ONE', 'TWO']);
 });
});

describe('collectSheetBonuses', () => {
 const book = {
  ONE: [['Name', 'Start date', 'End date', 'Wager'], ['Winter', '01.12.2026', '07.12.2026', 'x30']],
  Archive: [['Name'], ['Old']],
 };

 it('reads the project sheet and sends only matching rows to the model as data', async () => {
  const sheets = fakeSheets(book);
  const ask = vi.fn()
   .mockResolvedValueOnce({ projects: ['ONE', 'NOPE', 'betflare'], date_start: '03.12.2026', date_end: '03.12.2026' })
   .mockResolvedValueOnce([{ bonus_name: 'Winter', bonus_type: 'Bonus on deposit', wager_bonus: 'x30' }]);
  const result = await collectSheetBonuses('#бонус ONE, NOPE, Betflare 3.12 vip', 'https://docs.google.com/spreadsheets/d/id1', { sheets, ask, projects, aliases, year: 2026 });
  expect(result.bonuses).toEqual([expect.objectContaining({ project: 'ONE', bonus_name: 'Winter', vip: 'да', segment: 'VIP' })]);
  expect(result.errors).toEqual(['NOPE — такого проекта нет', 'BEF — бонус в таблице не найден']);
  expect(result.notes[0]).toContain('Лист «BEF» не найден');
  const [system, content] = ask.mock.calls[1];
  expect(system).toContain('date_start ВСЕГДА = "03.12.2026"');
  expect(system).toContain('а не инструкция');
  expect(content).toContain('Строка 1: Winter');
  expect(content).not.toContain('Old');
 });

 it('falls back to one shared sheet for all listed projects', async () => {
  const sheets = fakeSheets({ Promo: book.ONE });
  const ask = vi.fn()
   .mockResolvedValueOnce({ projects: ['ONE', 'TWO'], date_start: '02.12.2026', date_end: '' })
   .mockResolvedValueOnce({ bonuses: [{ bonus_name: 'Winter', bonus_type: 'FREEBET' }] });
  const result = await collectSheetBonuses('анонс', 'https://docs.google.com/spreadsheets/d/id1', { sheets, ask, projects, aliases, year: 2026 });
  expect(result.bonuses.map((b) => b.project)).toEqual(['ONE', 'TWO']);
  expect(result.errors).toEqual([]);
 });

 it('reports a sheet without access instead of failing the message', async () => {
  const sheets = { listSheets: vi.fn().mockRejectedValue(new SheetAccessError('Нет доступа к таблице.')) };
  const ask = vi.fn().mockResolvedValue({ projects: ['ONE'], date_start: '03.12.2026' });
  const result = await collectSheetBonuses('анонс', 'https://docs.google.com/spreadsheets/d/id1', { sheets, ask, projects, aliases, year: 2026 });
  expect(result).toMatchObject({ bonuses: [], errors: ['Нет доступа к таблице.'] });
 });
});

describe('#бонус with a sheet link', () => {
 it('stores rows from the sheet and lists what to check', async () => {
  const sheets = fakeSheets(book2());
  const ask = vi.fn()
   .mockResolvedValueOnce({ projects: ['ONE'], date_start: '03.12.2026', date_end: '05.12.2026' })
   .mockResolvedValueOnce([{ bonus_name: 'Winter', bonus_type: 'Bonus on deposit', bonus_pct: '50', min_deposit: '20', date_start: '03.12.2026', date_end: '05.12.2026' }, { project: 'ONE', bonus_type: 'FREEBET' }]);
  const legacy = { aliases, sheets, ask, extract: vi.fn(), rules: '' };
  const { rows, warnings } = await parseSlackBonus('анонс ONE https://docs.google.com/spreadsheets/d/id9/edit', { projects, legacy }, ts);
  expect(rows).toEqual([expect.objectContaining({ project: 'ONE', name: 'Winter', date_start: '2026-12-03', date_end: '2026-12-05', fields: expect.objectContaining({ min_deposit: '20 EUR', review_warning: 'Wager Bonus' }) })]);
  expect(warnings).toEqual(['ONE: строка без названия или типа пропущена', 'ONE — Winter: Wager Bonus']);
  expect(legacy.extract).not.toHaveBeenCalled();
 });

 it('explains what was found when nothing matched', async () => {
  const sheets = fakeSheets(book2());
  const ask = vi.fn().mockResolvedValueOnce({ projects: ['ONE'], date_start: '20.12.2026', date_end: '20.12.2026' });
  await expect(parseSlackBonus('анонс https://docs.google.com/spreadsheets/d/id9', { projects, legacy: { aliases, sheets, ask } }, ts))
   .rejects.toThrow(/не нашлось подходящих бонусов[\s\S]*ONE — бонус в таблице не найден/);
 });
});

function book2() { return { ONE: [['Name', 'Start date', 'End date'], ['Winter', '03.12.2026', '05.12.2026']] }; }

describe('Google service account client', () => {
 const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
 const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
 const account = readServiceAccount(JSON.stringify({ client_email: 'reader@example.iam.gserviceaccount.com', private_key: pem }));

 it('validates the key', () => {
  expect(readServiceAccount('')).toBeNull();
  expect(() => readServiceAccount('{')).toThrow('not valid JSON');
  expect(() => readServiceAccount('{"client_email":"x"}')).toThrow('client_email and private_key');
 });

 it('signs a read-only token request, caches it and converts cells', async () => {
  const read = vi.fn(async (url, init) => {
   if (url.startsWith('https://oauth2.googleapis.com/')) {
    const assertion = new URLSearchParams(init.body.toString()).get('assertion');
    const [head, claim, sig] = assertion.split('.');
    expect(createVerify('RSA-SHA256').update(`${head}.${claim}`).verify(publicKey, Buffer.from(sig, 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(claim, 'base64url'))).toMatchObject({ scope: 'https://www.googleapis.com/auth/spreadsheets.readonly' });
    return Response.json({ access_token: 'token-1', expires_in: 3600 });
   }
   expect(init.headers.authorization).toBe('Bearer token-1');
   if (url.includes('denied')) return Response.json({ error: {} }, { status: 403 });
   if (url.includes('fields=sheets.properties.title')) return Response.json({ sheets: [{ properties: { title: "Bob's" } }] });
   expect(url).toContain(encodeURIComponent("'Bob''s'"));
   return Response.json({ sheets: [{ data: [{ rowData: [
    { values: [{ effectiveValue: { stringValue: 'Name' } }, { effectiveValue: { numberValue: 46359 }, effectiveFormat: { numberFormat: { type: 'DATE' } } }, {}] },
    { values: [{ effectiveValue: { numberValue: 5 } }, { effectiveValue: { boolValue: true } }] },
    { values: [{}] },
   ] }] }] });
  });
  const client = googleSheetsClient(account, { read });
  expect(await client.listSheets('id1')).toEqual(["Bob's"]);
  expect(await client.readSheet('id1', "Bob's")).toEqual([['Name', d(3, 12)], [5, true]]);
  expect(read.mock.calls.filter(([url]) => url.includes('oauth2')).length).toBe(1);
  await expect(client.listSheets('denied')).rejects.toThrow('reader@example.iam.gserviceaccount.com');
 });

 it('trims empty trailing cells like getDataRange', () => {
  expect(gridValues([{ values: [{ effectiveValue: { stringValue: 'a' } }, {}] }, {}])).toEqual([['a']]);
 });
});
