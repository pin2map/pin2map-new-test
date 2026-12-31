"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const test=require("node:test");
const vm=require("node:vm");
const urlPolicy=require("../domain/note-image-url.js");
const source=fs.readFileSync(path.resolve(__dirname,"../workers/note-image-cache.js"),"utf8");
const week=7*24*60*60*1000;
function harness({limited=false,scope="https://app.test/preview/"}={}){
  const records=new Map(),requests=[],providers=new Map();
  let time=1000000,fail=null;
  const cache={
    async match(url){return records.get(url)?.clone();},
    async put(url,value){
      if(fail?.(url))throw Object.assign(new Error("Quota exhausted"),{name:"QuotaExceededError"});
      records.set(url,value.clone());
    },
    async delete(url){return records.delete(url);},
    async keys(){return [...records.keys()].map(url=>new Request(url));}
  };
  const worker={registration:{scope},Pin2MapNoteImageUrl:urlPolicy};
  const context={...worker,self:worker,URL,Request,Response,TextEncoder,AbortSignal,crypto,
    Date:{now:()=>time,parse:Date.parse},caches:{open:async()=>cache},fetch:async(url,options)=>{
      requests.push({url,options});
      const spec=providers.get(url)||{};
      if(spec.opaque&&options.mode==="cors")throw Error("CORS refused");
      if(spec.failure)throw Error("network failure");
      const res=new Response(spec.body||"synthetic",{status:spec.status||200,
        headers:{"content-type":spec.mime||"image/png","cache-control":spec.control||"public"}});
      Object.defineProperty(res,"url",{value:spec.redirect||url});
      if(spec.opaque)Object.defineProperty(res,"type",{value:"opaque"});
      return res;
    }};
  const code=limited?source.replace("const budget=100_000_000;","const budget=150;" )
    .replace("const opaqueReservation=8_000_000;","const opaqueReservation=60;")
    .replace("const metadataReservation=4096;","const metadataReservation=10;"):source;
  vm.runInNewContext(code,context,{filename:"workers/note-image-cache.js"});
  const message=async data=>{
    let answer,job;
    const accepted=worker.Pin2MapNoteImageCache.reply({data,source:{url:scope,id:"fixture"},
      ports:[{postMessage(value){answer=value;}}],waitUntil(value){job=value;}});
    assert.equal(accepted,true);
    await job;
    return answer;
  };
  const get=(url,refresh=false)=>message({type:"NOTE_IMAGE_LOAD",url,refresh});
  const seen=src=>message({type:"NOTE_IMAGE_USED",src});
  const list=async()=>await (await cache.match(scope+"__note_image_catalog"))?.json()||[];
  async function fetchImage(src,destination="image"){
    let pending;
    assert.equal(worker.Pin2MapNoteImageCache.serve({request:{url:src,method:"GET",mode:"no-cors",destination},
      clientId:"fixture",respondWith(response){pending=response;}}),true);
    return pending;
  }
  return {get,seen,list,fetchImage,providers,requests,records,
    advance:ms=>{time+=ms;},quota:functionForUrl=>{fail=functionForUrl;}};
}
const base="https://images.test/";
test("note image URLs require HTTPS and reject credentials and executable or local schemes",()=>{
  for(const href of ["http://images.test/a","javascript:alert(1)","data:image/png;base64,abc","file:///x.png",
    "blob:https://images.test/foo","https://name:hidden@images.test/a","/a.png"]){assert.equal(urlPolicy(href),null,href);}
  assert.equal(urlPolicy(base+"asset?size=small#part"),base+"asset?size=small");
});
test("classified responses need successful visible decoding before persistence, and only image requests receive them",async()=>{
  const h=harness();
  const good=base+"good",opaque=base+"opaque",reject=base+"false.jpg",noStore=base+"no-store",bad=base+"403";
  h.providers.set(opaque,{opaque:true});
  h.providers.set(reject,{mime:"text/html"});
  h.providers.set(noStore,{control:"private, no-store"});
  h.providers.set(bad,{status:403});
  h.providers.set(base+"downgrade",{redirect:"http://images.test/asset"});
  assert.equal(await h.get(reject),null);
  assert.equal(await h.get(bad),null);
  assert.equal(await h.get(base+"downgrade"),null);
  const handle=await h.get(good);
  assert.equal((await h.list()).length,0);
  assert.equal((await h.fetchImage(handle.src,"script")).type,"error");
  assert.equal(await (await h.fetchImage(handle.src)).text(),"synthetic");
  await h.seen(handle.src);
  assert.equal((await h.get(good)).src,handle.src);
  const op=await h.get(opaque);
  await h.seen(op.src);
  assert.ok((await h.list()).find(item=>item.url===opaque).size>8_000_000);
  const transient=await h.get(noStore);
  await h.seen(transient.src);
  assert.deepEqual((await h.list()).map(item=>item.url),[good,opaque]);
  assert.ok(h.requests.every(row=>row.options.credentials==="omit"&&row.options.referrerPolicy==="no-referrer"));
});
test("cache-first seven-day revalidation preserves the prior record until a replacement is decoded",async()=>{
  const h=harness(),url=base+"refresh";
  const original=await h.get(url);
  await h.seen(original.src);
  h.advance(week-1);
  assert.equal((await h.get(url)).stale,false);
  h.advance(1);
  assert.equal((await h.get(url)).stale,true);
  assert.equal(h.requests.length,1);
  h.providers.set(url,{failure:true});
  assert.equal(await h.get(url,true),null);
  assert.equal((await h.get(url)).src,original.src);
  h.providers.set(url,{opaque:true,body:"replacement"});
  const pending=await h.get(url,true);
  assert.equal(h.requests.at(-1).options.cache,"no-cache");
  assert.notEqual(pending.src,original.src);
  assert.equal((await h.get(url)).src,original.src);
  await h.seen(pending.src);
  assert.equal((await h.get(url)).src,pending.src);
  assert.equal((await h.get(url)).stale,false);
});
test("readable provider freshness and revalidation directives apply before offline reuse",async()=>{
  const h=harness(),required=base+"must-revalidate",noCache=base+"no-cache";
  h.providers.set(required,{control:"public, max-age=2, must-revalidate"});
  h.providers.set(noCache,{control:"no-cache"});
  const previous=await h.get(required);
  await h.seen(previous.src);
  await h.seen((await h.get(noCache)).src);
  assert.deepEqual((await h.list()).map(item=>item.url),[required]);
  h.advance(1999);
  assert.equal((await h.get(required)).src,previous.src);
  h.advance(1);
  h.providers.set(required,{failure:true});
  assert.equal(await h.get(required),null);
  assert.equal((await h.list())[0].src,previous.src);
});
test("byte reservations evict least recently used images and preserve the prior image on quota rejection",async()=>{
  const h=harness({limited:true});
  const first=base+"a",second=base+"b",third=base+"c";
  for(const url of [first,second]){
    h.providers.set(url,{body:"x".repeat(30)});
    await h.seen((await h.get(url)).src);
    h.advance(1);
  }
  await h.seen((await h.get(first)).src);
  h.providers.set(third,{body:"x".repeat(30)});
  await h.seen((await h.get(third)).src);
  assert.deepEqual((await h.list()).map(item=>item.url).sort(),[first,third]);
  const old=(await h.get(first)).src;
  const replacement=await h.get(first,true);
  h.quota(url=>url===replacement.src);
  await h.seen(replacement.src);
  assert.equal((await h.get(first)).src,old);
});
test("parallel decoded images share duplicate requests and safely publish under the budget",async()=>{
  const h=harness({limited:true});
  const one=base+"concurrent-one",two=base+"concurrent-two",large=base+"large";
  h.providers.set(large,{body:"x".repeat(200)});
  const [a,duplicate,b,oversize]=await Promise.all([h.get(one),h.get(one),h.get(two),h.get(large)]);
  assert.equal(duplicate.src,a.src);
  assert.equal(h.requests.filter(row=>row.url===one).length,1);
  assert.equal((await h.fetchImage(oversize.src)).ok,true);
  await Promise.all([a,b,oversize].map(entry=>h.seen(entry.src)));
  const entries=await h.list();
  assert.deepEqual(entries.map(row=>row.url).sort(),[one,two]);
  assert.ok(entries.reduce((sum,row)=>sum+row.size,0)<=150);
});
