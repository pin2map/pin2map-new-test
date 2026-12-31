"use strict";
(function(root){
  const grid=root.Pin2MapOfflineMapGrid;
  const plan=root.Pin2MapOfflineMapPlan;
  const tileURL=(template,z,x,y)=>template.replace("{z}",z).replace("{x}",x).replace("{y}",y);
  function onlineURL(key,template){
    if(/^tile\/\d+\/\d+\/\d+$/.test(key))return tileURL(template,...key.split("/").slice(1));
    if(/^earth\/[0-6]\/\d+\/\d+$/.test(key))return plan.host+"/natural_earth/ne2sr/"+key.slice(6)+".png";
    const glyph=/^glyph\/(Noto Sans (?:Regular|Bold|Italic))\/(\d+-\d+)$/.exec(key);
    if(glyph)return plan.host+"/fonts/"+encodeURIComponent(glyph[1])+"/"+glyph[2]+".pbf";
    throw new Error("Unbekannte Kartenressource");
  }
  async function prepare(renderer,{catalog,style,viewport,gap}){
    const {library,groups}=await catalog(style);
    const group=grid.select(groups,style,viewport());
    if(!group)return null;
    const releases=[],failures=new Set();
    let paused=false,until=0,cooldown=0;
    const release=()=>{paused=true;return Promise.all(releases.splice(0).map(unlock=>unlock()));};
    try{
      for(const pkg of group.packages)releases.push(await library.hold(pkg.id));
      const read=async row=>{
        if(paused)throw new Error("Karte wird aktualisiert");
        const body=await library.payload(row.hash);
        if(body?.size!==row.bytes||await root.Pin2MapOfflineMapLibrary.digest(body)!==row.hash)
          throw new Error("Lokale Kartenressource beschädigt");
        return body;
      };
      const json=async key=>JSON.parse(await (await read(group.keys.get(key))).text());
      const meta=plan.metadata(await json("source"));
      if(meta.revision!==group.revision)throw new Error("Abweichende Kartenversion");
      const {local}=plan.stylePlan(await json("original"),meta.min,meta.max);
      // A low zoom raster is optional in higher-zoom OFM02 packages. Its
      // address is still fixed by stylePlan, never supplied by an archive.
      const keys=new Map(group.keys);
      if(local.sources.ne2_shaded&&!Array.from(keys.values()).some(row=>row.kind==="earth")){
        delete local.sources.ne2_shaded;
        local.layers=local.layers.filter(layer=>layer.source!=="ne2_shaded");
      }
      local.sources.openmaptiles.sparse=true;
      const fallback=async(key,signal)=>{
        signal?.throwIfAborted();
        const url=onlineURL(key,meta.template);
        if(root.navigator.onLine===false||Date.now()<Math.max(until,cooldown)||failures.has(key))throw new Error("Offline");
        const response=await root.fetch(url,{signal,mode:"cors",credentials:"omit",redirect:"error",referrerPolicy:"strict-origin-when-cross-origin"});
        if(response.status===429||response.status===503){
          until=Math.max(Date.now()+60000,root.Pin2MapOfflineMapDownload.readRetryAfter(response.headers.get("Retry-After"),Date.now())||0);
        }
        if(response.status!==200||response.type==="opaque")throw new Error("Fehlende Kartenressource");
        if(key.startsWith("tile/")){
          try{root.Pin2MapOfflineMapDownload.verifyEdition(url,response);}
          catch(error){await response.body?.cancel().catch(()=>{});throw error;}
        }
        return (await root.Pin2MapOfflineMapDownload.readBody(response,2000000,signal)).arrayBuffer();
      };
      const resolve=async(key,signal)=>{
        const row=keys.get(key);
        try{
          if(row){
            const body=await read(row);
            return {data:row.kind==="sprite-index"?JSON.parse(await body.text()):await body.arrayBuffer()};
          }
          return {data:await fallback(key,signal)};
        }catch(error){
          signal?.throwIfAborted();
          if(paused)throw error;
          if(failures.size>=512)failures.clear();
          failures.add(key);
          if(failures.size===4)cooldown=Date.now()+10000;
          gap(key);
          if(key.startsWith("tile/")){
            // MapLibre sparse sources reproject a real ancestor on a 404.
            // Never fetch unseen parents as part of this fallback.
            let [,z,x,y]=key.split("/").map(Number);
            while(z>0){
              x=Math.floor(x/2);y=Math.floor(y/2);z--;
              if(keys.has("tile/"+z+"/"+x+"/"+y))
                throw Object.assign(new Error("Lokale Übersicht"),{status:404});
            }
            return {data:new ArrayBuffer(0)};
          }
          if(key.startsWith("earth/"))return {data:root.Pin2MapOfflineMapProtocol.transparent()};
          throw error;
        }
      };
      const lease=root.Pin2MapOfflineMapProtocol.register(renderer,local,keys,{resolve});
      return {...lease,group,release:()=>{lease.release();return release();},
        switchNeeded:()=>grid.select(groups,style,viewport())!==group,
        retry:()=>{if(Date.now()<until)return false;failures.clear();cooldown=0;return true;}};
    }catch(error){release();throw error;}
  }
  root.Pin2MapOfflineMapHybrid={prepare};
})(globalThis);
