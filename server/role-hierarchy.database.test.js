import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {expect,it} from 'vitest';

const ids={admin:'11111111-1111-4111-8111-111111111111',qc:'22222222-2222-4222-8222-222222222222',owner:'33333333-3333-4333-8333-333333333333',peer:'44444444-4444-4444-8444-444444444444',support:'55555555-5555-4555-8555-555555555555'};
const load=async(pg,path)=>pg.exec(await readFile(new URL('../supabase/'+path,import.meta.url),'utf8'));

it('lets staff manage only people and roles below their own level',async()=>{
 const pg=new PGlite();try{
  await pg.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key,email text,raw_app_meta_data jsonb,raw_user_meta_data jsonb,is_anonymous boolean default false);create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;`);
  const meta={admin:'admin',qc:'qc',owner:'creator',peer:'admin',support:'support'};
  for(const [name,id] of Object.entries(ids))await pg.query('insert into auth.users(id,email,raw_app_meta_data) values($1,$2,$3)',[id,`${name}@example.com`,JSON.stringify({role:meta[name]})]);
  await load(pg,'schema.sql');
  // Individual permissions (the table and effective_permissions) from the overrides migration.
  const overrides=await readFile(new URL('../supabase/migrations/20261205170000_staff_permission_overrides_and_profile.sql',import.meta.url),'utf8');
  await pg.exec(overrides.slice(0,overrides.indexOf('grant execute on function supportos_private.effective_permissions')));
  await load(pg,'migrations/20261205220000_role_hierarchy.sql');
  const level=async(id)=>(await pg.query('select supportos_private.role_level($1) v',[id])).rows[0].v;
  const version=async(id)=>(await pg.query('select supportos_rbac_context($1)->>\'version\' v',[id])).rows[0].v*1;
  const change=async(actor,operation,payload)=>(await pg.query('select supportos_rbac_change($1,$2,$3) as value',[actor,operation,JSON.stringify(payload)])).rows[0].value;
  const update=async(actor,target,roles)=>change(actor,'user.update',{id:target,display_name:'X',status:'active',roles,version:await version(target)});
  expect([await level(ids.support),await level(ids.qc),await level(ids.admin),await level(ids.owner)]).toEqual([10,30,40,100]);
  // Admin manages QC and gives roles below Admin.
  await update(ids.admin,ids.qc,['shift']);
  await expect(update(ids.admin,ids.qc,['admin'])).rejects.toThrow('ниже вашей');
  // Admin cannot touch another Admin or the Creator.
  await expect(update(ids.admin,ids.peer,['admin'])).rejects.toThrow('ниже вашей');
  await expect(update(ids.admin,ids.owner,['creator'])).rejects.toThrow('ниже вашей');
  // Creator manages everyone.
  await update(ids.owner,ids.peer,['qc']);
  expect(await level(ids.peer)).toBe(30);
  // Roles: Admin edits roles below Admin only and cannot raise a level to its own.
  const role=async(id)=>(await pg.query('select version,level from supportos_roles where id=$1',[id])).rows[0];
  await change(ids.admin,'role.save',{id:'senior',name:'Senior',permissions:['work'],level:25,version:0});
  expect((await role('senior')).level).toBe(25);
  await expect(change(ids.admin,'role.save',{id:'senior',name:'Senior',permissions:['work'],level:40,version:(await role('senior')).version})).rejects.toThrow('ниже вашего');
  await change(ids.owner,'role.save',{id:'lead',name:'Lead',permissions:['work'],level:45,version:0});
  await expect(change(ids.admin,'role.save',{id:'lead',name:'Lead',permissions:['work'],version:(await role('lead')).version})).rejects.toThrow('ниже вашей');
  await expect(update(ids.admin,ids.support,['lead'])).rejects.toThrow('ниже вашей');
 }finally{await pg.close();}
},30000);
