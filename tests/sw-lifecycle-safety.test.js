"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const source=fs.readFileSync(path.join(__dirname,"..","sw.js"),"utf8");
function harness({offline=false,failAsset=null,failCache=null}={}){
 const handlers={},stores=new Map(),fetched=[];
 let skipped=0,claimed=0;
 const origin="https://example.test",scope=origin+"/preview/";
 const key=request=>typeof request==="string"?new URL(request,scope).href:request.url;
 const cache=name=>{
  if(!stores.has(name)){
   const entries=new Map();
   stores.set(name,{entries,
    async match(request){return entries.get(key(request));},
    async put(request,response){entries.set(key(request),response.clone());},
    async keys(){return [...entries.keys()].map(url=>new Request(url));},
    async delete(request){return entries.delete(key(request));}
   });
  }
  return stores.get(name);
 };
 const caches={open:async name=>{if(name===failCache)throw Error("cache unavailable");return cache(name);},keys:async()=>[...stores.keys()],delete:async name=>stores.delete(name)};
 const worker={location:{origin},registration:{scope},
  addEventListener(type,fn){handlers[type]=fn;},
  async skipWaiting(){skipped++;},clients:{async claim(){claimed++;}}
 };
 const fetch=async request=>{
  const url=key(request);fetched.push(url);
  if(offline)throw Error("offline");
  if(failAsset&&url.includes(failAsset))throw Error("asset failed");
  return new Response("asset:"+url,{status:200});
 };
 const context=vm.createContext({...worker,caches,fetch,Request,Response,URL,Date,Promise,console,setTimeout,clearTimeout});
 context.self=context;
 context.importScripts=(...files)=>{
  for(const name of files)vm.runInContext(fs.readFileSync(path.join(__dirname,"..",name),"utf8"),context,{filename:name});
 };
 vm.runInContext(source,context,{filename:"sw.js"});
 const dispatch=(type,request)=>{
  let pending;
  handlers[type]({request,waitUntil(p){pending=Promise.resolve(p);},respondWith(p){pending=Promise.resolve(p);}});
  return pending;
 };
 return {dispatch,cache,stores,fetched,worker,get skipped(){return skipped;},get claimed(){return claimed;}};
}
const workerVersion=source.match(/const CACHE='([^']+)'/)?.[1];
assert.match(workerVersion||"",/^pin2map-new-v\d+$/);
test("incomplete offline-shell installation must not activate a new worker",async()=>{
 const h=harness({failAsset:"styles.css"});
 await assert.rejects(h.dispatch("install"),/asset failed/);
 assert.equal(h.skipped,0);
});
test("successful installation caches app shell before activation",async()=>{
 const h=harness();await h.dispatch("install");
 assert.equal(h.skipped,1);
 for(const name of ["./app.js","./index.html","./styles.css"]){
  assert.ok(await h.cache(workerVersion).match(name),name+" must be cached at install");
 }
});
test("reinstalling the same shell never replaces intact assets but repairs damaged or missing ones",async()=>{
 const h=harness();
 await h.dispatch("install");
 const store=h.cache(workerVersion),before=h.fetched.length;
 const original=store.put.bind(store),writes=[];
 store.put=async(url,response)=>{writes.push(url);return original(url,response);};
 const script="./domain/object-search.js",world="./assets/offline-world.json";
 const expected=await (await store.match(script)).clone().text();
 await original(script,new Response("X"+expected.slice(1)));
 await store.delete(world);
 await h.dispatch("install");
 assert.equal(h.fetched.length,before*2);
 assert.deepEqual(writes.sort(),[world,script]);
 assert.equal(await (await store.match(script)).text(),expected);
 assert.ok(await store.match(world));
 assert.equal(h.skipped,2);
});
test("activation removes old app shells but preserves previously viewed OSM tiles and metadata",async()=>{
 const h=harness();
 await h.cache("pin2map-new-v1").put("./old.js",new Response("old"));
 await h.cache(workerVersion).put("./app.js",new Response("current"));
 const url="https://tile.openstreetmap.org/1/1/1.png";
 await h.cache("pin2map-viewed-osm-tiles-v1").put(url,new Response("saved tile"));
 await h.cache("pin2map-viewed-osm-tile-metadata-v1").put("./metadata",new Response("metadata"));
 const noteImages="pin2map-note-images-v1:https://example.test/preview/";
 await h.cache(noteImages).put("./__note_image/saved",new Response("saved image"));
 await h.dispatch("activate");
 assert.equal(h.claimed,1);
 assert.equal(h.stores.has("pin2map-new-v1"),false);
 for(const name of [workerVersion,"pin2map-viewed-osm-tiles-v1","pin2map-viewed-osm-tile-metadata-v1",noteImages]){
  assert.ok(h.stores.has(name),name+" must survive update");
 }
});
test("offline reuses previously viewed tile even without freshness metadata",async()=>{
 const h=harness({offline:true});
 const url="https://tile.openstreetmap.org/1/1/1.png";
 await h.cache("pin2map-viewed-osm-tiles-v1").put(url,new Response("saved tile"));
 const result=await h.dispatch("fetch",new Request(url));
 assert.equal(await result.text(),"saved tile");
 assert.ok(await h.cache("pin2map-viewed-osm-tiles-v1").match(url));
});
test("offline app-shell request reuses canonical cached script",async()=>{
 const h=harness({offline:true});
 const url="https://example.test/preview/app.js";
 await h.cache(workerVersion).put(url,new Response("saved app"));
 const result=await h.dispatch("fetch",new Request(url));
 assert.equal(await result.text(),"saved app");
});

test("online tiles load when CacheStorage is unavailable and OSM Deutsch bypasses the custom cache",async()=>{
 const h=harness({failCache:"pin2map-viewed-osm-tiles-v1"});
 const url="https://tile.openstreetmap.org/1/1/1.png";
 assert.equal(await (await h.dispatch("fetch",new Request(url))).text(),"asset:"+url);
 assert.equal(h.dispatch("fetch",new Request("https://tile.openstreetmap.de/1/1/1.png")),undefined);
});
test("concurrent viewed tile writes bound the cache and remove old metadata",async()=>{
 const h=harness();
 const tiles=h.cache("pin2map-viewed-osm-tiles-v1");
 const meta=h.cache("pin2map-viewed-osm-tile-metadata-v1");
 const url=index=>"https://tile.openstreetmap.org/10/"+index+"/1.png";
 const metadata=index=>"./__tile-cache-metadata?"+new URLSearchParams({tile:url(index)});
 for(let index=0;index<512;index++){
  await tiles.put(url(index),new Response(null));
  await meta.put(metadata(index),new Response(null));
 }
 await Promise.all([512,513].map(index=>h.dispatch("fetch",new Request(url(index)))));
 assert.equal(tiles.entries.size,512);
 assert.equal(meta.entries.size,512);
 assert.equal(await tiles.match(url(0)),undefined);
 assert.equal(await meta.match(metadata(1)),undefined);
 assert.ok(await tiles.match(url(513)));
 assert.ok(await meta.match(metadata(513)));
});

test("offline does not reuse an expired tile that requires revalidation",async()=>{
 const h=harness({offline:true});
 const url="https://tile.openstreetmap.org/1/1/1.png";
 await h.cache("pin2map-viewed-osm-tiles-v1").put(url,new Response("expired",{
  headers:{"Cache-Control":"max-age=0, must-revalidate"}
 }));
 const result=await h.dispatch("fetch",new Request(url));
 assert.equal(result.type,"error");
});
