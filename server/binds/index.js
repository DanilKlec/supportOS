import {requireUser} from '../_auth.js';
import {createHash} from 'node:crypto';
import {safeKnowledgeTopic} from '../../shared/knowledge-gap.js';
import {can} from '../../shared/access.js';
import {config,db,allRows} from '../supabase-rest.js';
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const knowledgeTables={category:'supportos_categories',folder:'supportos_folders',bind:'supportos_binds'};
const validId=id=>typeof id==='string'&&/^[a-z0-9][a-z0-9:._-]{0,199}$/i.test(id);
const list=value=>value===undefined?[]:Array.isArray(value)&&value.length<=1000?value:null;
const optional=(value,max=2000)=>value==null?null:typeof value==='string'&&value.length<=max?value:null;

function categoryFromRow(row){return {id:row.id,ownerId:row.owner_id,name:row.name,icon:row.icon??undefined,color:row.color??undefined,order:row.order_index};}
function folderFromRow(row){return {id:row.id,ownerId:row.owner_id,categoryId:row.category_id,parentId:row.parent_id??undefined,name:row.name,icon:row.icon??undefined,color:row.color??undefined,order:row.order_index};}
function bindFromRow(row,history=[]){return {id:row.id,ownerId:row.owner_id,sourceBindId:row.source_bind_id??undefined,sourceHash:row.source_hash??undefined,importBatchId:row.import_batch_id??undefined,imported:Boolean(row.imported),slug:row.slug,categoryId:row.category_id,folderId:row.folder_id??undefined,order:row.order_index,icon:row.icon??undefined,color:row.color??undefined,tags:Array.isArray(row.tags)?row.tags:[],translations:Array.isArray(row.translations)?row.translations:[],history,aiGenerated:row.ai_generated??undefined,aiTranslated:row.ai_translated??undefined,aiSummary:row.ai_summary??undefined,favorite:Boolean(row.favorite),archived:Boolean(row.archived),createdAt:row.created_at,updatedAt:row.updated_at};}

function pageParam(value,fallback,{min,max}){
 if(value==null)return fallback;
 if(!/^\d+$/.test(value))throw fail('Некорректные параметры страницы');
 const parsed=Number(value);
 if(!Number.isSafeInteger(parsed)||parsed<min||parsed>max)throw fail('Некорректные параметры страницы');
 return parsed;
}

async function sharedPage(env,url){
 const limit=pageParam(url.searchParams.get('limit'),500,{min:1,max:500});
 const offset=pageParam(url.searchParams.get('offset'),0,{min:0,max:10000000});
 const rows=await db(env,`supportos_binds?select=*&owner_id=is.null&order=id.asc&limit=${limit}&offset=${offset}`);
 return {rows};
}

function sharedContent(body,stamp){
 if(!Array.isArray(body.translations)||!body.translations.length||body.translations.length>1000||!Array.isArray(body.tags)||body.tags.length>1000)throw fail('Некорректный общий бинд');
 const translations=body.translations.map(item=>{
  if(!item||typeof item.language!=='string'||!item.language.trim()||item.language.length>40||typeof item.title!=='string'||!item.title.trim()||item.title.length>1000||typeof item.content!=='string'||!item.content.trim()||item.content.length>100000)throw fail('Заполните название и текст каждого перевода');
  if(item.agentInstructions!=null&&(typeof item.agentInstructions!=='string'||item.agentInstructions.length>16000)||item.aiGenerated!=null&&typeof item.aiGenerated!=='boolean')throw fail('Некорректный перевод');
  return {language:item.language.trim(),title:item.title.trim(),content:item.content.trim(),updatedAt:stamp,...(item.agentInstructions==null?{}:{agentInstructions:item.agentInstructions}),...(item.aiGenerated==null?{}:{aiGenerated:item.aiGenerated})};
 });
 if(new Set(translations.map(item=>item.language)).size!==translations.length)throw fail('Языки переводов не должны повторяться');
 const tags=[...new Set(body.tags.map(tag=>{
  if(typeof tag!=='string'||tag.length>300)throw fail('Некорректные теги');
  return tag.trim();
 }).filter(Boolean))];
 return {translations,tags};
}

