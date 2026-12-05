import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

export function securityMetadata(req, env) {
 const agent = typeof req.headers?.['user-agent'] === 'string' ? req.headers['user-agent'].slice(0,512) : '';
 // Vercel overwrites its own header; never trust arbitrary X-Forwarded-For.
 const candidate = env.VERCEL === '1' ? req.headers?.['x-vercel-forwarded-for'] : req.socket?.remoteAddress;
 const ip = typeof candidate === 'string' ? candidate.split(',')[0].trim() : '';
 const source = sourcePage(req.headers?.referer);
 if (!isIP(ip)) return {agent,ipHash:null,ip:null,source};
 const secret = env.SECURITY_AUDIT_SECRET || env.SUPABASE_SERVICE_ROLE_KEY;
 if (!secret) throw Object.assign(new Error('Не настроен серверный ключ журнала безопасности'),{status:503});
 return {agent,ipHash:createHmac('sha256',secret).update(ip).digest('hex'),ip,source};
}

/** The page the request came from: address and path, without query or fragment. */
export function sourcePage(referer) {
 if (typeof referer !== 'string' || !referer) return null;
 try {
  const url = new URL(referer);
  if (!['http:','https:'].includes(url.protocol)) return null;
  return (url.origin + url.pathname).slice(0,300);
 } catch { return null; }
}
