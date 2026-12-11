import { requireUser } from '../_auth.js';
import { bonusPool, readCatalog, readFilters } from './data.js';

export function createBonusCatalogHandler({ authorize = requireUser, pool = bonusPool } = {}) {
 return async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const send = (status, data) => { res.statusCode = status; res.end(JSON.stringify(data)); };
  if (req.method !== 'GET') {
   res.setHeader('Allow', 'GET');
   return send(405, { error: 'Метод не поддерживается.' });
  }
  try {
   await authorize(req, { permission: 'bonuses.read' });
   const filters = readFilters(new URL(req.url ?? '/', 'http://localhost'));
   return send(200, await readCatalog(pool(), filters));
  } catch (error) {
   if (error.status) return send(error.status, { error: error.message });
   console.warn('bonus_catalog_read_failed');
   return send(503, { error: 'Справочник бонусов временно недоступен.' });
  }
 };
}
export default createBonusCatalogHandler();
