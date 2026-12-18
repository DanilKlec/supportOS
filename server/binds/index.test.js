import {beforeEach,afterEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({requireUser:vi.fn(),db:vi.fn(),allRows:vi.fn()}));
vi.mock('../_auth.js',()=>({requireUser:mocks.requireUser}));
vi.mock('../supabase-rest.js',()=>({...mocks,config:()=>({SUPABASE_URL:'https://example.test',SUPABASE_SERVICE_ROLE_KEY:'test'})}));
import handler from './index.js';
const actor='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
beforeEach(()=>{vi.resetAllMocks();mocks.requireUser.mockResolvedValue({id:actor,access:{status:'active',permissions:['binds.read']}});});
afterEach(()=>vi.unstubAllGlobals());
async function run(req,includeHeaders=false){const res={setHeader:vi.fn(),end:vi.fn(),statusCode:0};await handler({method:'GET',url:'/api/binds',headers:{host:'app.test',origin:'https://app.test'},...req},res);return {status:res.statusCode,data:res.end.mock.calls[0][0]===undefined?undefined:JSON.parse(res.end.mock.calls[0][0]),...(includeHeaders?{headers:Object.fromEntries(res.setHeader.mock.calls)}:{})};}
it.each([true,false])('changes only the verified actor personal archive flag (%s)',async(archived)=>{
 const row={id:'own',owner_id:actor,source_bind_id:'common',category_id:'cat',slug:'own',archived,tags:[],translations:[],created_at:'2026-01-01',updated_at:'2026-10-19'};
 const fetch=vi.fn(async()=>Response.json([row]));vi.stubGlobal('fetch',fetch);
 const result=await run({method:'POST',body:{action:'personal-archive',id:'own',archived,ownerId:other,translations:[{content:'forged'}]}});
 expect(result.status).toBe(200);
 expect(result.data).toMatchObject({id:'own',ownerId:actor,archived});
 expect(fetch.mock.calls[0][0]).toBe(`https://example.test/rest/v1/supportos_binds?id=eq.own&owner_id=eq.${actor}&select=*`);
 expect(fetch.mock.calls[0][1].method).toBe('PATCH');
 expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({archived,...(archived?{favorite:false}:{}),updated_at:expect.any(String)});
});
it.each(['common','someone-elses-bind'])('cannot restore a shared or another employee bind (%s)',async(id)=>{
 const fetch=vi.fn(async()=>Response.json([]));vi.stubGlobal('fetch',fetch);
 const result=await run({method:'POST',body:{action:'personal-archive',id,archived:false,ownerId:other}});
 expect(result.status).toBe(404);
 expect(fetch.mock.calls[0][0]).toContain(`owner_id=eq.${actor}`);
});
it.each([{id:'own',archived:'false'},{id:'bad&id=other',archived:true}])('rejects malformed archive actions before writing',async(body)=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
 expect((await run({method:'POST',body:{action:'personal-archive',...body}})).status).toBe(400);
 expect(fetch).not.toHaveBeenCalled();
});
it('loads workspace binds once, includes shadowed sources for cache consumers, and omits history',async()=>{
 mocks.allRows.mockImplementation(async(_env,path)=>path.startsWith('supportos_binds')?[
  {id:'common',owner_id:null,translations:[],tags:[]},
  {id:'personal',owner_id:actor,source_bind_id:'common',translations:[],tags:[]},
 ]:[]);
 mocks.db.mockResolvedValue({choices:{},incoming:[{id:'share',sourceId:'common',sender:'Sender',row:{id:'incoming',owner_id:other,translations:[],tags:[]}}],outgoing:[]});
 const result=await run({url:`/api/binds?action=workspace&user_id=${other}`});
 expect(result.status).toBe(200);
 expect(result.data.binds.map(bind=>bind.id)).toEqual(['common','personal']);
 expect(result.data.branches.incoming[0]).toMatchObject({id:'share',bind:{id:'incoming',ownerId:other}});
 expect(result.data.branches.incoming[0]).not.toHaveProperty('row');
 expect(mocks.allRows).toHaveBeenCalledTimes(3);
 expect(mocks.allRows.mock.calls.every(([,path])=>path.includes(`owner_id.eq.${actor}`)&&!path.includes(other))).toBe(true);
 expect(mocks.db).toHaveBeenCalledExactlyOnceWith(expect.anything(),'rpc/supportos_bind_branch_action',{actor,operation:'list',payload:{}});
});
it('revalidates an actor-specific workspace only after current access and shares are checked',async()=>{
 const url='/api/binds?action=workspace';
 mocks.allRows.mockResolvedValue([]);
 mocks.db.mockResolvedValue({choices:{},incoming:[],outgoing:[]});
 const first=await run({url},true);
 const conditional={url,headers:{'if-none-match':first.headers.ETag}};
 expect(first.headers.ETag).toMatch(/^W\//);
 expect(await run(conditional)).toMatchObject({status:304,data:undefined});
 expect(mocks.requireUser).toHaveBeenCalledTimes(2);
 expect(mocks.db).toHaveBeenCalledTimes(2);
 mocks.db.mockResolvedValueOnce({choices:{},incoming:[{id:'share',row:{id:'shared',owner_id:other}}],outgoing:[]});
 const withShare=await run(conditional,true);
 expect(withShare.status).toBe(200);
 expect(withShare.data.branches.incoming).toHaveLength(1);
 const revoked=await run({url,headers:{'if-none-match':withShare.headers.ETag}});
 expect(revoked.status).toBe(200);
 expect(revoked.data.branches.incoming).toEqual([]);
 mocks.requireUser.mockResolvedValueOnce({id:other,access:{status:'active',permissions:['binds.read']}});
 const differentActor=await run(conditional,true);
 expect(differentActor.status).toBe(200);
 expect(differentActor.headers.ETag).not.toBe(first.headers.ETag);
 mocks.requireUser.mockRejectedValueOnce(Object.assign(new Error('No permission'),{status:403}));
 expect((await run(conditional)).status).toBe(403);
});
it('skips history snapshots for lightweight knowledge reads',async()=>{
 mocks.allRows.mockResolvedValue([]);
 expect((await run({url:'/api/binds?action=knowledge&history=0'})).status).toBe(200);
 expect(mocks.db).not.toHaveBeenCalled();
});
it.each([null,actor])('reads at most 26 history versions for the accessible bind owner %s',async owner=>{
 mocks.db.mockResolvedValueOnce([{id:'answer',owner_id:owner,source_bind_id:owner?'source':null,updated_at:'current'}]).mockResolvedValueOnce([
  {id:2,snapshot:{updated_at:'current'},created_at:'2026-10-16'},
  {id:1,snapshot:{slug:'old',translations:[],tags:['old'],updated_at:'old'},created_at:'2026-10-15'},
 ]);
 const result=await run({url:`/api/binds?action=knowledge-history&bind_id=answer&user_id=${other}`});
 expect(result).toEqual({status:200,data:[{id:'1',createdAt:'2026-10-15',slug:'old',translations:[],tags:['old']}]});
 expect(mocks.db.mock.calls[0][1]).toContain(`or=(owner_id.is.null,owner_id.eq.${actor})`);
 expect(mocks.db.mock.calls[1][1]).toContain(`source_id=eq.${owner?'source':'answer'}&owner_id=${owner?`eq.${actor}`:'is.null'}`);
 expect(mocks.db.mock.calls[1][1]).toContain('limit=26');
 expect(mocks.db.mock.calls.every(([,path])=>!path.includes(other))).toBe(true);
});
it('does not read history for an inaccessible bind or an injected id',async()=>{
 mocks.db.mockResolvedValue([]);
 expect((await run({url:'/api/binds?action=knowledge-history&bind_id=private'})).status).toBe(404);
 expect(mocks.db).toHaveBeenCalledTimes(1);
 expect((await run({url:'/api/binds?action=knowledge-history&bind_id=x%26owner_id=is.null'})).status).toBe(400);
 expect(mocks.db).toHaveBeenCalledTimes(1);
});
it('transfers with the verified session, returns saved locations/order, and exposes database conflicts',async()=>{
 mocks.requireUser.mockResolvedValue({id:actor,sessionId:'verified-session',access:{status:'active',permissions:['binds.read']}});
 const payload={sources:[{id:'a',categoryId:'old'}],categoryId:'new'};
 const fetch=vi.fn(async()=>Response.json({binds:[{id:'a',owner_id:null,category_id:'new',order_index:3}],replacements:{}}));vi.stubGlobal('fetch',fetch);
 expect((await run({method:'POST',body:{action:'knowledge-transfer',payload,actor:other}})).data.binds[0]).toMatchObject({id:'a',categoryId:'new',order:3});
 expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({actor,sid:'verified-session',payload});
 fetch.mockResolvedValueOnce(Response.json({code:'40001',message:'Бинд уже перемещён'},{status:400}));
 expect((await run({method:'POST',body:{action:'knowledge-transfer',payload}})).status).toBe(409);
 expect((await run({method:'POST',body:{action:'knowledge-transfer',payload:{...payload,sources:[]}}})).status).toBe(400);
});
it('archives with the verified actor/session and maps version conflicts without touching personal data',async()=>{
 expect((await run({method:'POST',body:{action:'shared-archive',id:'shared',expected:'2026-10-14',archived:true}})).status).toBe(403);
 mocks.requireUser.mockResolvedValue({id:actor,sessionId:'verified-session',access:{status:'active',permissions:['binds.read','knowledge.write']}});
 const fetch=vi.fn(async()=>new Response(JSON.stringify({code:'40001',message:'Бинд изменён другим сотрудником'}),{status:400}));vi.stubGlobal('fetch',fetch);
 expect((await run({method:'POST',body:{action:'shared-archive',id:'shared',expected:'2026-10-14',archived:true,actor:other,sid:'forged'}})).status).toBe(409);
 expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({actor,sid:'verified-session',item_id:'shared',expected:'2026-10-14',archived:true});
 expect((await run({method:'POST',body:{action:'shared-archive',id:'shared',expected:'bad',archived:true}})).status).toBe(400);
 expect((await run({method:'POST',body:{action:'shared-archive',id:'shared',expected:'2026-10-14',archived:'true'}})).status).toBe(400);
 expect(fetch).toHaveBeenCalledTimes(1);
});
it('rejects another employee bind read and account search without bind management',async()=>{expect((await run({url:`/api/binds?user_id=${other}`})).status).toBe(403);expect((await run({url:'/api/binds?action=users'})).status).toBe(403);expect(mocks.allRows).not.toHaveBeenCalled();});
it('uses verified actor even when the request includes a forged actor',async()=>{const fetch=vi.fn(async()=>new Response(JSON.stringify({id:'personal'})));vi.stubGlobal('fetch',fetch);expect((await run({method:'POST',body:{action:'save',actor:other,userId:actor,sourceId:'common',translations:[],tags:[]}})).status).toBe(200);expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({actor,target:actor});});
it('returns conflicts without reporting a successful save',async()=>{vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({code:'40001',message:'Версия уже изменена'}),{status:400})));expect((await run({method:'POST',body:{action:'reset',userId:actor,sourceId:'common',expected:'old'}})).status).toBe(409);});
it('rejects a cross-origin mutation before authorization',async()=>{expect((await run({method:'POST',headers:{host:'app.test',origin:'https://evil.test'}})).status).toBe(403);expect(mocks.requireUser).not.toHaveBeenCalled();});
it('declines as the authenticated recipient and ignores forged recipient and actor fields',async()=>{
 const fetch=vi.fn(async()=>new Response(JSON.stringify({code:'42501',message:'Нет доступа к этой полученной версии'}),{status:403}));vi.stubGlobal('fetch',fetch);
 const result=await run({method:'POST',body:{action:'decline',shareId:'another-share',actor:other,userId:other,recipient_id:other}});
 expect(result.status).toBe(403);
 expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({actor,operation:'decline',payload:{shareId:'another-share'}});
 expect(mocks.requireUser).toHaveBeenCalledWith(expect.anything(),{permission:'binds.read'});
});