async function saveShared(env,actor,body){
 if(!can(actor.access,'knowledge.write'))throw fail('Нет права редактировать общие бинды',403);
 if(JSON.stringify(body).length>3000000)throw fail('Превышен размер бинда');
 const stamp=new Date().toISOString();
 const content=sharedContent(body,stamp);
 const location={};
 if(body.categoryId!==undefined||body.folderId!==undefined){
  if(!validId(body.categoryId)||!Object.hasOwn(body,'folderId')||(body.folderId!=null&&!validId(body.folderId)))throw fail('Выберите раздел и папку общего бинда');
  const categories=await db(env,`supportos_categories?select=id&id=eq.${encodeURIComponent(body.categoryId)}&owner_id=is.null`);
  if(!categories.length)throw fail('Общий раздел не найден или недоступен');
  if(body.folderId!=null){
   const folders=await db(env,`supportos_folders?select=id&id=eq.${encodeURIComponent(body.folderId)}&category_id=eq.${encodeURIComponent(body.categoryId)}&owner_id=is.null`);
   if(!folders.length)throw fail('Папка не относится к выбранному общему разделу');
  }
  location.category_id=body.categoryId;location.folder_id=body.folderId;
 }
 if(body.color!==undefined){
  if(body.color!==null&&(typeof body.color!=='string'||!/^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(body.color)))throw fail('Укажите цвет в формате HEX или наследование цвета');
  location.color=body.color;
 }
 let rows;
 if(body.id!=null){
  if(!validId(body.id)||typeof body.expected!=='string'||body.expected.length>100)throw fail('Некорректная версия общего бинда');
  rows=await rest(env,`supportos_binds?id=eq.${encodeURIComponent(body.id)}&owner_id=is.null&updated_at=eq.${encodeURIComponent(body.expected)}&select=*`,{method:'PATCH',body:{...content,...location,updated_at:stamp},prefer:'return=representation'});
  if(!Array.isArray(rows)||!rows.length)throw fail('Бинд изменён другим сотрудником или доступ отозван.',409);
 }else{
  if(body.expected!=null)throw fail('Некорректная версия общего бинда');
  const id=`shared-${globalThis.crypto.randomUUID()}`;
  rows=await rest(env,'supportos_binds?select=*',{method:'POST',body:{id,owner_id:null,slug:`shared-${globalThis.crypto.randomUUID()}`,category_id:'supportos-shared',...content,...location,favorite:false,archived:false,created_at:stamp,updated_at:stamp},prefer:'return=representation'});
 }
 if(!Array.isArray(rows)||!rows[0])throw fail('Сервер не подтвердил сохранение общего бинда',502);
 return rows[0];
}

async function knowledgeSnapshot(env,actor,{includeShadowedShared=false,includeHistory=true}={}){
 const owner=`or=(owner_id.is.null,owner_id.eq.${actor.id})`;
 const [categories,folders,rawBinds,historyRows]=await Promise.all([
  allRows(env,`supportos_categories?select=*&${owner}&order=order_index.asc,id.asc`),
  allRows(env,`supportos_folders?select=*&${owner}&order=order_index.asc,id.asc`),
  allRows(env,`supportos_binds?select=*&${owner}&order=updated_at.desc,id.asc`),
  includeHistory?db(env,`supportos_bind_history?select=id,source_id,owner_id,snapshot,created_at,operation&${owner}&order=created_at.desc,id.desc&limit=5000`):Promise.resolve([]),
 ]);
 const personalSources=new Set(rawBinds.filter(row=>row.owner_id&&row.source_bind_id).map(row=>row.source_bind_id));
 const binds=includeShadowedShared?rawBinds:rawBinds.filter(row=>row.owner_id||!personalSources.has(row.id));
 const historyBySource=new Map();
 for(const row of historyRows){
  const key=`${row.owner_id??'shared'}:${row.source_id}`;const history=historyBySource.get(key)??[];
  if(history.length<26)history.push(row);historyBySource.set(key,history);
 }
 return {categories:categories.map(categoryFromRow),folders:folders.map(folderFromRow),binds:binds.map(row=>{
  const key=`${row.owner_id??'shared'}:${row.source_bind_id??row.id}`;
  const history=(historyBySource.get(key)??[]).filter(item=>item.snapshot?.updated_at!==row.updated_at).slice(0,25).map(item=>({id:String(item.id),createdAt:item.created_at,slug:item.snapshot?.slug??row.slug,tags:Array.isArray(item.snapshot?.tags)?item.snapshot.tags:[],translations:Array.isArray(item.snapshot?.translations)?item.snapshot.translations:[]}));
  return bindFromRow(row,history);
 })};
}

