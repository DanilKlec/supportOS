import { createSign } from 'node:crypto';

// Read-only Google Sheets access through a service account key (BONUS_GOOGLE_SA_JSON).
// The sheet must be shared with the service account email as a viewer.

const b64url = (value) => Buffer.from(value).toString('base64url');
const serialToDate = (n) => new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86_400_000);

export class SheetAccessError extends Error {}

export function readServiceAccount(raw) {
 if (!raw) return null;
 let key;
 try { key = JSON.parse(raw); } catch { throw new Error('BONUS_GOOGLE_SA_JSON is not valid JSON'); }
 if (typeof key?.client_email !== 'string' || typeof key?.private_key !== 'string' || !key.private_key.includes('PRIVATE KEY')) {
  throw new Error('BONUS_GOOGLE_SA_JSON needs client_email and private_key');
 }
 return { email: key.client_email, privateKey: key.private_key };
}

export function googleSheetsClient(account, { read = fetch, now = Date.now } = {}) {
 let cached = null;

 async function token() {
  if (cached && cached.exp > now() + 60_000) return cached.token;
  const iat = Math.floor(now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
   iss: account.email, scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
   aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600,
  }));
  const signature = createSign('RSA-SHA256').update(`${head}.${claim}`).sign(account.privateKey).toString('base64url');
  const response = await read('https://oauth2.googleapis.com/token', {
   method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
   headers: { 'content-type': 'application/x-www-form-urlencoded' },
   body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${signature}` }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || typeof body?.access_token !== 'string') throw new Error('Google token HTTP ' + response.status);
  cached = { token: body.access_token, exp: now() + (Number(body.expires_in) || 3600) * 1000 };
  return cached.token;
 }

 async function api(path) {
  const response = await read('https://sheets.googleapis.com/v4/spreadsheets/' + path, {
   redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { authorization: 'Bearer ' + await token() },
  });
  const body = await response.json().catch(() => null);
  if (response.status === 403 || response.status === 404) {
   throw new SheetAccessError(`Нет доступа к таблице. Откройте её на чтение для ${account.email}.`);
  }
  if (!response.ok) throw new Error('Google Sheets HTTP ' + response.status);
  return body;
 }

 return {
  email: account.email,
  /** Sheet titles in table order. */
  async listSheets(id) {
   const body = await api(`${encodeURIComponent(id)}?fields=sheets.properties.title`);
   return (body?.sheets ?? []).map((s) => String(s?.properties?.title ?? ''));
  },
  /** Values like Apps Script getDataRange().getValues(): dates as UTC Date, numbers as numbers, empty as ''. */
  async readSheet(id, title) {
   const range = encodeURIComponent(`'${title.replace(/'/g, "''")}'`);
   const fields = 'sheets(data(rowData(values(effectiveValue,effectiveFormat(numberFormat(type))))))';
   const body = await api(`${encodeURIComponent(id)}?ranges=${range}&includeGridData=true&fields=${fields}`);
   return gridValues(body?.sheets?.[0]?.data?.[0]?.rowData ?? []);
  },
 };
}

export function gridValues(rowData) {
 let rows = rowData.map((r) => (r?.values ?? []).map((v) => {
  const ev = v?.effectiveValue;
  if (!ev) return '';
  if (ev.numberValue !== undefined) {
   const type = v.effectiveFormat?.numberFormat?.type;
   return type === 'DATE' || type === 'DATE_TIME' ? serialToDate(ev.numberValue) : ev.numberValue;
  }
  if (ev.stringValue !== undefined) return ev.stringValue;
  if (ev.boolValue !== undefined) return ev.boolValue;
  return '';
 }));
 // Trim empty trailing rows and columns, like getDataRange.
 const filled = (c) => c !== '' && c !== undefined && c !== null;
 let last = rows.length;
 while (last > 0 && !rows[last - 1].some(filled)) last--;
 rows = rows.slice(0, last);
 const width = rows.reduce((max, r) => { let w = r.length; while (w > 0 && !filled(r[w - 1])) w--; return Math.max(max, w); }, 0);
 return rows.map((r) => Array.from({ length: width }, (_, i) => (i < r.length ? r[i] : '')));
}