it('returns only proposal outcomes addressed to the verified actor',async()=>{mocks.db.mockResolvedValue([{id:'p',source_id:'common',status:'accepted',resolved_at:'2026-09-12',translations:[{title:'Answer',content:'Private text'}]}]);const result=await run({url:`/api/binds?action=proposal-results&user_id=${other}`});expect(result.status).toBe(200);expect(mocks.db.mock.calls[0][1]).toContain(`author_id=eq.${actor}`);expect(mocks.db.mock.calls[0][1]).not.toContain(other);expect(result.data[0]).toEqual({id:'p',sourceId:'common',status:'accepted',resolvedAt:'2026-09-12',title:'Answer'});});

it('pages shared binds through the authenticated server API',async()=>{
 const row={id:'common',owner_id:null,slug:'common',category_id:'shared',translations:[],tags:[],created_at:'2026-01-01',updated_at:'2026-01-01'};
 mocks.db.mockResolvedValue([row]);
 const result=await run({url:'/api/binds?action=shared&limit=250&offset=500'});
 expect(result).toEqual({status:200,data:{rows:[row]}});
 expect(mocks.db).toHaveBeenCalledWith(expect.anything(),'supportos_binds?select=*&owner_id=is.null&order=id.asc&limit=250&offset=500');
});

