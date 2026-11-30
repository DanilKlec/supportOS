import { afterEach, expect, it, vi } from 'vitest';
const rbac=vi.hoisted(()=>({loadAccess:vi.fn()}));
vi.mock('./_rbac.js',()=>rbac);
const mfa=vi.hoisted(()=>({requireMfa:vi.fn(async()=>{})}));
vi.mock('./mfa.js',()=>mfa);
import { authorize, requireIdentity, requireUser } from './_auth.js';
const env={SUPABASE_URL:'https://project.supabase.co',SUPABASE_PUBLISHABLE_KEY:'public'};
it('rejects disabled accounts and uses database permissions over legacy admin metadata',async()=>{
 const request={headers:{authorization:'Bearer x.'+Buffer.from(JSON.stringify({sub:'u',session_id:'11111111-1111-4111-8111-111111111111'})).toString('base64url')+'.signature'}};
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({id:'u',app_metadata:{role:'admin',supportos_role:'support'}}))));
 rbac.loadAccess.mockResolvedValue({status:'active',permissions:['work']});
 await expect(requireUser(request,{env,permission:'users.manage'})).rejects.toMatchObject({status:403});
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({id:'u',app_metadata:{role:'admin',disabled:true}}))));
 rbac.loadAccess.mockResolvedValue({status:'disabled',permissions:[]});
 await expect(requireUser(request,{env})).rejects.toMatchObject({status:403});
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();vi.useRealTimers();});

it('shares successful Auth verification on concurrent requests while checking MFA and permissions each time', async () => {
 const now = 1_800_000_000_000;
 vi.useFakeTimers();
 vi.setSystemTime(now);
 const claims = { sub: 'cached-user', session_id: '11111111-1111-4111-8111-111111111111', exp: now / 1000 + 120 };
 const token = 'x.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.sig';
 const request = { headers: { authorization: 'Bearer ' + token } };
 const fetchUser = vi.fn(async () => Response.json({ id: claims.sub }));
 vi.stubGlobal('fetch', fetchUser);
 mfa.requireMfa.mockClear();
 rbac.loadAccess.mockReset().mockResolvedValue({ status: 'active', permissions: ['work'] });

 await Promise.all([requireUser(request, { env }), requireUser(request, { env })]);
 expect(fetchUser).toHaveBeenCalledTimes(1);
 expect(mfa.requireMfa).toHaveBeenCalledTimes(2);
 expect(rbac.loadAccess).toHaveBeenCalledTimes(2);

 rbac.loadAccess.mockResolvedValueOnce({ status: 'disabled', permissions: [] });
 await expect(requireUser(request, { env })).rejects.toMatchObject({ status: 403 });
 mfa.requireMfa.mockRejectedValueOnce(Object.assign(new Error('Session revoked'), { status: 401 }));
 await expect(requireUser(request, { env })).rejects.toMatchObject({ status: 401 });
 expect(fetchUser).toHaveBeenCalledTimes(1);

 await requireIdentity(request, env);
 expect(fetchUser).toHaveBeenCalledTimes(2);
 vi.setSystemTime(now + 15_001);
 await requireUser(request, { env });
 expect(fetchUser).toHaveBeenCalledTimes(3);
});

