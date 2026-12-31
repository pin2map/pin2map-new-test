"use strict";

(function(root){
  const week=7*24*60*60*1000;
  const budget=100_000_000;
  const opaqueReservation=8_000_000;
  const metadataReservation=4096;
  const pendingLifetime=60_000;
  const scope=root.registration.scope;
  const cacheName="pin2map-note-images-v1:"+scope;
  const imageBase=new URL("./__note_image/",scope).href;
  const catalogKey=new URL("./__note_image_catalog",scope).href;
  const pending=new Map(),fetches=new Map();
  let writes=Promise.resolve(),cleaned=false;
  function write(operation){
    const result=writes.then(()=>root.navigator?.locks?root.navigator.locks.request(cacheName,operation):operation());
    writes=result.catch(()=>{});
    return result;
  }
  async function catalog(cache){
    const response=await cache.match(catalogKey);
    return response?response.json():[];
  }
  const saveCatalog=(cache,entries)=>cache.put(catalogKey,new Response(JSON.stringify(entries)));
  const openCache=()=>caches.open(cacheName);
  async function removeOrphans(cache,entries){
    if(cleaned)return;
    const current=new Set(entries.map(item=>item.src));
    const keys=await cache.keys();
    await Promise.all(keys.filter(key=>key.url.startsWith(imageBase)&&!current.has(key.url))
      .map(key=>cache.delete(key)));
    cleaned=true;
  }
  function prunePending(){
    const now=Date.now();
    for(const [key,entry] of pending)if(now-entry.created>pendingLifetime)pending.delete(key);
  }
  async function fetched(url,refresh,previous){
    const options={credentials:"omit",referrerPolicy:"no-referrer",cache:refresh?"no-cache":"default",
      signal:AbortSignal.timeout(18000)};
    const validators={};
    if(previous?.url===url&&previous.type!=="opaque"){
      const etag=previous.headers.get("etag"),modified=previous.headers.get("last-modified");
      if(etag)validators["If-None-Match"]=etag;
      if(modified)validators["If-Modified-Since"]=modified;
    }
    let response;
    if(Object.keys(validators).length){
      try{
        response=await fetch(url,{...options,mode:"cors",redirect:"error",headers:validators});
        // A provider can support CORS for ordinary GET but reject conditions.
        if(!response.ok&&response.status!==304)response=null;
      }catch{/* Retry using the browser's regular HTTP revalidation. */}
    }
    if(!response){
      try{response=await fetch(url,{...options,mode:"cors"});}
      catch{response=await fetch(url,{...options,mode:"no-cors"});}
    }
    const updatedHeaders=response.headers;
    if(response.status===304&&previous)response=previous;
    const opaque=response.type==="opaque";
    if(!opaque&&(!response.ok||!root.Pin2MapNoteImageUrl(response.url)||
       !/^image\/[a-z\d.+-]+(?:\s*;|$)/i.test(response.headers.get("content-type")||"")))return null;
    const header=name=>updatedHeaders.get(name)??response.headers.get(name);
    const control=header("cache-control")||"";
    const expires=Date.parse(header("expires")||"");
    const maxAge=control.match(/(?:^|,)\s*max-age\s*=\s*"?(\d+)/i)?.[1];
    const mustValidate=/(?:^|,)\s*must-revalidate\s*(?:,|$)/i.test(control);
    const now=Date.now();
    const freshness=maxAge!==undefined?Math.max(0,Number(maxAge)-(Number(updatedHeaders.get("age"))||0))*1000:
      Number.isFinite(expires)?Math.max(0,expires-now):week;
    return {response,opaque,mustValidate,nextCheck:now+Math.min(week,freshness),
      cacheable:!/(?:^|,)\s*(?:no-store|no-cache)(?:\s*[,=]|\s*$)/i.test(control),
      created:now,clients:new Set()};
  }
  async function load(url,client,refresh){
    let previous;
    try{
      const cache=await openCache();
      const record=(await catalog(cache)).find(item=>item.url===url);
      if(record){
        previous=await cache.match(record.src);
        if(previous&&!refresh){
          const stale=Date.now()>=(record.nextCheck??record.fetched+week);
          if(!stale||!record.mustValidate)return {src:record.src,stale};
          refresh=true;
        }
      }
    }catch{/* Cache access must not prevent online display. */}
    prunePending();
    let task=fetches.get(url);
    if(!task){
      if(pending.size>=16){
        const completed=[...pending].find(([,entry])=>entry.confirmed&&!entry.cacheable);
        if(completed)pending.delete(completed[0]);
      }
      if(pending.size+fetches.size>=16||fetches.size>=4)return {retry:true};
      task=fetched(url,refresh,previous).then(entry=>{
        if(!entry)return null;
        entry.url=url;
        entry.src=new URL(crypto.randomUUID(),imageBase).href;
        pending.set(entry.src,entry);
        return entry;
      }).finally(()=>fetches.delete(url));
      fetches.set(url,task);
    }
    const entry=await task;
    if(!entry)return null;
    entry.clients.add(client);
    return {src:entry.src,pending:true};
  }
  async function bodySize(response,limit){
    const reader=response.clone().body?.getReader();
    if(!reader)return 0;
    let size=0;
    try{
      while(size<=limit){
        const {value,done}=await reader.read();
        if(done)return size;
        size+=value.byteLength;
      }
      return size;
    }finally{void reader.cancel().catch(()=>{});}
  }
  async function persist(entry){
    const metadata=metadataReservation+new TextEncoder().encode(entry.url).byteLength;
    const size=metadata+(entry.opaque?opaqueReservation:await bodySize(entry.response,budget-metadata));
    if(size>budget)return false;
    const cache=await openCache();
    const previous=await catalog(cache);
    await removeOrphans(cache,previous);
    const old=previous.find(item=>item.url===entry.url);
    const record={url:entry.url,src:entry.src,size,fetched:entry.created,used:Date.now(),
      nextCheck:entry.nextCheck,mustValidate:entry.mustValidate};
    const kept=previous.filter(item=>item.url!==entry.url).sort((a,b)=>a.used-b.used);
    let total=kept.reduce((sum,item)=>sum+item.size,size);
    const victims=[];
    while(total>budget){
      const item=kept.shift();
      victims.push(item);
      total-=item.size;
    }
    // Publish the replacement only once its body exists. A quota failure may
    // reclaim LRU entries, but the prior value of this URL remains available.
    try{await cache.put(entry.src,entry.response.clone());}
    catch(error){
      if(error.name!=="QuotaExceededError")throw error;
      if(!victims.length&&kept.length)victims.push(kept.shift());
      if(!victims.length)throw error;
      await saveCatalog(cache,previous.filter(item=>!victims.includes(item)));
      await Promise.all(victims.map(item=>cache.delete(item.src)));
      await cache.put(entry.src,entry.response.clone());
    }
    try{await saveCatalog(cache,[...kept,record]);}
    catch(error){await cache.delete(entry.src);throw error;}
    await Promise.all([...victims,old].filter(Boolean).map(item=>cache.delete(item.src)));
    return true;
  }
  async function used(src,client){
    const entry=pending.get(src);
    if(entry){
      if(!entry.clients.has(client)||entry.confirmed)return;
      entry.confirmed=true;
      if(entry.cacheable){
        try{
          if(await persist(entry)){pending.delete(src);return;}
        }finally{entry.cacheable=false;}
      }
      return;
    }
    const cache=await openCache();
    const list=await catalog(cache);
    const record=list.find(item=>item.src===src);
    if(record){record.used=Date.now();await saveCatalog(cache,list);}
  }
  function reply(event){
    const data=event.data,port=event.ports?.[0],client=event.source;
    if(!port||!client?.url?.startsWith(scope))return false;
    let result;
    if(data?.type==="NOTE_IMAGE_LOAD"){
      const url=root.Pin2MapNoteImageUrl(data.url);
      result=url?load(url,client.id,data.refresh===true):Promise.resolve(null);
    }else if(data?.type==="NOTE_IMAGE_USED"&&typeof data.src==="string"&&data.src.startsWith(imageBase)){
      result=write(()=>used(data.src,client.id));
    }else if(data?.type==="NOTE_IMAGE_REJECT"&&typeof data.src==="string"){
      const entry=pending.get(data.src);
      if(entry?.clients.delete(client.id)&&!entry.clients.size&&!entry.confirmed)pending.delete(data.src);
      result=Promise.resolve();
    }else return false;
    event.waitUntil(result.then(value=>port.postMessage(value??null),()=>port.postMessage(null)));
    return true;
  }
  function serve(event){
    const {url,method,destination,mode}=event.request;
    if(!url.startsWith(imageBase))return false;
    event.respondWith((async()=>{
      if(method!=="GET"||destination!=="image"||mode!=="no-cors")return Response.error();
      prunePending();
      const entry=pending.get(url);
      if(entry?.clients.has(event.clientId))return entry.response.clone();
      return await (await openCache()).match(url)||Response.error();
    })().catch(()=>Response.error()));
    return true;
  }
  root.Pin2MapNoteImageCache={reply,serve};
})(self);