it('requires knowledge write permission for shared bind mutations',async()=>{
 const result=await run({method:'POST',body:{action:'shared-save',translations:[{language:'ru',title:'Ответ',content:'Текст'}],tags:[]}});
 expect(result.status).toBe(403);
 expect(result.data.error).toContain('Нет права');
});

it('updates a shared bind with an atomic timestamp guard',async()=>{
 mocks.requireUser.mockResolvedValue({id:actor,access:{status:'active',permissions:['binds.read','knowledge.write']}});
 const row={id:'common',owner_id:null,slug:'common',category_id:'shared',translations:[{language:'ru',title:'Ответ',content:'Текст'}],tags:['tag'],created_at:'2026-01-01',updated_at:'2026-09-25'};
 const fetch=vi.fn(async()=>new Response(JSON.stringify([row])));vi.stubGlobal('fetch',fetch);
 const result=await run({method:'POST',body:{action:'shared-save',id:'common',expected:'2026-09-10T10:00:00Z',translations:[{language:'ru',title:' Ответ ',content:' Текст '}],tags:['tag']}});
 expect(result).toEqual({status:200,data:row});
 expect(fetch.mock.calls[0][0]).toContain('supportos_binds?id=eq.common&owner_id=is.null&updated_at=eq.2026-09-10T10%3A00%3A00Z&select=*');
 expect(fetch.mock.calls[0][1]).toMatchObject({method:'PATCH'});
 expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({translations:[{language:'ru',title:'Ответ',content:'Текст',updatedAt:expect.any(String)}],tags:['tag'],updated_at:expect.any(String)});
});