it('does not cache failed Auth checks or accept a JWT beyond its expiration', async () => {
 const now = 1_800_000_000_000;
 vi.useFakeTimers();
 vi.setSystemTime(now);
 const claims = { sub: 'expiring-user', session_id: '11111111-1111-4111-8111-111111111111', exp: now / 1000 + 2 };
 const token = 'x.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.sig';
 const request = { headers: { authorization: 'Bearer ' + token } };
 const fetchUser = vi.fn(async () => Response.json({ id: claims.sub }))
  .mockResolvedValueOnce(new Response(null, { status: 502 }));
 vi.stubGlobal('fetch', fetchUser);
 rbac.loadAccess.mockResolvedValue({ status: 'active', permissions: ['work'] });

 await expect(requireUser(request, { env })).rejects.toMatchObject({ status: 503 });
 await expect(requireUser(request, { env })).resolves.toMatchObject({ id: claims.sub });
 vi.setSystemTime(now + 2_000);
 await expect(requireUser(request, { env })).rejects.toMatchObject({ status: 401 });
 expect(fetchUser).toHaveBeenCalledTimes(3);
});
it('fails closed without a bearer token',async()=>{await expect(requireUser({headers:{}},{env})).rejects.toMatchObject({status:401});});
it('reads MFA state and permissions concurrently but waits for both before authorizing',async()=>{
 const token='x.'+Buffer.from(JSON.stringify({sub:'u',session_id:'11111111-1111-4111-8111-111111111111'})).toString('base64url')+'.sig';
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({id:'u'})));
 let finishMfa,finishAccess;
 mfa.requireMfa.mockImplementationOnce(()=>new Promise(resolve=>{finishMfa=resolve;}));
 rbac.loadAccess.mockImplementationOnce(()=>new Promise(resolve=>{finishAccess=resolve;}));
 let authorized=false;
 const request=requireUser({headers:{authorization:`Bearer ${token}`}},{env}).then(user=>{authorized=true;return user;});
 await vi.waitFor(()=>expect(finishMfa&&finishAccess).toBeTruthy());
 finishAccess({status:'active',permissions:['work']});
 await Promise.resolve();
 expect(authorized).toBe(false);
 finishMfa();
 await expect(request).resolves.toMatchObject({id:'u',access:{permissions:['work']}});
});
it('preserves MFA rejection when concurrent access lookup also fails',async()=>{
 const token='x.'+Buffer.from(JSON.stringify({sub:'u',session_id:'11111111-1111-4111-8111-111111111111'})).toString('base64url')+'.sig';
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({id:'u'})));
 mfa.requireMfa.mockRejectedValueOnce(Object.assign(new Error('MFA'),{status:403,code:'mfa_required'}));
 rbac.loadAccess.mockRejectedValueOnce(new Error('DB unavailable'));
 await expect(requireUser({headers:{authorization:`Bearer ${token}`}},{env})).rejects.toMatchObject({code:'mfa_required'});
});
it('does not authorize anonymous Supabase users',async()=>{vi.stubGlobal('fetch',vi.fn(async()=>new Response('{"id":"a","is_anonymous":true}')));await expect(requireUser({headers:{authorization:'Bearer token'}},{env})).rejects.toMatchObject({status:401});});
it('fails closed on auth service failure',async()=>{vi.stubGlobal('fetch',vi.fn(async()=>{throw new Error('network');}));await expect(requireUser({headers:{authorization:'Bearer token'}},{env})).rejects.toMatchObject({status:503});});
it('returns uncached 401 JSON for protected APIs',async()=>{const res={headers:{},setHeader(k,v){this.headers[k]=v;},end(body){this.body=JSON.parse(body);}};expect(await authorize({headers:{},method:'GET'},res)).toBe(false);expect(res.statusCode).toBe(401);expect(res.headers['Cache-Control']).toContain('no-store');});
it('requires the second factor even with valid password and active permissions',async()=>{
 const token='x.'+Buffer.from(JSON.stringify({sub:'u',session_id:'11111111-1111-4111-8111-111111111111'})).toString('base64url')+'.signature';
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({id:'u'}))));
 mfa.requireMfa.mockRejectedValueOnce(Object.assign(new Error('MFA required'),{status:403,code:'mfa_required'}));
 await expect(requireUser({headers:{authorization:`Bearer ${token}`}},{env})).rejects.toMatchObject({status:403,code:'mfa_required'});
 expect(mfa.requireMfa).toHaveBeenLastCalledWith(expect.objectContaining({id:'u',sessionId:'11111111-1111-4111-8111-111111111111'}),env);
});
it('rejects missing or mismatched session claims after Supabase validates the token',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({id:'u'}))));
 for(const claims of [{sub:'u'},{sub:'other',session_id:'11111111-1111-4111-8111-111111111111'}]){
  const token='x.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.sig';
  await expect(requireUser({headers:{authorization:`Bearer ${token}`}},{env})).rejects.toMatchObject({status:401});
 }
});
