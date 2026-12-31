"use strict";

const assert=require("node:assert/strict");
const test=require("node:test");
const coverage=require("../domain/offline-map-coverage.js");
const {download,assertPlan}=require("../application/offline-map-download.js");
const schema=require("../domain/offline-map-package.js");
const archive=require("../application/offline-map-archive.js");
const {digest}=require("../adapters/storage/offline-map-library.js");

test("regions wrap the antimeridian and corridors leave gaps between chains",()=>{
  assert.deepEqual(new Set(coverage.collect({kind:"region",south:1,north:2,west:179,east:-179},2,2)),
    new Set(["2/3/1","2/0/1"]));
  const disconnected={kind:"corridor",radiusMeters:1000,chains:[[[10,1],[10,2]],[[10,8],[10,9]]]};
  const a=coverage.collect(disconnected,8,8);
  const united=coverage.collect({...disconnected,chains:[disconnected.chains.flat()]},8,8);
  assert.ok(united.length>a.length);
  assert.ok(a.every(key=>united.includes(key)));
  assert.deepEqual(coverage.check(a,new Set(a.slice(1))),{state:"partial",missing:[a[0]]});
  assert.throws(()=>coverage.collect({kind:"region",south:-80,north:80,west:-180,east:180},8,8),/Kachelgrenze/);
});

const origin="https://fixture.invalid";
const item=(i,maxBytes=1)=>({key:"tile/"+i,kind:"tile",url:origin+"/"+i,maxBytes});

test("download admission rejects 3001 tiles and 50 MB + 1 byte",()=>{
  assert.equal(assertPlan(Array.from({length:3000},(_,i)=>item(i)),origin).tiles,3000);
  assert.throws(()=>assertPlan(Array.from({length:3001},(_,i)=>item(i)),origin),/Downloadlimit/);
  assert.equal(assertPlan([item(0,50_000_000)],origin).bytes,50_000_000);
  assert.throws(()=>assertPlan([item(0,50_000_001)],origin),/Downloadlimit/);
  assert.throws(()=>assertPlan([{...item(0),url:"https://other.invalid/tile"}],origin),/nicht freigegeben/);
  assert.throws(()=>assertPlan([item(0,NaN)],origin),/Größenbilanz/);
});

test("stream limit cancels excess data without publishing the partial resource",async()=>{
  let cancelled=false;
  const body=new ReadableStream({
    start(controller){controller.enqueue(new Uint8Array([0,1]));},
    cancel(){cancelled=true;}
  });
  const result=download({resources:[item(0)],allowedOrigin:origin,withLock:run=>run(),
    fetchResource:()=>new Response(body),store:()=>assert.fail("Partial resource written")});
  await assert.rejects(result,/Größenlimit/);
  assert.equal(cancelled,true);
});

test("429 provides Retry-After and makes no follow-up requests",async()=>{
  let calls=0;
  await assert.rejects(download({resources:[item(0),item(1)],allowedOrigin:origin,withLock:run=>run(),
    now:()=>5000,fetchResource:()=>{calls++;return new Response(null,{status:429,headers:{"Retry-After":"120"}});},
    store:()=>assert.fail("Unexpected response written")}),{retryAt:125000});
  assert.equal(calls,1);
});

test("a versioned OpenFreeMap tile URL does not establish the response edition",async()=>{
  const provider="https://tiles.openfreemap.org";
  const resources=[{...item(0),url:provider+"/planet/2026-12-19/0/0/0.pbf"}];
  for(const name of [null,"wildcard PBF planet","specific PBF planet 2026-12-26"]){
    const headers=name?{"x-ofm-debug":name}:{};
    await assert.rejects(download({resources,allowedOrigin:provider,withLock:run=>run(),
      fetchResource:()=>new Response(new Uint8Array([0]),{headers}),
      store:()=>assert.fail("Unverifiable edition written")}),/Kartendatenversion/);
  }
  const valid=await download({resources,allowedOrigin:provider,withLock:run=>run(),
    fetchResource:()=>new Response(new Uint8Array([0]),{headers:{"x-ofm-debug":"specific PBF planet 2026-12-19"}}),
    store:(_entry,body)=>body.size});
  assert.deepEqual(valid,{resources:[1],bytes:1});
});