it('returns 409 when a shared bind timestamp no longer matches',async()=>{
 mocks.requireUser.mockResolvedValue({id:actor,access:{status:'active',permissions:['binds.read','knowledge.write']}});
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify([]))));
 const result=await run({method:'POST',body:{action:'shared-save',id:'common',expected:'2026-09-10T10:00:00Z',translations:[{language:'ru',title:'Ответ',content:'Текст'}],tags:[]}});
 expect(result.status).toBe(409);
 expect(result.data.error).toContain('Бинд изменён другим сотрудником');
});

it('creates shared binds in the selected shared section/folder/color, ignoring a forged owner',async()=>{
 mocks.requireUser.mockResolvedValue({id:actor,access:{status:'active',permissions:['binds.read','knowledge.write']}});
 mocks.db.mockResolvedValue([{id:'allowed'}]);
 const fetch=vi.fn(async()=>Response.json([{id:'new',owner_id:null,category_id:'chosen',folder_id:'folder',color:'#10B981'}]));vi.stubGlobal('fetch',fetch);
 const result=await run({method:'POST',body:{action:'shared-save',ownerId:other,categoryId:'chosen',folderId:'folder',color:'#10B981',translations:[{language:'ru',title:'Ответ',content:'Текст'}],tags:[]}});
 expect(result.status).toBe(200);
 expect(mocks.db.mock.calls.map(([,path])=>path)).toEqual(['supportos_categories?select=id&id=eq.chosen&owner_id=is.null','supportos_folders?select=id&id=eq.folder&category_id=eq.chosen&owner_id=is.null']);
 expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({owner_id:null,category_id:'chosen',folder_id:'folder',color:'#10B981'});
});
it.each([
 {categoryId:'private',folderId:null},
 {categoryId:'shared',folderId:'wrong-folder'},
 {categoryId:'shared'},
 {folderId:'folder'},
 {color:'url(secret)'},
 {color:'#12345'},
])('rejects invalid or inaccessible shared locations/colors before any write (%j)',async metadata=>{
 mocks.requireUser.mockResolvedValue({id:actor,access:{status:'active',permissions:['binds.read','knowledge.write']}});
 mocks.db.mockImplementation(async(_env,path)=>path.startsWith('supportos_categories')&&path.includes('id=eq.shared')?[{id:'shared'}]:[]);
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
 expect((await run({method:'POST',body:{action:'shared-save',...metadata,translations:[{language:'ru',title:'Ответ',content:'Текст'}],tags:[]}})).status).toBe(400);
 expect(fetch).not.toHaveBeenCalled();
});
it('clears location/color intentionally with null while preserving the optimistic conflict guard',async()=>{
 mocks.requireUser.mockResolvedValue({id:actor,access:{status:'active',permissions:['binds.read','knowledge.write']}});
 mocks.db.mockResolvedValue([{id:'shared'}]);
 const fetch=vi.fn(async()=>Response.json([]));vi.stubGlobal('fetch',fetch);
 const result=await run({method:'POST',body:{action:'shared-save',id:'common',expected:'old',categoryId:'shared',folderId:null,color:null,translations:[{language:'ru',title:'Ответ',content:'Текст'}],tags:[]}});
 expect(result.status).toBe(409);
 expect(fetch.mock.calls[0][0]).toContain('owner_id=is.null&updated_at=eq.old');
 expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({category_id:'shared',folder_id:null,color:null});
});