function backupKnowledge(payload){
 const candidate=payload?.app==='SupportOS'&&[2,3].includes(payload.version)?payload.knowledge:payload;
 if(!candidate||!Array.isArray(candidate.categories)||!Array.isArray(candidate.folders)||!Array.isArray(candidate.binds))throw fail('Некорректный файл SupportOS');
 if(JSON.stringify(candidate).length>3000000||[candidate.categories,candidate.folders,candidate.binds].some(group=>group.length>1000))throw fail('Файл превышает лимит импорта');
 const result={categories:candidate.categories,folders:candidate.folders,binds:candidate.binds};
 for(const [name,items] of Object.entries(result)){
  const ids=new Set();
  for(const item of items){
   if(!item||!validId(item.id)||ids.has(item.id))throw fail(`Некорректные или повторяющиеся ID: ${name}`);
   ids.add(item.id);
   if(item.ownerId!=null&&typeof item.ownerId!=='string')throw fail('Некорректный владелец');
  }
 }
 for(const item of result.categories)if(typeof item.name!=='string'||!item.name.trim()||!Number.isFinite(item.order))throw fail('Некорректная категория');
 for(const item of result.folders)if(!validId(item.categoryId)||typeof item.name!=='string'||!item.name.trim()||!Number.isFinite(item.order)||(item.parentId!=null&&!validId(item.parentId)))throw fail('Некорректная папка');
 for(const item of result.binds){
  if(!validId(item.categoryId)||(item.folderId!=null&&!validId(item.folderId))||typeof item.slug!=='string'||!item.slug.trim())throw fail('Некорректный бинд');
  sharedContent(item,new Date().toISOString());
 }
 return result;
}

async function backupPlan(env,actor,payload){
 const knowledge=backupKnowledge(payload);
 const snapshot=await knowledgeSnapshot(env,actor,{includeShadowedShared:true});
 const writable=can(actor.access,'knowledge.write');
 const groups={categories:[],folders:[],binds:[]};
 const counts={categories:{add:0,existing:0},folders:{add:0,existing:0},binds:{add:0,existing:0}};
 const existing={};
 for(const name of Object.keys(groups)){
  existing[name]=await backupExistingRows(env,{categories:knowledgeTables.category,folders:knowledgeTables.folder,binds:knowledgeTables.bind}[name],knowledge[name].map(item=>item.id));
  for(const item of knowledge[name]){
   if(item.ownerId!=null&&item.ownerId!==actor.id)throw fail('Нельзя импортировать записи другого сотрудника',403);
   const old=existing[name].get(item.id);
   if(old){
    if(old.owner_id===null&&!writable||old.owner_id!==null&&old.owner_id!==actor.id)throw fail('Нет права изменять запись из файла',403);
    counts[name].existing++;
   }else{
    if(item.ownerId===null&&!writable)throw fail('Нет права создавать общие материалы',403);
    counts[name].add++;
   }
   groups[name].push({item:{...item,ownerId:item.ownerId===undefined?actor.id:item.ownerId},exists:Boolean(old)});
  }
 }
 const categoryIds=new Set([...snapshot.categories,...knowledge.categories].map(item=>item.id));
 const folderIds=new Set([...snapshot.folders,...knowledge.folders].map(item=>item.id));
 for(const folder of knowledge.folders){
  if(!categoryIds.has(folder.categoryId)||folder.parentId&&!folderIds.has(folder.parentId))throw fail('Категория или родитель папки не найдены');
 }
 for(const bind of knowledge.binds)if(!categoryIds.has(bind.categoryId)||bind.folderId&&!folderIds.has(bind.folderId))throw fail('Категория или папка бинда не найдены');
 const fingerprint=createHash('sha256').update(JSON.stringify({actor:actor.id,knowledge,current:Object.fromEntries(Object.entries(groups).map(([name,items])=>[name,items.map(({item})=>{
  const old=existing[name].get(item.id);return [item.id,old?.updated_at??null,old?.owner_id??null];
 })]))})).digest('hex');
 return {knowledge,groups,counts,fingerprint};
}

