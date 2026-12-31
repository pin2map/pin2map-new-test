"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const grid=require("../domain/offline-map-grid.js");
const inventory=require("../domain/offline-map-inventory.js");
require("../adapters/storage/offline-map-connection.js");
require("../application/offline-map-queue.js");
require("../application/offline-map-download.js");
require("../application/offline-map-service.js");

test("grid anchors geographic cells across pan, world wrap, poles and overzoom",()=>{
  const camera={left:-28,top:-10,width:375,height:812,zoom:10};
  const fields=grid.visible(camera,"bright");
  const next=grid.visible({...camera,left:-11},"bright");
  assert.equal(fields[0].x,2047);
  assert.equal(fields[0].id,next[0].id);
  assert.equal(next[0].left,fields[0].left-17);
  assert.equal(fields[0].id,grid.cell("bright",11,2047,0).id);
  assert.equal(fields[0].part.detail.length,64);
  assert.equal(fields[0].part.tiles.length,89);
  assert.equal(new Set(fields[0].part.tiles).size,89);
  assert.equal(grid.cell("bright",10,0,0).part,undefined);
  assert.throws(()=>grid.cell("bright",11,0,2048));
  assert.ok(grid.visible({...camera,width:5000,height:2600},"bright").length<=256);
  assert.ok(grid.visible({...camera,zoom:19},"bright").every(f=>f.z===14&&f.part.detail.length===1));
});
const field=grid.cell("bright",13,201,101);
function pkg(id,detail,revision="20261227_080001_pt",sprite="a",glyph="b"){
  const tiles=Pin2MapOfflineMapPlan.section(detail,7,false).tiles;
  return {id,revision,origin:"openfreemap-public",available:true,style:"bright",resources:[
    {key:"sprite.json",kind:"sprite-index",hash:sprite},{key:"glyph/font/0",kind:"glyph",hash:glyph},
    ...tiles.map(key=>({key,kind:"tile",hash:key}))]};
}
test("coverage requires one compatible edition, style, sprite pair, glyph and verified content",()=>{
  const a=pkg("a",field.part.detail.slice(0,2)),b=pkg("b",field.part.detail.slice(1));
  const result=items=>grid.coverage(field,grid.index(items)).state;
  assert.equal(result([a,b]),"complete");
  assert.equal(result([a]),"partial");
  assert.equal(result([{...a,available:false}]),"missing");
  for(const incompatible of [{...b,revision:"older"},{...b,style:"liberty"},{...b,available:false},
    {...b,origin:"licensed-fixture"},pkg("c",field.part.detail.slice(2),undefined,"new"),
    pkg("d",field.part.detail.slice(2),undefined,undefined,"other")]){
    assert.equal(result([a,incompatible]),"partial");
  }
  assert.equal(inventory.coverTileKeys([a,b],field.part.tiles,"bright").state,"complete");
  assert.equal(inventory.coverTileKeys([a,pkg("c",field.part.detail.slice(1),undefined,"new")],
    field.part.tiles,"bright").state,"partial");
});
test("four transport states and three modes, one-off and session grants, cold start",()=>{
  let mode;
  const store={readPreference:()=>mode,writePreference:(_,v)=>{mode=v;}};
  const nav={connection:{effectiveType:"4g",downlink:200},onLine:true};
  const create=()=>new Pin2MapOfflineMapConnection(store,nav);
  const c=create();
  assert.equal(c.mode,"ask");assert.equal(c.transport(),"unknown");
  assert.equal(c.policy("unknown"),"allow");assert.equal(c.policy(),"ask");
  c.session="unknown";assert.equal(c.policy(),"allow");assert.equal(create().policy(),"ask");
  for(const [key,expected] of [["ask",["allow","ask","ask"]],["wifi",["allow","blocked","blocked"]],
    ["always",["allow","allow","allow"]]]){
    c.mode=key;
    for(const [i,t] of ["wifi","cellular","ethernet"].entries()){
      nav.connection.type=t;
      nav.onLine=true;assert.equal(create().policy(),expected[i]);
      nav.onLine=false;assert.equal(create().policy(),"offline");
    }
  }
  nav.onLine=true;c.mode="ask";nav.connection.type="cellular";
  assert.equal(c.policy("unknown"),"ask");
});
test("only eight explicit jobs, serial, deduplicated and connection checked again before each start",async t=>{
  const original=globalThis.Pin2MapOfflineMapService;
  t.after(()=>{globalThis.Pin2MapOfflineMapService=original;});
  let unblock,network=true;
  const starts=[];
  globalThis.Pin2MapOfflineMapService=class{lock(run){return run();}};
  const queue=new Pin2MapOfflineMapQueue({connection:{watch(){},policy:()=>network?"allow":"blocked"},
    change(){},installed(){},notice(){}});
  queue.run=async(_,job)=>{
    starts.push(job.id);
    await new Promise(resolve=>{unblock=resolve;});
  };
  for(let id=1;id<=8;id++)assert.ok(queue.enqueue({id}));
  assert.equal(queue.enqueue({id:3}),false);
  assert.throws(()=>queue.enqueue({id:9}),/Acht/);
  queue.cancel(2);
  assert.deepEqual(starts,[1]);unblock();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(starts,[1,3]);
  network=false;queue.check();assert.equal(queue.active.abort.signal.aborted,true);
  unblock();await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(starts,[1,3]);assert.equal(queue.paused.size,5);
});
test("provider pause survives the next job, oversized streams and failed transport checks do not publish",async()=>{
  for(const status of [429,503]){
    let pause,calls=0;
    const store={pending:()=>pause,transaction:(_,mode,op)=>op({pending:{put:r=>{pause=r;}}})};
    const service=new Pin2MapOfflineMapService(store,async()=>{
      calls++;return new Response("pause",{status,headers:{"retry-after":"150"}});
    });
    const read=()=>service.read(Pin2MapOfflineMapPlan.host+"/planet","source",{bytes:0,tiles:0},new AbortController().signal,async()=>{});
    await assert.rejects(read,/Anbieterpause/);
    assert.ok(pause.until>Date.now()+140000);
    await assert.rejects(read,/warten/);
    assert.equal(calls,1);
  }
  const store={pending:()=>null};
  let calls=0;
  const request=async()=>{calls++;return new Response(new Uint8Array(128001));};
  const read=allow=>new Pin2MapOfflineMapService(store,request,()=>allow).read(Pin2MapOfflineMapPlan.host+"/planet",
    "source",{bytes:0,tiles:0},new AbortController().signal,async()=>{});
  await assert.rejects(read(false),/Verbindung/);assert.equal(calls,0);
  await assert.rejects(read(true),/Größenlimit/);assert.equal(calls,1);
});

test("public-domain overview is reproducible, self-contained and bounded in the active shell",()=>{
  const fs=require("node:fs");
  const path=require("node:path");
  const read=file=>fs.readFileSync(path.join(__dirname,"..",file),"utf8");
  const world=read("assets/offline-world.json"),data=JSON.parse(world);
  const digest=require("node:crypto").createHash("sha256").update(world).digest("hex");
  assert.ok(read("adapters/map/offline-map-overview.js").includes(digest));
  assert.ok(read("sw.js").includes('"./assets/offline-world.json"'));
  assert.ok(Buffer.byteLength(world)<180000);
  assert.equal(data.countries.length,177);assert.equal(data.cities.length,1251);
  assert.ok(data.license.includes("Public Domain"));
  for(const polygon of [...data.land,...data.lakes])for(const ring of polygon){
    assert.equal(ring.length%2,0);
    assert.ok(ring.every(n=>Number.isInteger(n)&&n>=0&&n<=100000));
  }
});
