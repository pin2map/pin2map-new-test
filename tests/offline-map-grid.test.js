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
  assert.equal(fields[0].x,1023);
  assert.equal(fields[0].id,next[0].id);
  assert.equal(next[0].left,fields[0].left-17);
  assert.equal(fields[0].id,grid.cell("bright",10,1023,0).id);
  assert.equal(fields[0].part.detail.length,256);
  assert.equal(fields[0].part.tiles.length,344);
  assert.equal(new Set(fields[0].part.tiles).size,344);
  assert.equal(grid.cell("bright",9,0,0).part,undefined);
  assert.equal(fields[0].width,256);
  const parts=new grid.Selection("bright");
  parts.set(fields[0],true);
  const old=[...parts.parts()];
  assert.equal(old.length,4);
  assert.ok(old.every(f=>f.z===11&&f.part.detail.length===64&&f.part.tiles.length===89));
  assert.deepEqual(new Set(old.flatMap(f=>f.part.detail)),new Set(fields[0].part.detail));
  const sources=old.map(f=>pkg(f.id,f.part.detail));
  assert.equal(grid.coverage(fields[0],grid.index(sources)).state,"complete");
  assert.equal(grid.coverage(fields[0],grid.index(sources.slice(1))).state,"partial");
  assert.equal(parts.estimate(grid.index(sources.slice(1))).tiles,85);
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
test("legacy ask and always without modal, explicit WiFi remains fail-closed after cold start",()=>{
  let mode;
  const store={readPreference:()=>mode,writePreference:(_,v)=>{mode=v;}};
  const nav={connection:{effectiveType:"4g",downlink:200},onLine:true};
  const create=()=>new Pin2MapOfflineMapConnection(store,nav);
  const c=create();
  assert.equal(c.mode,"always");assert.equal(c.transport(),"unknown");
  assert.equal(c.policy(),"allow");assert.equal(create().policy(),"allow");
  for(const [key,expected] of [["ask",["allow","allow","allow"]],["wifi",["allow","blocked","blocked"]],
    ["always",["allow","allow","allow"]]]){
    c.mode=key;
    for(const [i,t] of ["wifi","cellular","ethernet"].entries()){
      nav.connection.type=t;
      nav.onLine=true;assert.equal(create().policy(),expected[i]);
      nav.onLine=false;assert.equal(create().policy(),"offline");
    }
  }
  nav.onLine=true;c.mode="ask";nav.connection.type="cellular";
  assert.equal(c.policy(),"allow");
});
test("disjoint choice survives parent, child, world wrap, partial deselection and more than eight jobs",()=>{
  const choice=new grid.Selection("bright");
  const parent=grid.cell("bright",10,0,0),child=grid.cell("bright",14,16384,0);
  choice.set(child,true);
  assert.equal(choice.state(parent),"some");
  choice.set(parent,true);choice.set(child,true);
  assert.equal(choice.size,1);assert.equal(choice.state(child),"all");
  choice.set(child,false);assert.equal(choice.state(parent),"some");
  const details=[...choice.parts()].flatMap(f=>f.part.detail);
  assert.equal(new Set(details).size,255);assert.ok(!details.includes("14/0/0"));
  for(let i=1;i<=16;i++)choice.set(grid.cell("bright",10,i,0),true);
  const unique=new Set([...choice.parts()].flatMap(f=>f.part.tiles));
  const result=choice.estimate([]);
  assert.equal(result.tiles,unique.size);
  assert.ok(result.blocks>2&&result.bytes>50000000);
  assert.equal(choice.state(grid.cell("bright",14,16,0)),"all");
  choice.set(parent,false);
  assert.equal(choice.size,16);
});
test("one explicit start, immutable choice and no automatic restart or double start",async t=>{
  const original=globalThis.Pin2MapOfflineMapService;
  t.after(()=>{globalThis.Pin2MapOfflineMapService=original;});
  let unblock,network=true;
  const starts=[];
  globalThis.Pin2MapOfflineMapService=class{lock(run){return run();}};
  const queue=new Pin2MapOfflineMapQueue({connection:{watch(){},policy:()=>network?"allow":"blocked"},
    store:{unfinished:()=>[],pending:()=>null,saveBlock(){}},change(){},refresh(){},notice(){}});
  queue.run=async(_,block)=>{
    starts.push(block.number);
    await new Promise(resolve=>{unblock=resolve;});
  };
  await queue.restore();
  for(let i=0;i<12;i++)queue.toggle(grid.cell("bright",13,200+i,101),[]);
  assert.deepEqual(starts,[]);
  const done=queue.start("bright");
  await queue.start("bright");
  await new Promise(resolve=>setImmediate(resolve));
  assert.throws(()=>queue.toggle(field,[]),/Blockende/);
  assert.deepEqual(starts,[1]);
  network=false;queue.check();assert.equal(queue.active.abort.signal.aborted,true);
  unblock();await done;network=true;queue.check();
  assert.deepEqual(starts,[1]);
  const next=queue.start("bright");
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(starts,[1,2]);unblock();await next;
});
test("shared budget refuses tile 3001 and next reservation after 48 MB, including failures",async()=>{
  let calls=0;
  const service=new Pin2MapOfflineMapService({pending:()=>null},async()=>{calls++;throw Error("transport");});
  const read=budget=>service.read(Pin2MapOfflineMapPlan.host+"/a","tile",budget,new AbortController().signal,async()=>{});
  const budget={bytes:46000001,tiles:2998};
  await assert.rejects(read(budget),/transport/);
  assert.deepEqual(budget,{bytes:48000001,tiles:2999});
  await assert.rejects(read(budget),{code:"BLOCK_FULL"});
  await assert.rejects(read({bytes:0,tiles:3000}),{code:"BLOCK_FULL"});
  assert.equal(calls,1);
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
