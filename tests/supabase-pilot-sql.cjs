"use strict";
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const path=require("node:path");
const {PGlite}=require("@electric-sql/pglite");

(async()=>{
 const db=new PGlite();
 try{
  // Minimal Supabase catalog fixture. Access checks run in real PostgreSQL roles.
  await db.exec(`
   create role anon;
   create role authenticated;
   create schema auth;
   create table auth.users (id uuid primary key);
   create function auth.uid() returns uuid language sql stable as
     'select nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
   grant usage on schema auth to authenticated;
   create schema storage;
   create table storage.buckets (id text primary key, name text, public boolean);
   create table storage.objects (bucket_id text, name text);
   alter table storage.objects enable row level security;
   grant usage on schema storage to authenticated;
   grant select, insert on storage.objects to authenticated;
  `);
  const root=path.join(__dirname,"..");
  const migrations=path.join(root,"supabase/migrations");
  await db.exec(readFileSync(path.join(migrations,"20261204000000_sync_pilot.sql"),"utf8"));
  await db.exec(readFileSync(path.join(migrations,"20261205121136_sync_pilot_harden_database.sql"),"utf8"));
  const {rows:[ownerIndex]}=await db.query(
   "select indexdef from pg_indexes where schemaname='public' and indexname='sync_projects_owner_id_idx'");
  assert.match(ownerIndex.indexdef,/USING btree \(owner_id\)$/);
  const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
  const alice=uuid(1),bob=uuid(2),project=uuid(3),other=uuid(4);
  const query=(sql,...params)=>db.query(sql,params);
  await query("insert into auth.users values ($1), ($2)",alice,bob);
  const login=async user=>{
   await db.exec("set role authenticated");
   await query("select set_config('request.jwt.claim.sub', $1, false)",user);
  };
  const submit=async (id,operations,scope=project)=>{
   const {rows}=await query("select public.apply_sync_batch($1,$2,$3::jsonb) as cursor",
    scope,uuid(id),JSON.stringify(operations));
   return Number(rows[0].cursor);
  };
  const upsert=(collection,id,expectedVersion,value)=>({collection,id,type:"upsert",expectedVersion,value:{id,...value}});
  const baseline=[upsert("layers","private",0,{name:"Privat"}),upsert("pins","a",0,{layerId:"private"})];
  await login(alice);
  await query("insert into public.sync_projects (id) values ($1)",project);
  assert.equal(await submit(10,baseline),1);
  assert.equal(await submit(10,baseline),1);
  await assert.rejects(submit(10,[baseline[0]]),{code:"22023"});
  await assert.rejects(query("update public.sync_objects set version=9"),{code:"42501"});
  const attachment=`${project}/track.gpx`;
  await query("insert into storage.objects values ('pin2map-sync-pilot',$1)",attachment);

  await login(bob);
  await query("insert into public.sync_projects (id) values ($1)",other);
  assert.equal(await submit(10,baseline,other),1);
  assert.deepEqual((await query("select id from public.sync_projects")).rows,[{id:other}]);
  assert.deepEqual((await query("select project_id from public.sync_objects where project_id=$1",project)).rows,[]);
  assert.deepEqual((await query("select cursor from public.sync_batches where project_id=$1",project)).rows,[]);
  assert.deepEqual((await query("select name from storage.objects")).rows,[]);
  await assert.rejects(submit(11,baseline),{code:"42501"});
  await assert.rejects(query("insert into storage.objects values ('pin2map-sync-pilot',$1)",`${project}/other.gpx`),{code:"42501"});

  await login(alice);
  assert.equal((await query("select name from storage.objects")).rows[0].name,attachment);
  const removed={collection:"pins",id:"a",type:"delete",expectedVersion:1};
  assert.equal(await submit(12,[removed]),2);
  await assert.rejects(submit(13,[upsert("pins","b",0,{layerId:"private"}),baseline[1]]),{code:"PT409"});
  await assert.rejects(submit(14,[upsert("pins","b",0,{layerId:"missing"})]),{code:"22023"});
  const state=(await query("select object_id, version, value from public.sync_objects order by object_id")).rows;
  assert.deepEqual(state.map(row=>[row.object_id,Number(row.version),row.value]),[
   ["a",2,null],["private",1,{id:"private",name:"Privat"}]
  ]);
  assert.deepEqual((await query("select cursor from public.sync_batches order by cursor")).rows.map(row=>Number(row.cursor)),[1,2]);

  // Two devices at the same feed position can update different objects.
  assert.equal(await submit(16,[upsert("pins","b",0,{layerId:"private"})]),3);
  assert.equal(await submit(17,[upsert("pins","c",0,{layerId:"private"})]),4);
  const remove=(collection,id)=>({collection,id,type:"delete",expectedVersion:1});
  await assert.rejects(submit(18,[remove("layers","private")]),{code:"22023"});
  assert.equal(await submit(19,[remove("layers","private"),remove("pins","b"),remove("pins","c")]),5);

  await db.exec("set role anon");
  await assert.rejects(query("select * from public.sync_projects"),{code:"42501"});
  await assert.rejects(submit(15,baseline),{code:"42501"});
  console.log("Supabase pilot SQL: two-account isolation, storage, retries, conflicts and rollback passed");
 }finally{await db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
