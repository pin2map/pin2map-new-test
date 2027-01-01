"use strict";
(function(root){
  const plan=root.Pin2MapOfflineMapPlan;
  const {verifyEdition,readBody,readRetryAfter}=root.Pin2MapOfflineMapDownload;
  const limits=root.Pin2MapOfflineMapCoverage.budgets;
  const json=async blob=>JSON.parse(await blob.text());
  const encode=value=>new Blob([JSON.stringify(value)]);
  const errorLimit="Downloadlimit erreicht. Bitte den Abschnitt verkleinern.";
  const digest=body=>root.Pin2MapOfflineMapLibrary.digest(body);

  class OfflineMapService {
    constructor(store,request=root.fetch.bind(root),allow=()=>true){
      this.store=store;this.request=request;this.allow=allow;
    }
    lock(run){
      if(!root.navigator.locks)throw new Error("Download-Sperre nicht verfügbar");
      return root.navigator.locks.request("pin2map:ofm-download",{ifAvailable:true},lock=>{
        if(!lock)throw new Error("In einem anderen Fenster läuft ein Download.");
        return run();
      });
    }
    async read(url,kind,budget,signal,checkpoint){
      const pause=(await this.store.pending("retry"))?.until;
      if(pause>Date.now())throw new Error("Bitte bis "+new Date(pause).toLocaleTimeString()+" warten.");
      const tile=kind==="tile"||kind==="earth";
      const cap=kind==="source"?128000:kind==="style"?512000:2000000;
      if(budget.bytes+cap>limits.bytes||tile&&budget.tiles>=limits.tiles)
        throw Object.assign(new Error(errorLimit),{code:"BLOCK_FULL"});
      if(!url.startsWith(plan.host+"/"))throw new Error("Unzulässige Kartenquelle");
      // Persist the entire reservation before I/O, even across a crash or abort.
      const before=budget.bytes;
      budget.bytes+=cap;
      if(tile)budget.tiles++;
      await checkpoint();
      signal.throwIfAborted();
      if(!this.allow())throw new Error("Verbindung geändert. Download pausiert.");
      const response=await this.request(url,{mode:"cors",signal,redirect:"error",credentials:"omit",
        referrerPolicy:"strict-origin-when-cross-origin"});
      try{
        if(response.status===429||response.status===503){
          const until=Math.max(Date.now()+60000,readRetryAfter(response.headers.get("Retry-After"),Date.now())||0);
          await this.store.transaction(["pending"],"readwrite",({pending})=>pending.put({key:"retry",until}));
          throw new Error("Anbieterpause bis "+new Date(until).toLocaleTimeString());
        }
        if(response.status!==200||response.type==="opaque"||/no-store/i.test(response.headers.get("cache-control")))
          throw new Error("Kartenressource nicht verfügbar ("+response.status+").");
        if(kind==="tile")verifyEdition(url,response);
        const length=Number(response.headers.get("content-length"));
        if(!Number.isSafeInteger(length)||length<0||length>cap)throw new Error("Größenlimit einer Kartenressource überschritten ("+cap+" Byte).");
        const blob=await readBody(response,cap,signal);
        budget.bytes=before+Math.max(blob.size,length);
        return blob;
      }catch(error){await response.body?.cancel().catch(()=>{});throw error;}
    }
    async checkManifest(pkg){
      try{
        await this.store.verify(pkg);
        const source=pkg.resources.find(r=>r.key==="source");
        const meta=plan.metadata(await json(await this.store.payload(source.hash)));
        return meta.revision===pkg.revision&&meta.max>=pkg.max&&meta.min<=pkg.min;
      }catch{return false;}
    }
    async verified(style){
      const packages=await this.store.list();
      for(const pkg of packages){
        if(pkg.origin!=="openfreemap-public"||style&&pkg.style!==style)continue;
        const release=await this.store.hold(pkg.id);
        try{pkg.available=await this.checkManifest(pkg);}
        finally{await release();}
      }
      return packages;
    }
    async source(signal,budget={bytes:0,tiles:0},checkpoint=async()=>{}){
      const source=await this.read(plan.host+"/planet","source",budget,signal,checkpoint);
      return {...plan.metadata(await json(source)),source:await source.arrayBuffer(),bytes:budget.bytes};
    }
    async localSource(group){
      const row=group.keys.get("source");
      const source=await this.store.payload(row.hash);
      if(!source||await digest(source)!==row.hash)throw new Error("Lokale Quelle hat sich geändert.");
      return {...plan.metadata(await json(source)),source:await source.arrayBuffer(),bytes:0};
    }
    metadata(signal){return this.lock(()=>this.source(signal));}
    discard(prefix=""){
      return this.lock(async()=>{
        const pause=await this.store.pending("retry");
        if(pause?.until>Date.now())throw new Error("Anbieterpause aktiv");
        await this.store.checkpoint(null,null,prefix);
      });
    }
    async download(input,signal,progress,prefix="",beforeReplace){
      return this.lock(async()=>this.transfer(input,signal,progress,prefix,beforeReplace));
    }
    async transfer(input,signal,progress,prefix,beforeReplace,block){
        const pending=await this.store.pending(prefix+"state");
        if(pending&&input)throw new Error("Zuerst den begonnenen Abschnitt fortsetzen oder verwerfen.");
        if(!pending&&!input)throw new Error("Kein ausstehender Download");
        const state=pending||{...input,resources:[],budget:{bytes:input.meta.bytes??input.meta.source.byteLength,tiles:0}};
        // A continuation has a new explicit block, never a new allowance
        // inside an existing block. Retain the previous reservation for audit.
        if(block){
          if(pending)state.previousBudget=state.budget;
          state.budget=block.budget;
          state.blockId=block.id;
        }
        const {part,meta,style,resources,budget}=state;
        const parsed=plan.metadata(await json(new Blob([meta.source])));
        if(parsed.template!==meta.template||parsed.revision!==meta.revision||parsed.min>part.min||parsed.max<part.max)
          throw new Error("Ungültige Quelle im Teilstand");
        const startBytes=budget.bytes;
        const map=new Map(resources.map(row=>[row.key,row]));
        const payloads=new Map();
        const previous=(await this.store.list()).filter(pkg=>pkg.origin==="openfreemap-public"&&pkg.revision===meta.revision);
        const source=new Blob([meta.source]);
        const sourceHash=await digest(source);
        const reuse=new Map();
        for(const pkg of previous){
          if(!pkg.resources.some(row=>row.key==="source"&&row.hash===sourceHash))continue;
          for(const row of pkg.resources)if(row.kind==="tile"||row.kind==="earth")reuse.set(row.key,row);
        }
        // The verified group pins one source, original style, both sprite
        // scales and compatible glyphs across the whole geographic area.
        const group=block?.group;
        if(group&&!state.expected&&group.keys.get("source")?.hash===sourceHash)
          for(const [key,row] of group.keys)if(key==="original"||row.kind==="tile")reuse.set(key,row);
        const checkpoint=()=>this.store.checkpoint(state,null,prefix);
        await checkpoint();
        const get=async(key,kind,url,custom)=>{
          signal.throwIfAborted();
          let row=map.get(key),body;
          if(row){
            const entry=await this.store.pending(prefix+key);
            body=entry&&new Blob([entry.data]);
            if(!body||await digest(body)!==row.hash)throw new Error("Zwischenspeicher beschädigt. Abschnitt neu starten.");
          }else{
            const existing=reuse.get(key);
            if(existing){
              body=await this.store.payload(existing.hash);
              if(!body||await digest(body)!==existing.hash)body=null;
            }
            // A smaller new choice may intersect a larger paused field.
            // Reuse only bytes with the same TileJSON and a verified digest.
            const partial=block?.partial?.get(sourceHash+":"+key);
            if(!body&&partial){
              const data=(await this.store.pending(partial.key))?.data;
              if(data){
                const candidate=new Blob([data]);
                if(await digest(candidate)===partial.hash)body=candidate;
              }
            }
            body??=custom||await this.read(url,kind,budget,signal,checkpoint);
            row={key,kind,hash:await digest(body),bytes:body.size};
            resources.push(row);map.set(key,row);
            await this.store.checkpoint(state,{key,data:await body.arrayBuffer()},prefix);
          }
          payloads.set(row.hash,body);
          progress({verified:resources.length,tiles:resources.filter(r=>["tile","earth"].includes(r.kind)).length,
            total:part.tiles.length,bytes:budget.bytes,stored:resources.reduce((n,r)=>n+r.bytes,0)});
          return body;
        };
        if(!["liberty","bright","positron"].includes(style)||part.tiles.length>limits.tiles)throw new Error(errorLimit);
        await get("source","source",null,new Blob([meta.source]));
        const original=await json(await get("original","source",plan.host+"/styles/"+style));
        if(!state.expected){
          for(const pkg of previous){
            if(pkg.style!==style||!pkg.resources.some(row=>row.key==="original"&&row.hash===map.get("original").hash))continue;
            if(group&&!group.packages.some(p=>p.id===pkg.id))continue;
            for(const row of pkg.resources)if(["sprite","sprite-index","glyph"].includes(row.kind))reuse.set(row.key,row);
          }
        }
        const {local,fonts}=plan.stylePlan(original,part.min,part.max);
        await get("style","style",null,encode(local));
        await get("license","license",null,new Blob([root.Pin2MapOfflineMapLicenses]));
        for(const suffix of ["","@2x"]){
          const index=await get("sprite"+suffix+".json","sprite-index",original.sprite+suffix+".json");
          if(!Object.keys(await json(index)).length)throw new Error("Symbolindex fehlt");
          const png=await get("sprite"+suffix+".png","sprite",original.sprite+suffix+".png");
          const image=await root.createImageBitmap(png);image.close();
        }
        const ranges=new Set([0]);
        for(const key of part.tiles){
          const [kind,z,x,y]=key.split("/");
          const url=kind==="tile"?meta.template.replace("{z}",z).replace("{x}",x).replace("{y}",y):
            plan.host+"/natural_earth/ne2sr/"+[z,x,y].join("/")+".png";
          const body=await get(key,kind,url);
          if(kind==="tile")root.Pin2MapOfflineMapGlyphs.ranges(new Uint8Array(await body.arrayBuffer()),ranges);
          else{const image=await root.createImageBitmap(body);image.close();}
        }
        for(const font of fonts)for(const start of ranges){
          const range=start+"-"+(start+255);
          const glyph=await get("glyph/"+font+"/"+range,"glyph",plan.host+"/fonts/"+encodeURIComponent(font)+"/"+range+".pbf");
          if(new Uint8Array(await glyph.slice(0,1).arrayBuffer())[0]!==10)throw new Error("Fehlerhafte Schriftdatei");
        }
        signal.throwIfAborted();
        const {name,id,automatic,region,expected}=state;
        const manifest={version:1,id,name,automatic,region,origin:"openfreemap-public",style,
          revision:meta.revision,date:new Date().toISOString(),resources,detail:part.detail,min:part.min,max:part.max,
          center:part.center,corners:part.corners,bytes:block?budget.bytes-startBytes:budget.bytes,fonts,ranges:[...ranges]};
        const schema=root.Pin2MapOfflineMapPackage;
        schema.offlineStyle(local,id,schema.validate(manifest).keys);
        if(expected)await beforeReplace?.();
        await this.store.install(manifest,payloads,{replace:!!expected,expected,finish:true,prefix});
        return manifest;
    }
    async coverage(areas,min,max,style,session){
      let required;
      try{
        required=new Set(areas.flatMap(area=>root.Pin2MapOfflineMapCoverage.plan(area,min,max)).map(k=>"tile/"+k));
      }catch(error){
        if(!(error instanceof RangeError))throw error;
        if(session?.navigation)await this.store.reserve(session,[]);
        return {state:"unavailable",packages:[],missing:[],reason:error.message};
      }
      const manifests=(await this.store.list()).filter(p=>p.style===style&&p.origin==="openfreemap-public");
      const releases=[];
      try{
        for(const pkg of manifests){
          releases.push(await this.store.hold(pkg.id));
          pkg.available=await this.checkManifest(pkg);
        }
        const result=root.Pin2MapOfflineMapInventory.coverTileKeys(manifests,required,style);
        const used=manifests.filter(p=>result.packages.includes(p.id));
        if(session?.navigation){
          session.navigation.offlineReady=!!session.shell&&result.state==="complete"&&used.length>0;
          session.navigation.mapRevision=result.revision;
        }
        if(session?.navigation||session&&result.state==="complete"&&used.length)
          await this.store.reserve(session,result.packages);
        return {...result,bytes:root.Pin2MapOfflineMapInventory.inventory(used).unique};
      }finally{for(const release of releases)release();}
    }
    release(session){return this.store.release(session);}
  }
  root.Pin2MapOfflineMapService=OfflineMapService;
})(globalThis);