it('loads the runtime knowledge snapshot from server tables and applies personal overrides',async()=>{
 mocks.allRows.mockImplementation(async(_env,path)=>{
  if(path.startsWith('supportos_categories'))return [{id:'shared',owner_id:null,name:'Общее',icon:null,color:null,order_index:1}];
  if(path.startsWith('supportos_folders'))return [];
  if(path.startsWith('supportos_binds'))return [
   {id:'base',owner_id:null,source_bind_id:null,slug:'base',category_id:'shared',folder_id:null,tags:[],translations:[],favorite:false,archived:false,created_at:'2026-01-01',updated_at:'2026-01-01'},
   {id:'personal',owner_id:actor,source_bind_id:'base',slug:'personal',category_id:'shared',folder_id:null,tags:[],translations:[],favorite:true,archived:false,created_at:'2026-01-02',updated_at:'2026-01-02'},
  ];
  return [];
 });
 mocks.db.mockImplementation(async(_env,path)=>path.startsWith('supportos_bind_history')?[{id:2,source_id:'base',owner_id:actor,snapshot:{slug:'personal-old',tags:['old'],translations:[],updated_at:'2026-01-01'},created_at:'2026-01-01'}]:[]);
 const result=await run({url:'/api/binds?action=knowledge'});
 expect(result.status).toBe(200);
 expect(result.data.categories).toEqual([{id:'shared',ownerId:null,name:'Общее',order:1}]);
 expect(result.data.binds).toHaveLength(1);
 expect(result.data.binds[0]).toMatchObject({id:'personal',ownerId:actor,sourceBindId:'base',favorite:true});
 expect(result.data.binds[0].history).toEqual([{id:'2',createdAt:'2026-01-01',slug:'personal-old',tags:['old'],translations:[]}]);
 expect(mocks.allRows.mock.calls.every(([,path])=>path.includes(`owner_id.eq.${actor}`))).toBe(true);
});

it('persists knowledge through the server and never accepts a forged owner',async()=>{
 mocks.db.mockResolvedValue([]);
 const fetch=vi.fn(async()=>new Response('',{status:201}));vi.stubGlobal('fetch',fetch);
 const result=await run({method:'POST',body:{action:'knowledge-save',categories:[{id:'mine',ownerId:other,name:'Личное',order:1}]}});
 expect(result.status).toBe(200);
 const saved=JSON.parse(fetch.mock.calls[0][1].body);
 expect(saved[0]).toMatchObject({id:'mine',owner_id:actor,name:'Личное'});
 expect((await run({method:'POST',body:{action:'knowledge-save',categories:[{id:'shared',ownerId:null,name:'Общее',order:1}]}})).status).toBe(403);
});