/** @param {any} env @param {string} path @param {{ method?: string, body?: unknown, prefer?: string }} [options] */
async function rest(env,path,{method='GET',body,prefer}={}){
 const response=await fetch(`${env.SUPABASE_URL.replace(/\/$/,'')}/rest/v1/${path}`,{
  method,headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:`Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,'Content-Type':'application/json',...(prefer?{Prefer:prefer}:{})},
  body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)
 });
 const text=await response.text();const result=text?JSON.parse(text):null;
 if(!response.ok)throw fail(response.status===409?'Данные уже изменены. Обновите базу знаний.':'Не удалось сохранить базу знаний',response.status===409?409:502);
 return result;
}

async function existingOwners(env,table,ids){
 const owners=new Map();
 for(let offset=0;offset<ids.length;offset+=100){
  const chunk=ids.slice(offset,offset+100).map(encodeURIComponent).join(',');
  const rows=await db(env,`${table}?select=id,owner_id&id=in.(${chunk})`);
  for(const row of rows)owners.set(row.id,row.owner_id);
 }
 return owners;
}
async function backupExistingRows(env,table,ids){
 const rows=new Map();
 if(!ids.length)return rows;
 for(let offset=0;offset<ids.length;offset+=100){
  const chunk=ids.slice(offset,offset+100).map(encodeURIComponent).join(',');
  for(const row of await db(env,`${table}?select=id,owner_id,updated_at&id=in.(${chunk})`))rows.set(row.id,row);
 }
 return rows;
}

function ownerFor(item,owners,actor,writable){
 if(owners.has(item.id)){
  const owner=owners.get(item.id);
  if(owner===null&&!writable)throw fail('Нет права редактировать общую базу знаний',403);
  if(owner!==null&&owner!==actor.id)throw fail('Нельзя изменять данные другого сотрудника',403);
  return owner;
 }
 if(item.ownerId===null||item.ownerId===undefined&&writable){
  if(!writable)throw fail('Нет права создавать общие материалы',403);
  return null;
 }
 return actor.id;
}

async function saveKnowledge(env,actor,body){
 const categories=list(body.categories),folders=list(body.folders),binds=list(body.binds);
 if(!categories||!folders||!binds||JSON.stringify(body).length>3000000)throw fail('Некорректные данные или превышен размер импорта');
 const writable=can(actor.access,'knowledge.write');
 const stamp=new Date().toISOString();
 const groups=[
  {table:knowledgeTables.category,items:categories,map:(item,owner)=>{
   if(!validId(item?.id)||typeof item.name!=='string'||!item.name.trim()||!Number.isFinite(item.order))throw fail('Некорректная категория');
   return {id:item.id,owner_id:owner,name:item.name.trim().slice(0,300),icon:optional(item.icon,100),color:optional(item.color,100),order_index:item.order,updated_at:stamp};
  }},
  {table:knowledgeTables.folder,items:folders,map:(item,owner)=>{
   if(!validId(item?.id)||!validId(item.categoryId)||typeof item.name!=='string'||!item.name.trim()||!Number.isFinite(item.order)||(item.parentId!=null&&!validId(item.parentId)))throw fail('Некорректная папка');
   return {id:item.id,owner_id:owner,category_id:item.categoryId,parent_id:item.parentId??null,name:item.name.trim().slice(0,300),icon:optional(item.icon,100),color:optional(item.color,100),order_index:item.order,updated_at:stamp};
  }},
  {table:knowledgeTables.bind,items:binds,map:(item,owner)=>{
   if(!validId(item?.id)||!validId(item.categoryId)||typeof item.slug!=='string'||!item.slug.trim()||(item.folderId!=null&&!validId(item.folderId))||!Array.isArray(item.tags)||!Array.isArray(item.translations))throw fail('Некорректный бинд');
   return {id:item.id,owner_id:owner,source_bind_id:item.sourceBindId??null,source_hash:item.sourceHash??null,import_batch_id:item.importBatchId??null,imported:Boolean(item.imported),slug:item.slug.trim().slice(0,300),category_id:item.categoryId,folder_id:item.folderId??null,icon:optional(item.icon,100),color:optional(item.color,100),tags:item.tags,translations:item.translations,ai_generated:item.aiGenerated??null,ai_translated:item.aiTranslated??null,ai_summary:optional(item.aiSummary,16000),favorite:Boolean(item.favorite),archived:Boolean(item.archived),created_at:item.createdAt??stamp,updated_at:stamp};
  }},
 ];
 for(const group of groups){
  if(!group.items.length)continue;
  const owners=await existingOwners(env,group.table,group.items.map(item=>item?.id).filter(validId));
  const mapped=group.items.map(item=>group.map(item,ownerFor(item,owners,actor,writable)));
  await rest(env,`${group.table}?on_conflict=id`,{method:'POST',body:mapped,prefer:'resolution=merge-duplicates,return=minimal'});
 }
 return {ok:true};
}

async function deleteKnowledge(env,actor,body){
 const table=knowledgeTables[body.entity];
 if(!table||!validId(body.id))throw fail('Некорректный объект базы знаний');
 const rows=await db(env,`${table}?select=id,owner_id&id=eq.${encodeURIComponent(body.id)}`);
 const existing=rows[0];
 if(!existing)return {ok:true};
 if(existing.owner_id===null&&!can(actor.access,'knowledge.write'))throw fail('Нет права редактировать общую базу знаний',403);
 if(existing.owner_id!==null&&existing.owner_id!==actor.id)throw fail('Нельзя изменять данные другого сотрудника',403);
 const owner=existing.owner_id===null?'owner_id=is.null':`owner_id=eq.${actor.id}`;
 await rest(env,`${table}?id=eq.${encodeURIComponent(body.id)}&${owner}`,{method:'DELETE',prefer:'return=minimal'});
 return {ok:true};
}
export default async function handler(req,res) {
 res.setHeader('Cache-Control','private, no-store');res.setHeader('Content-Type','application/json; charset=utf-8');
 const send=(status,value)=>{res.statusCode=status;res.end(JSON.stringify(value));};
 try {
  if(!['GET','POST'].includes(req.method))return send(405,{error:'Method not allowed'});
  if(req.method==='POST'&&(!req.headers.origin||new URL(req.headers.origin).host!==req.headers.host))throw fail('Invalid origin',403);
  const actor=await requireUser(req,{permission:'binds.read'});const env=config();
  const url=new URL(req.url,'http://localhost');
  const body=req.method==='POST'?(typeof req.body==='string'?JSON.parse(req.body):req.body??{}):{};
  if(req.method==='POST'&&body.action==='personal-archive') {
   if(!validId(body.id)||typeof body.archived!=='boolean')throw fail('Некорректное действие с личным архивом');
   const rows=await rest(env,`supportos_binds?id=eq.${encodeURIComponent(body.id)}&owner_id=eq.${encodeURIComponent(actor.id)}&select=*`,{
    method:'PATCH',body:{archived:body.archived,...(body.archived?{favorite:false}:{}),updated_at:new Date().toISOString()},prefer:'return=representation'
   });
   if(!Array.isArray(rows)||!rows[0])throw fail('Личный бинд не найден или недоступен',404);
   return send(200,bindFromRow(rows[0]));
  }
  if(req.method==='GET'&&url.searchParams.get('action')==='shared')return send(200,await sharedPage(env,url));
  if(req.method==='GET'&&url.searchParams.get('action')==='shared-structure') {
   const [categories,folders]=await Promise.all([allRows(env,'supportos_categories?select=*&owner_id=is.null&order=order_index.asc,id.asc'),allRows(env,'supportos_folders?select=*&owner_id=is.null&order=order_index.asc,id.asc')]);
   return send(200,{categories:categories.map(row=>({...categoryFromRow(row),updatedAt:row.updated_at})),folders:folders.map(row=>({...folderFromRow(row),updatedAt:row.updated_at}))});
  }
  if(req.method==='POST'&&body.action==='shared-structure') {
   if(!can(actor.access,'knowledge.write'))throw fail('Нет права изменять общую структуру',403);
   if(!['category','folder'].includes(body.entity)||!['save','delete','up','down'].includes(body.operation)||!body.payload||typeof body.payload!=='object'||Array.isArray(body.payload)||JSON.stringify(body.payload).length>8192)throw fail('Некорректное действие со структурой');
   const rpc=body.operation==='delete'?'supportos_shared_tree_remove':'supportos_shared_tree_change';
   const response=await fetch(`${env.SUPABASE_URL.replace(/\/$/,'')}/rest/v1/rpc/${rpc}`,{method:'POST',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:`Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({actor:actor.id,sid:actor.sessionId,entity:body.entity,...(body.operation==='delete'?{}:{operation:body.operation}),payload:body.payload}),signal:AbortSignal.timeout(15000)});
   const result=await response.json();
   if(!response.ok)throw fail(['42501','40001','P0001'].includes(result.code)?result.message:'Не удалось изменить структуру',result.code==='42501'?403:result.code==='40001'?409:400);
   return send(200,result);
  }
  if(req.method==='GET'&&url.searchParams.get('action')==='backup-export'){
   const snapshot=await knowledgeSnapshot(env,actor,{includeShadowedShared:true});
   return send(200,{app:'SupportOS',version:3,exportedAt:new Date().toISOString(),scope:'authorized-knowledge',knowledge:{...snapshot,binds:snapshot.binds.map(({history,...bind})=>bind)}});
  }
  if(req.method==='POST'&&['backup-preview','backup-apply'].includes(body.action)){
   if(!can(actor.access,'knowledge.write'))throw fail('Нет права импорта базы знаний',403);
   const plan=await backupPlan(env,actor,body.payload);
   if(body.action==='backup-preview')return send(200,{token:plan.fingerprint,counts:plan.counts,existingIds:Object.fromEntries(Object.entries(plan.groups).map(([name,items])=>[name,items.filter(({exists})=>exists).slice(0,20).map(({item})=>item.id)]))});
   if(!['merge','upsert'].includes(body.mode)||typeof body.token!=='string'||body.token!==plan.fingerprint)throw fail('Предпросмотр устарел. Повторите проверку файла',409);
   const selected={};
   for(const name of ['categories','folders','binds'])selected[name]=plan.groups[name].filter(({exists})=>body.mode==='upsert'||!exists).map(({item})=>item);
   if(Object.values(selected).some(items=>items.length))await saveKnowledge(env,actor,selected);
   return send(200,{ok:true,mode:body.mode,counts:plan.counts});
  }
  if(req.method==='POST'&&body.action==='shared-save')return send(200,await saveShared(env,actor,body));
  if(req.method==='POST'&&body.action==='knowledge-transfer'){
   const payload=body.payload;
   if(!payload||!Array.isArray(payload.sources)||payload.sources.length<1||payload.sources.length>100||JSON.stringify(payload).length>40000||!validId(payload.categoryId)||(payload.folderId!=null&&!validId(payload.folderId))||(payload.beforeId!=null&&!validId(payload.beforeId))||payload.sources.some(s=>!validId(s?.id)||!validId(s.categoryId)||(s.folderId!=null&&!validId(s.folderId))))throw fail('Некорректное перемещение биндов');
   const response=await fetch(`${env.SUPABASE_URL.replace(/\/$/,'')}/rest/v1/rpc/supportos_bind_transfer`,{method:'POST',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:`Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({actor:actor.id,sid:actor.sessionId,payload}),signal:AbortSignal.timeout(15000)});
   const result=await response.json();
   if(!response.ok)throw fail(['42501','40001','P0001'].includes(result.code)?result.message:'Не удалось переместить бинды',result.code==='42501'?403:result.code==='40001'?409:400);
   return send(200,{binds:result.binds.map(row=>bindFromRow(row)),replacements:result.replacements});
  }
  if(req.method==='POST'&&body.action==='shared-archive'){
   if(!can(actor.access,'knowledge.write'))throw fail('Нет права изменять общие бинды',403);
   if(!validId(body.id)||typeof body.expected!=='string'||body.expected.length>100||!Number.isFinite(Date.parse(body.expected))||typeof body.archived!=='boolean')throw fail('Некорректная версия бинда');
   const response=await fetch(`${env.SUPABASE_URL.replace(/\/$/,'')}/rest/v1/rpc/supportos_shared_bind_archive`,{method:'POST',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:`Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({actor:actor.id,sid:actor.sessionId,item_id:body.id,expected:body.expected,archived:body.archived}),signal:AbortSignal.timeout(15000)});
   const result=await response.json();
   if(!response.ok)throw fail(['42501','40001','P0001'].includes(result.code)?result.message:'Не удалось изменить бинд',result.code==='42501'?403:result.code==='40001'?409:400);
   return send(200,result);
  }
  if(req.method==='GET'&&url.searchParams.get('action')==='workspace') {
   // Read shared and personal binds once, without historical text snapshots.
   const [knowledge,branches]=await Promise.all([
    knowledgeSnapshot(env,actor,{includeShadowedShared:true,includeHistory:false}),
    db(env,'rpc/supportos_bind_branch_action',{actor:actor.id,operation:'list',payload:{}}),
   ]);
   // Validate only the freshly authorized representation, including current shares.
   // A validator saves bandwidth, never skips authentication or database reads.
   const json=JSON.stringify({...knowledge,branches:{...branches,incoming:branches.incoming.map(({row,...entry})=>({...entry,bind:bindFromRow(row)}))}});
   const etag=`W/"${createHash('sha256').update(actor.id).update('\0').update(json).digest('base64url')}"`;
   res.setHeader('ETag',etag);
   if(req.headers['if-none-match']===etag){res.statusCode=304;return res.end();}
   res.statusCode=200;
   return res.end(json);
  }
  if(req.method==='GET'&&url.searchParams.get('action')==='knowledge')return send(200,await knowledgeSnapshot(env,actor,{includeHistory:url.searchParams.get('history')!=='0'}));
  if(req.method==='GET'&&url.searchParams.get('action')==='knowledge-history') {
   const id=url.searchParams.get('bind_id');
   if(!validId(id))throw fail('Выберите бинд');
   const rows=await db(env,`supportos_binds?select=id,owner_id,source_bind_id,updated_at&id=eq.${encodeURIComponent(id)}&or=(owner_id.is.null,owner_id.eq.${actor.id})`);
   const bind=rows[0];if(!bind)throw fail('Бинд недоступен',404);
   const owner=bind.owner_id===null?'owner_id=is.null':`owner_id=eq.${actor.id}`;
   const history=await db(env,`supportos_bind_history?select=id,snapshot,created_at&source_id=eq.${encodeURIComponent(bind.source_bind_id??bind.id)}&${owner}&order=created_at.desc,id.desc&limit=26`);
   return send(200,history.filter(row=>row.snapshot?.updated_at!==bind.updated_at).slice(0,25).map(row=>({id:String(row.id),createdAt:row.created_at,slug:row.snapshot?.slug??bind.id,tags:Array.isArray(row.snapshot?.tags)?row.snapshot.tags:[],translations:Array.isArray(row.snapshot?.translations)?row.snapshot.translations:[]})));
  }
  if(req.method==='POST'&&body.action==='knowledge-save')return send(200,await saveKnowledge(env,actor,body));
  if(req.method==='POST'&&body.action==='knowledge-delete')return send(200,await deleteKnowledge(env,actor,body));
  if(req.method==='GET'&&url.searchParams.get('action')==='users') {
   if(!can(actor.access,'binds.manage'))throw fail('Нет права управления биндами сотрудников',403);
   const search=(url.searchParams.get('search')??'').slice(0,120);
   // The existing RPC searches on the server. Only identity fields are returned to this UI.
   const page=pageParam(url.searchParams.get('page'),1,{min:1,max:100000});
   const data=await db(env,'rpc/supportos_rbac_list_users',{search_text:search,page_number:page});
   return send(200,{total:data.total,users:data.users.map(u=>({id:u.id,email:u.email,display_name:u.display_name}))});
  }
  if(req.method==='GET'&&url.searchParams.get('action')==='employee-library') {
   if(!can(actor.access,'binds.manage'))throw fail('Нет права просмотра биндов сотрудников',403);
   const target=url.searchParams.get('user_id');
   if(typeof target!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target))throw fail('Выберите сотрудника');
   if(!(await db(env,`supportos_users?select=id&id=eq.${target}`)).length)throw fail('Сотрудник больше недоступен',404);
   const owner=`or=(owner_id.is.null,owner_id.eq.${target})`;
   const [categories,folders,binds]=await Promise.all([
    allRows(env,`supportos_categories?select=*&${owner}&order=order_index.asc,id.asc`),
    allRows(env,`supportos_folders?select=*&${owner}&order=order_index.asc,id.asc`),
    allRows(env,`supportos_binds?select=*&${owner}&order=id.asc`),
   ]);
   return send(200,{categories:categories.map(row=>({...categoryFromRow(row),updatedAt:row.updated_at})),folders:folders.map(row=>({...folderFromRow(row),updatedAt:row.updated_at})),binds:binds.map(row=>bindFromRow(row))});
  }
  if(req.method==='GET'&&url.searchParams.get('action')==='proposal-results') {
   const rows=await db(env,`supportos_bind_proposals?select=id,source_id,status,resolved_at,translations&author_id=eq.${actor.id}&status=in.(accepted,rejected)&order=resolved_at.desc&limit=50`);
   return send(200,rows.map(row=>({id:row.id,sourceId:row.source_id,status:row.status,resolvedAt:row.resolved_at,title:row.translations?.[0]?.title??'Предложение'})));
  }
  if(req.method==='GET'&&url.searchParams.get('action')==='quality-signals') {
   if(!can(actor.access,'knowledge.write'))throw fail('Нет доступа к качеству',403);
   const [feedback,gaps]=await Promise.all([db(env,'supportos_bind_feedback?select=bind_id,kind,updated_at&order=updated_at.desc&limit=100'),db(env,'supportos_knowledge_gaps?select=id,topic,project_id,created_at&order=created_at.desc&limit=100')]);
   return send(200,{feedback,gaps});
  }
  if(req.method==='GET'&&url.searchParams.get('action')==='my-feedback')return send(200,await db(env,`supportos_bind_feedback?select=bind_id,kind&user_id=eq.${actor.id}&limit=1000`));
  if(req.method==='POST'&&['feedback','gap'].includes(body.action)) {
   let payload;
   if(body.action==='gap') {
    const topic=safeKnowledgeTopic(body.topic);
    if(!topic)throw fail('Укажите короткую общую тему без персональных данных, номеров, ссылок и реквизитов');
    if(body.projectId!=null&&(typeof body.projectId!=='string'||! /^[a-z0-9_-]{1,100}$/i.test(body.projectId)))throw fail('Некорректный проект');
    payload={topic,projectId:body.projectId??null};
   } else {
    if(typeof body.bindId!=='string'||body.bindId.length>200||!['helpful','outdated'].includes(body.kind))throw fail('Некорректная отметка');
    payload={bindId:body.bindId,kind:body.kind};
   }
   return send(200,await db(env,'rpc/supportos_knowledge_signal',{actor:actor.id,operation:body.action,payload}));
  }
  const branchAction=req.method==='GET'?({branches:'list',history:'history',proposals:'proposals'}[url.searchParams.get('action')]):(['share','revoke','decline','choose','propose','accept','reject','withdraw'].includes(body.action)?body.action:null);
  if(branchAction){
   const payload=req.method==='GET'?{sourceId:url.searchParams.get('source_id')}:{sourceId:body.sourceId,email:body.email,shareId:body.shareId,proposalId:body.proposalId,branch:body.branch,expected:body.expected};
   if(JSON.stringify(payload).length>2000)throw fail('Слишком длинный запрос');
   const response=await fetch(`${env.SUPABASE_URL.replace(/\/$/,'')}/rest/v1/rpc/supportos_bind_branch_action`,{
    method:'POST',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:`Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,'Content-Type':'application/json'},
    body:JSON.stringify({actor:actor.id,operation:branchAction,payload}),signal:AbortSignal.timeout(15000)
   });
   const result=await response.json();
   if(!response.ok)throw fail(['42501','40001','22023'].includes(result.code)?result.message:'Не удалось выполнить действие с веткой',result.code==='42501'?403:result.code==='40001'?409:400);
   return send(200,result);
  }
  const target=body.userId??url.searchParams.get('user_id')??actor.id;
  if(typeof target!=='string'||! /^[0-9a-f-]{36}$/i.test(target))throw fail('Некорректный пользователь');
  if(target!==actor.id&&!can(actor.access,'binds.manage'))throw fail('Нет права управления биндами сотрудников',403);
  if(req.method==='GET')return send(200,{rows:await allRows(env,`supportos_binds?select=*&owner_id=eq.${target}&order=id`)});
  if(!['save','reset'].includes(body.action)||typeof body.sourceId!=='string'||body.sourceId.length>200)throw fail('Некорректное действие');
  const response=await fetch(`${env.SUPABASE_URL.replace(/\/$/,'')}/rest/v1/rpc/supportos_personal_bind_change`,{
   method:'POST',headers:{apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:`Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,'Content-Type':'application/json'},
   body:JSON.stringify({actor:actor.id,target,source_id:body.sourceId,operation:body.action,payload:{expected:body.expected??null,translations:body.translations,tags:body.tags}}),signal:AbortSignal.timeout(15000)
  });
  const result=await response.json();
  if(!response.ok)throw fail(['42501','40001','22023'].includes(result.code)?result.message:'Не удалось сохранить личную версию',result.code==='42501'?403:result.code==='40001'?409:400);
  return send(200,result);
 }catch(error){return send(error.status??500,{code:error.code,error:error.status?error.message:'Не удалось загрузить бинды'});}
}
