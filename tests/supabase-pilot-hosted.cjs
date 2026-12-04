"use strict";
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");

function setting(name){
 const value=process.env[name];
 if(!value)throw Error(`Missing ${name}`);
 return value;
}

async function run(){
 const base=new URL(setting("PIN2MAP_PILOT_URL"));
 if(base.protocol!=="https:"||base.username||base.password||base.pathname!=="/"||base.search||base.hash)
  throw Error("Set PIN2MAP_PILOT_URL to the HTTPS origin of the dedicated test project");
 const apikey=setting("PIN2MAP_PILOT_PUBLISHABLE_KEY");
 const request=(endpoint,{token,body,contentType="application/json",...options}={})=>
  fetch(new URL(endpoint,base),{...options,body,redirect:"error",signal:AbortSignal.timeout(20000),
   headers:{apikey,...(token?{Authorization:"Bearer "+token}:{}),
    ...(body===undefined?{}:{"Content-Type":contentType}),...options.headers}});
 async function signIn(suffix){
  const res=await request("/auth/v1/token?grant_type=password",{method:"POST",
   body:JSON.stringify({email:setting(`PIN2MAP_PILOT_EMAIL_${suffix}`),
    password:setting(`PIN2MAP_PILOT_PASSWORD_${suffix}`)})});
  assert.equal(res.status,200,`Test account ${suffix} sign-in failed`);
  const {access_token,user}=await res.json();
  assert.ok(access_token&&user?.id,"Expected a signed-in test user");
  return {token:access_token,id:user.id};
 }
 const first=await signIn("A"),second=await signIn("B");
 assert.notEqual(first.id,second.id,"Use two distinct test accounts");
 const project=randomUUID(),batch=randomUUID();
 const created=await request("/rest/v1/sync_projects",{token:first.token,method:"POST",
  body:JSON.stringify({id:project})});
 assert.equal(created.status,201,"Test project creation failed");

 const write=(token,id,operations)=>request("/rest/v1/rpc/apply_sync_batch",{token,method:"POST",
  body:JSON.stringify({p_project:project,p_batch:id,p_operations:operations})});
 const layer={collection:"layers",id:"private",type:"upsert",expectedVersion:0,
  value:{id:"private",name:"Privat",visible:true}};
 for(let attempt=0;attempt<2;attempt++){
  const result=await write(first.token,batch,[layer]);
  assert.equal(result.status,200,"Batch application or retry failed");
  assert.equal(Number(await result.json()),1);
 }
 const conflict=await write(first.token,randomUUID(),[layer]);
 assert.equal(conflict.status,409,"Stale version must return a conflict");
 const denied=await write(second.token,randomUUID(),[layer]);
 assert.equal(denied.status,403,"Second account must be denied a write");

 const batches=`/rest/v1/sync_batches?project_id=eq.${project}&cursor=gt.0&select=cursor&order=cursor.asc`;
 const visible=await request(batches,{token:first.token});
 assert.equal(visible.status,200);
 assert.deepEqual((await visible.json()).map(row=>Number(row.cursor)),[1]);
 const hidden=await request(batches,{token:second.token});
 assert.equal(hidden.status,200);
 assert.deepEqual(await hidden.json(),[]);

 const folder=`pin2map-sync-pilot/${project}`;
 const content="<?xml version=\"1.0\"?><gpx version=\"1.1\" creator=\"pin2map pilot\"/>";
 const upload=(token,file)=>request(`/storage/v1/object/${folder}/${file}`,{
  token,method:"POST",body:content,contentType:"application/gpx+xml"});
 const uploaded=await upload(first.token,"test.gpx");
 assert.equal(uploaded.status,200,"Private attachment upload failed");
 const endpoint=`/storage/v1/object/authenticated/${folder}/test.gpx`;
 const own=await request(endpoint,{token:first.token});
 assert.equal(own.status,200);
 assert.equal(await own.text(),content);
 assert.ok([400,401,403,404].includes((await request(endpoint,{token:second.token})).status),
  "Second account must be denied attachment access");
 assert.ok([400,401,403,404].includes((await upload(second.token,"foreign.gpx")).status),
  "Second account must be denied attachment upload");
 console.log(`Hosted Supabase pilot passed with synthetic project ${project}`);
}

run().catch(error=>{console.error(error.message);process.exitCode=1;});
