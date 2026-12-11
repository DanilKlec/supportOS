import { requireUser } from '../_auth.js';
import { bonusStore, readFilters } from './data.js';

export function createBonusCatalogHandler({ authorize = requireUser, store = bonusStore } = {}) {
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
   return send(200, await store().read(filters));
  } catch (error) {
   if (error.status && error.status < 500) return send(error.status, { error: error.message });
   console.warn('bonus_catalog_read_failed');
   // A missing table or function means the migration has not been run yet.
   if (error.storageCode === 'PGRST202' || error.storageCode === 'PGRST205') return send(503, { error: 'Справочник бонусов ещё не создан в базе: выполните миграцию bonus_catalog.' });
   return send(503, { error: 'Справочник бонусов временно недоступен.' });
  }
 };
}
export default createBonusCatalogHandler();