it('creates support binds only in the authenticated personal branch even inside common folders',async()=>{
 const shared={id:'base',owner_id:null,category_id:'shared',folder_id:'folder',slug:'base',tags:[],translations:[],updated_at:'original-version'};
 mocks.db.mockImplementation(async(_env,path)=>path.startsWith('supportos_binds?select=id,owner_id')?[{id:shared.id,owner_id:null}]:[]);
 const fetch=vi.fn(async()=>Response.json({}));vi.stubGlobal('fetch',fetch);
 const bind={id:'new-personal',ownerId:other,categoryId:'shared',folderId:'folder',slug:'new-personal',tags:[],translations:[{language:'ru',title:'Мой ответ',content:'Личный текст'}]};
 expect((await run({method:'POST',body:{action:'knowledge-save',binds:[bind],actor:other}})).status).toBe(200);
 expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual([expect.objectContaining({id:'new-personal',owner_id:actor,category_id:'shared',folder_id:'folder'})]);
 expect((await run({method:'POST',body:{action:'knowledge-save',binds:[{...bind,id:'try-publish',ownerId:null}]}})).status).toBe(403);
 expect((await run({method:'POST',body:{action:'knowledge-save',binds:[{...bind,id:shared.id,ownerId:actor}]}})).status).toBe(403);
 expect((await run({method:'POST',body:{action:'shared-save',categoryId:'shared',folderId:'folder',translations:bind.translations,tags:[]}})).status).toBe(403);
 expect(fetch).toHaveBeenCalledTimes(1);
});

const backup={app:'SupportOS',version:3,knowledge:{categories:[{id:'shared',ownerId:null,name:'Общее',order:1},{id:'new',ownerId:null,name:'Новое',order:2}],folders:[],binds:[]}};
function allowBackup(){mocks.requireUser.mockResolvedValue({id:actor,access:{status:'active',permissions:['binds.read','knowledge.write']}});mocks.allRows.mockImplementation(async(_env,path)=>path.startsWith('supportos_categories')?[{id:'shared',owner_id:null,name:'Сервер',order_index:1}]:[]);mocks.db.mockImplementation(async(_env,path)=>path.startsWith('supportos_categories?select=id')?[{id:'shared',owner_id:null,updated_at:'2026-01-01'}]:[]);}
it('exports only the authorized server snapshot, not browser state',async()=>{
 allowBackup();const result=await run({url:'/api/binds?action=backup-export'});
 expect(result.status).toBe(200);expect(result.data).toMatchObject({app:'SupportOS',version:3,scope:'authorized-knowledge',knowledge:{categories:[{id:'shared',name:'Сервер'}],folders:[],binds:[]}});
 expect(mocks.allRows.mock.calls.every(([,path])=>path.includes(`owner_id.eq.${actor}`))).toBe(true);
});
it('includes shared binds even when a personal branch shadows them in the runtime cache',async()=>{
 allowBackup();mocks.allRows.mockImplementation(async(_env,path)=>path.startsWith('supportos_binds')?[
  {id:'base',owner_id:null,slug:'base',category_id:'shared',tags:[],translations:[],created_at:'2026-01-01',updated_at:'2026-01-01'},
  {id:'branch',owner_id:actor,source_bind_id:'base',slug:'branch',category_id:'shared',tags:[],translations:[],created_at:'2026-01-01',updated_at:'2026-01-01'},
 ]:[]);
 const result=await run({url:'/api/binds?action=backup-export'});
 expect(result.data.knowledge.binds.map(item=>item.id)).toEqual(['base','branch']);
 expect(result.data.knowledge.binds[0]).not.toHaveProperty('history');
});
it('previews merge/upsert counts and never writes during preview',async()=>{
 allowBackup();const result=await run({method:'POST',body:{action:'backup-preview',payload:backup}});
 expect(result.status).toBe(200);expect(result.data.counts.categories).toEqual({add:1,existing:1});expect(result.data.token).toMatch(/^[a-f0-9]{64}$/);expect(mocks.db.mock.calls.every(([,path])=>!path.includes('on_conflict'))).toBe(true);
});
it('requires a fresh preview and writes only missing records in merge mode',async()=>{
 allowBackup();const preview=await run({method:'POST',body:{action:'backup-preview',payload:backup}});
 expect((await run({method:'POST',body:{action:'backup-apply',payload:backup,mode:'merge',token:'stale'}})).status).toBe(409);
 const fetch=vi.fn(async()=>new Response('',{status:201}));vi.stubGlobal('fetch',fetch);
 const result=await run({method:'POST',body:{action:'backup-apply',payload:backup,mode:'merge',token:preview.data.token}});
 expect(result.status).toBe(200);expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject([{id:'new',name:'Новое'}]);
 expect(JSON.parse(fetch.mock.calls[0][1].body)).not.toContainEqual(expect.objectContaining({id:'shared'}));
});
it('rejects import without write permission or with an incomplete parent reference',async()=>{
 const denied=await run({method:'POST',body:{action:'backup-preview',payload:backup}});expect(denied.status).toBe(403);
 allowBackup();const invalid={app:'SupportOS',version:3,knowledge:{categories:[],folders:[{id:'orphan',categoryId:'missing',name:'Папка',order:1}],binds:[]}};
 expect((await run({method:'POST',body:{action:'backup-preview',payload:invalid}})).status).toBe(400);
});
it('upserts existing IDs only after explicit preview and rejects stale DB state',async()=>{
 allowBackup();const preview=await run({method:'POST',body:{action:'backup-preview',payload:backup}});
 mocks.db.mockImplementation(async(_env,path)=>path.startsWith('supportos_categories?select=id')?[{id:'shared',owner_id:null,updated_at:'2026-02-01'}]:[]);
 expect((await run({method:'POST',body:{action:'backup-apply',payload:backup,mode:'upsert',token:preview.data.token}})).status).toBe(409);
 allowBackup();const fetch=vi.fn(async()=>new Response('',{status:201}));vi.stubGlobal('fetch',fetch);
 expect((await run({method:'POST',body:{action:'backup-apply',payload:backup,mode:'upsert',token:preview.data.token}})).status).toBe(200);
 expect(JSON.parse(fetch.mock.calls[0][1].body)).toHaveLength(2);
});
it('keeps ownerless legacy records personal instead of publishing them to the team',async()=>{
 allowBackup();const legacy={categories:[{id:'legacy',name:'Личное',order:1}],folders:[],binds:[]};
 const preview=await run({method:'POST',body:{action:'backup-preview',payload:legacy}});
 const fetch=vi.fn(async()=>new Response('',{status:201}));vi.stubGlobal('fetch',fetch);
 expect((await run({method:'POST',body:{action:'backup-apply',payload:legacy,mode:'merge',token:preview.data.token}})).status).toBe(200);
 expect(JSON.parse(fetch.mock.calls[0][1].body)[0].owner_id).toBe(actor);
});