async function fixture(){
  const style={version:8,sources:{local:{type:"vector",tiles:["tile/{z}/{x}/{y}"],bounds:[-180,-85,180,85],
    minzoom:0,maxzoom:0}},layers:[]};
  const rows=[
    ["style","style",new Blob([JSON.stringify(style)])],
    ["tile/0/0/0","tile",new Blob([new Uint8Array([26,0])])],
    ["license","license",new Blob(["Synthetische Prüfdaten"])]
  ];
  const payloads=new Map(),resources=[];
  for(const [key,kind,blob] of rows){
    const hash=await digest(blob);
    payloads.set(hash,blob);
    resources.push({key,kind,bytes:blob.size,hash});
  }
  return {manifest:{id:"fixture",name:"Prüfkarte",version:1,origin:"licensed-fixture",revision:"1",
    date:"2026-12-31",style:"liberty",resources},payloads};
}

test("complete archives deduplicate bytes, verify content and reject uncleared exports",async()=>{
  const {manifest,payloads}=await fixture();
  const manifests=[manifest,{...manifest,id:"second"}];
  const file=await archive.write(manifests,hash=>payloads.get(hash));
  const reopened=await archive.read(file,digest);
  assert.deepEqual(reopened.manifests,manifests);
  assert.equal(reopened.payloads.size,payloads.size);
  await assert.rejects(archive.read(new Blob([file.slice(0,-1),new Uint8Array([0])]),digest),/Prüfsumme/);
  await assert.rejects(archive.read(new Blob([file,new Blob(["excess"])]),digest),/Unerwartete Daten/);
  await assert.rejects(archive.write([{...manifest,origin:"openfreemap-public"}],hash=>payloads.get(hash)),/Exportfreigabe/);
});

test("offline styles cannot reference HTTPS tile origins or imported styles",async()=>{
  const {manifest,payloads}=await fixture();
  const {keys}=schema.validate(manifest);
  const style=JSON.parse(await payloads.get(keys.get("style").hash).text());
  assert.equal(schema.offlineStyle(style,"fixture",keys).sources.local.tiles[0],"p2mofm://fixture/tile/{z}/{x}/{y}");
  assert.throws(()=>schema.offlineStyle({...style,imports:[{url:"https://other.invalid/style"}]},"fixture",keys));
  style.sources.local.tiles=["https://other.invalid/tiles/{z}/{x}/{y}"];
  assert.throws(()=>schema.offlineStyle(style,"fixture",keys));
  assert.equal(schema.resourceKey("tile/../asset"),false);
});

test("inventory counts shared resources, previews deletions and protects reservations",()=>{
  const {inventory,list}=require("../domain/offline-map-inventory.js");
  const shared={hash:"a",bytes:100};
  const manifests=[
    {id:"one",name:"Bodensee",date:"2026-01-01",resources:[shared,{hash:"b",bytes:20}]},
    {id:"two",name:"Alpen",region:"Bodensee",date:"2026-12-01",resources:[shared],reserved:true}
  ];
  assert.deepEqual(inventory(manifests,["one"]),
    {packages:2,unique:120,logical:220,saved:100,freeable:20,blocked:[]});
  assert.equal(inventory(manifests,["one","two"]).freeable,0);
  assert.deepEqual(list(manifests,"boDENsee","name").map(pkg=>pkg.id),["two","one"]);
  assert.deepEqual(list(manifests,"","size").map(pkg=>pkg.id),["one","two"]);
});

test("coverage only combines available packages of a compatible edition and style",()=>{
  const {coverTileKeys}=require("../domain/offline-map-inventory.js");
  const template={style:"liberty",origin:"licensed-fixture",available:true,revision:"old"};
  const a={...template,id:"one",resources:[{key:"tile/1/0/0",kind:"tile"}]};
  const b={...template,id:"two",revision:"new",resources:[{key:"tile/1/0/1",kind:"tile"}]};
  const needed=["tile/1/0/0","tile/1/0/1"];
  assert.equal(coverTileKeys([a,b],needed,"liberty").state,"partial");
  assert.equal(coverTileKeys([a,{...b,revision:"old",available:false}],needed,"liberty").state,"partial");
  assert.equal(coverTileKeys([a,{...b,revision:"old",style:"bright"}],needed,"liberty").state,"partial");
  assert.deepEqual(coverTileKeys([a,{...b,revision:"old"}],needed,"liberty"),{
    state:"complete",missing:[],revision:"old",packages:["one","two"]
  });
});

const plan=require("../domain/offline-map-plan.js");
const glyphs=require("../domain/offline-map-glyphs.js");
test("edition check distinguishes CORS-visible specific PBF from provider fallback",()=>{
  const {verifyEdition}=require("../application/offline-map-download.js");
  const url=plan.host+"/planet/20261227_080001_pt/14/8609/5642.pbf";
  const specific={url,status:200,headers:new Headers({"cache-control":"max-age=315360000,public",
    "content-type":"application/vnd.mapbox-vector-tile"})};
  verifyEdition(url,specific);
  for(const policy of ["max-age=86400,public","no-store","max-age=315360000,private",""]){
    const headers=new Headers(specific.headers);
    headers.set("cache-control",policy);
    assert.throws(()=>verifyEdition(url,{...specific,headers}),/Kartendatenversion/);
  }
  assert.throws(()=>verifyEdition(url,{...specific,redirected:true}),/Kartendatenversion/);
  assert.throws(()=>verifyEdition(url,{...specific,url:url+"x"}),/Kartendatenversion/);
});

