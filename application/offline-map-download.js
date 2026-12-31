"use strict";

(function(root){
  const coverage=root.Pin2MapOfflineMapCoverage||
    (typeof require==="function"?require("../domain/offline-map-coverage.js"):null);
  const {tiles:tileLimit,bytes:byteLimit}=coverage.budgets;
  const provider="https://tiles.openfreemap.org";

  function verifyEdition(url,response){
    const parsed=new URL(url);
    if(parsed.origin!==provider)return;
    const match=/^\/(planet|backup_planet)\/([a-zA-Z0-9._-]+)\/\d+\/\d+\/\d+\.pbf$/.exec(parsed.pathname);
    const debug=response.headers.get("x-ofm-debug");
    // OpenFreeMap nginx_config_gen.py: specific PBF expires 10y, wildcard 1d.
    // CORS exposes Cache-Control, but normally hides x-ofm-debug.
    const directives=response.headers.get("cache-control")?.split(",").map(x=>x.trim().toLowerCase()).sort();
    const specific=match&&/^\d{8}_\d{6}_pt$/.test(match[2])&&
      response.url===url&&!response.redirected&&response.status===200&&
      response.headers.get("content-type")==="application/vnd.mapbox-vector-tile"&&
      directives?.join(",")==="max-age=315360000,public";
    if(!match||(debug?debug.trim()!==`specific PBF ${match[1]} ${match[2]}`:!specific))
      throw new OfflineDownloadError("Kartendatenversion kann nicht sicher geprüft werden");
  }

  class OfflineDownloadError extends Error {
    constructor(message,{retryAt=null}={}){
      super(message);
      this.name="OfflineDownloadError";
      this.retryAt=retryAt;
    }
  }

  function assertPlan(resources,allowedOrigin){
    if(!Array.isArray(resources)||!resources.length)throw new TypeError("Ressourcenplan fehlt");
    const keys=new Set();
    let tiles=0,bytes=0;
    for(const entry of resources){
      const url=new URL(entry.url);
      if(url.protocol!=="https:"||url.origin!==allowedOrigin||url.username||url.password||url.hash)
        throw new OfflineDownloadError("Kartendatenquelle nicht freigegeben");
      if(!entry.key||keys.has(entry.key)||!Number.isSafeInteger(entry.maxBytes)||entry.maxBytes<1)
        throw new OfflineDownloadError("Keine belastbare Größenbilanz für Kartendownload");
      keys.add(entry.key);
      if(entry.kind==="tile")tiles++;
      bytes+=entry.maxBytes;
      if(tiles>tileLimit||bytes>byteLimit)
        throw new OfflineDownloadError("Kartenbereich überschreitet das Downloadlimit");
    }
    return {tiles,bytes};
  }

  function readRetryAfter(value,now){
    if(/^\d+$/.test(value||""))return now+Number(value)*1000;
    const date=Date.parse(value||"");
    return Number.isFinite(date)?Math.max(now,date):null;
  }

  async function readBody(response,maxBytes,signal){
    if(!response.body?.getReader)throw new OfflineDownloadError("Kartendaten können nicht sicher begrenzt werden");
    const reader=response.body.getReader();
    const chunks=[];
    let size=0,complete=false;
    try{
      while(true){
        signal?.throwIfAborted();
        const {done,value}=await reader.read();
        if(done){
          complete=true;
          break;
        }
        size+=value.byteLength;
        if(size>maxBytes)throw new OfflineDownloadError("Größenlimit einer Kartenressource erreicht");
        chunks.push(value);
      }
    }finally{
      if(!complete)await reader.cancel().catch(()=>{});
      reader.releaseLock();
    }
    if(!size)throw new OfflineDownloadError("Leere Kartenressource");
    return new Blob(chunks);
  }

  async function download({resources,allowedOrigin,fetchResource,withLock,store,signal,progress=()=>{},now=Date.now}){
    const estimate=assertPlan(resources,allowedOrigin);
    if(typeof withLock!=="function")throw new OfflineDownloadError("Download-Sperre nicht verfügbar");
    return withLock(async()=>{
      let bytes=0,count=0;
      const completed=[];
      // A single stream makes the reserved-byte limit independent of request scheduling.
      for(const entry of resources){
        signal?.throwIfAborted();
        const response=await fetchResource(entry.url,{signal,redirect:"error",credentials:"omit"});
        if(response.status===429)throw new OfflineDownloadError("Kartenanbieter bittet um eine Pause",{
          retryAt:readRetryAfter(response.headers.get("Retry-After"),now())
        });
        if(!response.ok||response.type==="opaque")
          throw new OfflineDownloadError("Kartenressource kann nicht geprüft werden");
        if(entry.kind==="tile"){
          try{verifyEdition(entry.url,response);}
          catch(error){await response.body?.cancel().catch(()=>{});throw error;}
        }
        const blob=await readBody(response,Math.min(entry.maxBytes,byteLimit-bytes),signal);
        bytes+=blob.size;
        completed.push(await store(entry,blob));
        progress({count:++count,total:resources.length,bytes,limit:estimate.bytes});
      }
      return {resources:completed,bytes};
    },signal);
  }

  const api=Object.freeze({download,assertPlan,OfflineDownloadError,verifyEdition,readBody,readRetryAfter});
  root.Pin2MapOfflineMapDownload=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