it('loads only shared structure and returns versions for conflict checks',async()=>{
 mocks.allRows.mockImplementation(async(_env,path)=>path.startsWith('supportos_categories')?[{id:'shared',owner_id:null,name:'Общее',order_index:1,updated_at:'version'}]:[{id:'folder',owner_id:null,category_id:'shared',parent_id:null,name:'Папка',order_index:2,updated_at:'folder-version'}]);
 const result=await run({url:'/api/binds?action=shared-structure'});
 expect(result).toMatchObject({status:200,data:{categories:[{id:'shared',ownerId:null,updatedAt:'version'}],folders:[{id:'folder',categoryId:'shared',updatedAt:'folder-version'}]}});
 expect(mocks.allRows.mock.calls.every(([,path])=>path.includes('owner_id=is.null'))).toBe(true);
});
it('requires write permission before structure changes',async()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
 expect((await run({method:'POST',body:{action:'shared-structure',entity:'folder',operation:'delete',payload:{id:'folder'}}})).status).toBe(403);
 expect(fetch).not.toHaveBeenCalled();
});
it('binds structure mutations to the verified actor and session',async()=>{
 mocks.requireUser.mockResolvedValue({id:actor,sessionId:'verified-session',access:{status:'active',permissions:['binds.read','knowledge.write']}});
 const fetch=vi.fn(async()=>Response.json({ok:true,row:{id:'new'}}));vi.stubGlobal('fetch',fetch);
 const result=await run({method:'POST',body:{action:'shared-structure',actor:other,sid:'forged',entity:'folder',operation:'save',payload:{name:'Новая',categoryId:'shared'}}});
 expect(result).toMatchObject({status:200,data:{ok:true}});
 expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({actor,sid:'verified-session',entity:'folder',operation:'save',payload:{name:'Новая',categoryId:'shared'}});
});
it.each([['42501',403],['40001',409],['P0001',400]])('returns structure error %s as HTTP %i',async(code,status)=>{
 mocks.requireUser.mockResolvedValue({id:actor,sessionId:'session',access:{status:'active',permissions:['binds.read','knowledge.write']}});
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({code,message:'Структура изменилась'},{status:400})));
 expect(await run({method:'POST',body:{action:'shared-structure',entity:'folder',operation:'up',payload:{id:'folder',expected:'old'}}})).toEqual({status,data:{error:'Структура изменилась'}});
});