test("source zoom limits, user segments, real track gaps and buffered geometry",()=>{
  const meta=plan.metadata({tiles:[plan.host+"/planet/20261227_080001_pt/{z}/{x}/{y}.pbf"],minzoom:1,maxzoom:15});
  assert.equal(meta.max,15);
  assert.throws(()=>plan.metadata({tiles:[origin+"/planet/20261227_080001_pt/{z}/{x}/{y}.pbf"],minzoom:1,maxzoom:15}));
  const route={mode:"car",legs:[{geometry:{type:"MultiLineString",coordinates:[[[9,48],[9.1,48]],[[9.1,48],[9.1,48.1]]]}}]};
  const track={kind:"track",name:"Test",chains:[[[10,1],[10,2]],[[10,2],[10,8]],[[10,8],[10,9]]],trackGaps:[1]};
  const original=structuredClone([route,track]);
  const [,r,t]=plan.sources({bounds:[179,1,181,4]},route,[track]);
  assert.equal(r.area.radiusMeters,5000);
  assert.equal(t.area.chains.length,2);
  assert.equal(t.area.radiusMeters,2000);
  const parts=plan.sections(t.area,7,10,true,2);
  assert.ok(parts.length>1);
  assert.deepEqual(new Set(parts.flatMap(p=>p.tiles)),new Set(coverage.collect(t.area,7,10).map(k=>"tile/"+k)));
  assert.deepEqual([route,track],original);
  assert.ok(plan.sections(r.area,4,10,true)[0].tiles.some(key=>key.startsWith("earth/")));
  assert.ok(plan.sections(r.area,4,10,false).every(p=>!p.tiles.some(k=>k.startsWith("earth/"))));
  assert.ok(plan.sections({kind:"region",south:48,north:49,west:9,east:10},7,14,false)
    .every(p=>p.tiles.length<3000));
});

test("glyph planning reads tagged names, skips unused multilingual properties and rejects truncated PBF",()=>{
  const field=(tag,bytes)=>[tag*8+2,bytes.length,...bytes];
  const str=value=>[...new TextEncoder().encode(value)];
  const tile=Uint8Array.from(field(3,[...field(3,str("name")),...field(3,str("name:uk")),
    ...field(4,field(1,str("Łódź Αθήνα"))),...field(4,field(1,str("Львів"))),...field(2,field(2,[0,0,1,1]))]));
  assert.deepEqual(glyphs.ranges(tile),new Set([0,256,768]));
  assert.throws(()=>glyphs.ranges(tile.slice(0,-1)),/Unvollständige/);
});

test("offline archive accepts a multi-package backup over 50 MB and verifies each unique payload",async()=>{
  const {manifest,payloads}=await fixture();
  const manifests=[];
  for(let i=0;i<13;i++){
    const body=new Blob([new Uint8Array(4_000_000).fill(i+1)]);
    const hash=await digest(body);
    payloads.set(hash,body);
    manifests.push({...manifest,id:"test-"+i,resources:[...manifest.resources,{kind:"tile",key:"tile/1/1/1",bytes:body.size,hash}]});
  }
  const file=await archive.write(manifests,key=>payloads.get(key));
  assert.ok(file.size>50000000);
  assert.equal((await archive.read(file,digest)).payloads.size,16);
});

test("the protocol returns a parsed sprite index for MapLibre's SpriteJSON request",async()=>{
  require("../adapters/map/offline-map-protocol.js");
  const {manifest,payloads}=await fixture();
  for(const density of ["","@2x"])for(const suffix of [".png",".json"]){
    const body=new Blob([suffix===".json"?'{"pilot":{"x":0,"y":1}}':"pixels"]);
    const hash=await digest(body);
    payloads.set(hash,body);
    manifest.resources.push({key:"sprite"+density+suffix,kind:suffix===".json"?"sprite-index":"sprite",hash,bytes:body.size});
  }
  let handler;
  const lease=await globalThis.Pin2MapOfflineMapProtocol.prepare({addProtocol:(_,fn)=>handler=fn},manifest,{payload:h=>payloads.get(h)});
  assert.deepEqual((await handler({url:lease.prefix+"sprite.json"})).data,{pilot:{x:0,y:1}});
  lease.release();
});