it('uses the container removal RPC with a verified session and preserves the requested destination',async()=>{
 mocks.requireUser.mockResolvedValue({id:actor,sessionId:'verified-session',access:{status:'active',permissions:['binds.read','knowledge.write']}});
 const fetch=vi.fn(async()=>Response.json({ok:true,row:null}));vi.stubGlobal('fetch',fetch);
 expect((await run({method:'POST',body:{action:'shared-structure',entity:'category',operation:'delete',actor:other,sid:'forged',payload:{id:'old',expected:'version',strategy:'keep',destinationCategoryId:'new'}}})).status).toBe(200);
 expect(fetch.mock.calls[0][0]).toContain('/rpc/supportos_shared_tree_remove');
 expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({actor,sid:'verified-session',entity:'category',payload:{id:'old',expected:'version',strategy:'keep',destinationCategoryId:'new'}});
});

it('rejects employee library reads without bind management before reading any employee data',async()=>{
 expect((await run({url:`/api/binds?action=employee-library&user_id=${other}`})).status).toBe(403);
 expect(mocks.db).not.toHaveBeenCalled();expect(mocks.allRows).not.toHaveBeenCalled();
});
it('loads shared and selected employee structure and standalone binds without another employee data',async()=>{
 mocks.requireUser.mockResolvedValue({id:actor,access:{status:'active',permissions:['binds.read','binds.manage']}});
 mocks.db.mockResolvedValue([{id:other}]);
 mocks.allRows.mockImplementation(async(_env,path)=>path.startsWith('supportos_categories')?[{id:'mine',owner_id:other,name:'Личное',order_index:1,updated_at:'version'}]:path.startsWith('supportos_folders')?[{id:'folder',owner_id:other,category_id:'mine',name:'Моё',order_index:1,updated_at:'version'}]:[{id:'standalone',owner_id:other,category_id:'mine',folder_id:'folder',slug:'standalone',translations:[],tags:[],created_at:'version',updated_at:'version'}]);
 const result=await run({url:`/api/binds?action=employee-library&user_id=${other}&actor=forged`});
 expect(result).toMatchObject({status:200,data:{categories:[{id:'mine',ownerId:other}],folders:[{id:'folder',ownerId:other}],binds:[{id:'standalone',ownerId:other,folderId:'folder'}]}});
 expect(mocks.db).toHaveBeenCalledWith(expect.anything(),`supportos_users?select=id&id=eq.${other}`);
 expect(mocks.allRows).toHaveBeenCalledTimes(3);
 expect(mocks.allRows.mock.calls.every(([,path])=>path.includes(`or=(owner_id.is.null,owner_id.eq.${other})`))).toBe(true);
 expect(mocks.allRows.mock.calls.some(([,path])=>path.includes(actor))).toBe(false);
});
it('rejects malformed employee IDs and returns 404 for a deleted employee',async()=>{
 mocks.requireUser.mockResolvedValue({id:actor,access:{status:'active',permissions:['binds.read','binds.manage']}});
 expect((await run({url:'/api/binds?action=employee-library&user_id=someone,owner_id.is.null'})).status).toBe(400);
 mocks.db.mockResolvedValue([]);
 expect((await run({url:`/api/binds?action=employee-library&user_id=${other}`})).status).toBe(404);
 expect(mocks.allRows).not.toHaveBeenCalled();
});
it('pages employee search through the existing server RPC and rejects invalid pages',async()=>{
 mocks.requireUser.mockResolvedValue({id:actor,access:{status:'active',permissions:['binds.read','binds.manage']}});
 mocks.db.mockResolvedValue({total:65,users:[{id:other,email:'employee@example.test',display_name:'Сотрудник',private_field:'hidden'}]});
 expect(await run({url:'/api/binds?action=users&search=employee&page=2'})).toEqual({status:200,data:{total:65,users:[{id:other,email:'employee@example.test',display_name:'Сотрудник'}]}});
 expect(mocks.db).toHaveBeenCalledWith(expect.anything(),'rpc/supportos_rbac_list_users',{search_text:'employee',page_number:2});
 expect((await run({url:'/api/binds?action=users&page=-1'})).status).toBe(400);
});
