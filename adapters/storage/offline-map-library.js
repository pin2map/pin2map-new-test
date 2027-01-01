"use strict";

(function(root){
  function request(operation){
    return new Promise((resolve,reject)=>{
      operation.onsuccess=()=>resolve(operation.result);
      operation.onerror=()=>reject(operation.error);
    });
  }

  function completion(transaction){
    return new Promise((resolve,reject)=>{
      transaction.oncomplete=resolve;
      transaction.onabort=()=>reject(transaction.error||new Error("Kartenspeichertransaktion abgebrochen"));
    });
  }

  async function digest(blob){
    const hash=await root.crypto.subtle.digest("SHA-256",await blob.arrayBuffer());
    return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,"0")).join("");
  }

  class OfflineMapLibrary {
    constructor(database){this.database=database;}

    static async open({indexedDB=root.indexedDB,scope=root.location.pathname.replace(/[^/]*$/,"")}={}){
      const opening=indexedDB.open("pin2map-offline-library:"+scope,2);
      opening.onupgradeneeded=()=>{
        for(const [name,keyPath] of [["packages","id"],["blobs","hash"],["reservations","id"],["pending","key"]])
          if(!opening.result.objectStoreNames.contains(name))opening.result.createObjectStore(name,{keyPath});
      };
      const db=await request(opening);
      db.onversionchange=()=>db.close();
      return new OfflineMapLibrary(db);
    }

    async transaction(names,mode,operation){
      const transaction=this.database.transaction(names,mode);
      const done=completion(transaction);
      done.catch(()=>{});
      try{
        const result=await operation(Object.fromEntries(names.map(name=>[name,transaction.objectStore(name)])));
        await done;
        return result;
      }catch(error){
        try{transaction.abort();}catch{/* Already ended. */}
        await done.catch(()=>{});
        throw error;
      }
    }

    pending(key){
      return this.transaction(["pending"],"readonly",({pending})=>request(pending.get(key)));
    }

    saveBlock(style,record,expectedId){
      return this.transaction(["pending"],"readwrite",async({pending})=>{
        const key="grid:block:"+style;
        // A stale tab editing its own selection cannot replace a newer start.
        const current=await request(pending.get(key));
        if(expectedId&&current?.id!==expectedId)return;
        await request(pending.put({...current,...record,key}));
      });
    }

    async unfinished(){
      return this.transaction(["pending"],"readonly",async({pending})=>{
        const keys=await request(pending.getAllKeys());
        return Promise.all(keys.filter(k=>k.startsWith("grid:")&&k.endsWith(":state"))
          .map(k=>request(pending.get(k))));
      });
    }

    async clearPending(pending,prefix){
      const keys=await request(pending.getAllKeys());
      for(const key of keys){
        if(prefix?key.startsWith(prefix):!key.startsWith("grid:")&&!key.startsWith("navigation:")&&key!=="retry")pending.delete(key);
      }
    }

    checkpoint(state,entry,prefix=""){
      return this.transaction(["pending"],"readwrite",async({pending})=>{
        if(!state)return this.clearPending(pending,prefix);
        if(entry)await request(pending.put({...entry,key:prefix+entry.key}));
        await request(pending.put({...state,key:prefix+"state"}));
      });
    }

    list(){
      return this.transaction(["packages","reservations"],"readonly",async({packages,reservations})=>{
        const [manifests,locks]=await Promise.all([request(packages.getAll()),request(reservations.getAll())]);
        const reserved=new Set(locks.flatMap(lock=>lock.packages));
        return manifests.map(pkg=>({...pkg,reserved:reserved.has(pkg.id)}));
      });
    }

    payload(hash){
      return this.transaction(["blobs"],"readonly",async({blobs})=>{
        const row=await request(blobs.get(hash));
        return row?.data?new Blob([row.data]):null;
      });
    }

    async verify(manifest){
      for(const [hash,bytes] of root.Pin2MapOfflineMapPackage.validate(manifest).lengths){
        const body=await this.payload(hash);
        if(body?.size!==bytes||await digest(body)!==hash)
          throw new Error("Kartenpaket ist unvollständig oder beschädigt");
      }
    }

    lockName(id){return this.database.name+":package:"+id;}

    async hold(id){
      const locks=root.navigator?.locks;
      if(!locks)throw new Error("Offline-Kartensperren werden von diesem Browser nicht unterstützt");
      return new Promise((resolve,reject)=>{
        // Resolving the callback only requests release. Wait for the outer
        // Web Locks promise before attempting an exclusive update or delete.
        const done=locks.request(this.lockName(id),{mode:"shared"},()=>new Promise(release=>{
          resolve(()=>{release();return done;});
        }));
        done.catch(reject);
      });
    }

    async whileUnused(ids,operation){
      const locks=root.navigator?.locks;
      if(!locks)return operation();
      const names=[...new Set(ids)].sort().map(id=>this.lockName(id));
      const acquire=index=>index===names.length?operation():locks.request(names[index],{ifAvailable:true},lock=>{
        if(!lock)throw new Error("Ein ausgewähltes Kartenpaket wird gerade angezeigt");
        return acquire(index+1);
      });
      return acquire(0);
    }

    async install(manifest,payloads,options){
      return (await this.installBatch([manifest],payloads,options))[0];
    }

    async installBatch(manifests,payloads,{replace=false,finish=false,expected,prefix=""}={}){
      const schema=root.Pin2MapOfflineMapPackage;
      if(!Array.isArray(manifests)||!manifests.length)throw new TypeError("Keine Kartenpakete");
      const ids=new Set(),lengths=new Map();
      for(const manifest of manifests){
        if(ids.has(manifest.id))throw new Error("Doppelte Kartenpaket-ID");
        ids.add(manifest.id);
        for(const [hash,bytes] of schema.validate(manifest).lengths){
          if(lengths.has(hash)&&lengths.get(hash)!==bytes)throw new Error("Inkonsistente Kartenressource");
          lengths.set(hash,bytes);
        }
      }
      const checked=new Map();
      const estimate=await root.navigator?.storage?.estimate?.().catch(()=>null);
      const known=new Set((await this.list()).flatMap(pkg=>pkg.resources.map(row=>row.hash)));
      let required=0;
      for(const [hash,size] of lengths)if(!known.has(hash))required+=size;
      if(estimate&&estimate.quota-estimate.usage<required)throw new Error("Zu wenig Speicher für die Offline-Karten");
      for(const [hash,bytes] of lengths){
        const body=payloads.get(hash);
        if(!body)continue;
        if(body.size!==bytes||await digest(body)!==hash)
          throw new Error("Prüfsumme der Kartenressource stimmt nicht");
        checked.set(hash,await body.arrayBuffer());
      }
      const publish=()=>this.transaction(["packages","blobs","reservations","pending"],"readwrite",async({packages,blobs,reservations,pending})=>{
        const oldHashes=new Set();
        const locks=replace?await request(reservations.getAll()):[];
        for(const manifest of manifests){
          const existing=await request(packages.get(manifest.id));
          if(expected&&(!existing||existing.date!==expected.date||existing.name!==expected.name))
            throw new Error("Paket wurde zwischenzeitlich geändert");
          if(existing&&!replace&&JSON.stringify(existing)!==JSON.stringify(manifest))
            throw new Error("Kartenpaket-ID bereits vergeben");
          if(locks.some(lock=>lock.packages.includes(manifest.id)))throw new Error("Kartenpaket ist reserviert");
          for(const row of existing?.resources||[])oldHashes.add(row.hash);
        }
        for(const [hash,bytes] of lengths){
          const stored=await request(blobs.get(hash));
          const data=checked.get(hash);
          if(stored?.data?.byteLength===bytes&&!data)continue;
          // Reinstalling verified content also repairs a missing or damaged shared blob.
          if(!data)throw new Error("Kartenressource fehlt");
          await request(blobs.put({hash,data}));
        }
        for(const manifest of manifests)await request(packages.put(manifest));
        if(oldHashes.size)await this.collect(packages,blobs,oldHashes);
        if(finish)await this.clearPending(pending,prefix);
        return manifests;
      });
      return replace?this.whileUnused(ids,publish):publish();
    }

    async collect(packages,blobs,candidates){
      const referenced=new Set((await request(packages.getAll())).flatMap(pkg=>pkg.resources.map(row=>row.hash)));
      for(const hash of candidates)if(!referenced.has(hash))await request(blobs.delete(hash));
    }

    delete(ids,expectedFreeable){
      const selected=new Set(ids);
      return this.whileUnused(ids,()=>this.transaction(["packages","blobs","reservations"],"readwrite",async({packages,blobs,reservations})=>{
        if((await request(reservations.getAll())).some(lock=>lock.packages.some(id=>selected.has(id))))
          throw new Error("Ein ausgewähltes Kartenpaket ist reserviert");
        if(expectedFreeable!==undefined){
          const current=await request(packages.getAll());
          if(root.Pin2MapOfflineMapInventory.inventory(current,ids).freeable!==expectedFreeable)
            throw new Error("Belegung geändert. Bitte Auswahl erneut prüfen.");
        }
        const removed=new Set();
        for(const id of selected){
          const pkg=await request(packages.get(id));
          if(!pkg)continue;
          for(const row of pkg.resources)removed.add(row.hash);
          await request(packages.delete(id));
        }
        await this.collect(packages,blobs,removed);
      }));
    }

    rename(id,name){
      name=String(name).trim();
      if(!name||name.length>200)throw new TypeError("Ungültiger Kartenname");
      return this.transaction(["packages"],"readwrite",async({packages})=>{
        const pkg=await request(packages.get(id));
        if(!pkg)throw new Error("Kartenpaket fehlt");
        pkg.name=name;
        await request(packages.put(pkg));
      });
    }

    reserve(session,packageIds){
      const nav=typeof session==="object"&&session?.navigation;
      const id=nav?session.id:session;
      const unique=[...new Set(packageIds)];
      if(!id||(!nav&&!unique.length))throw new TypeError("Ungültige Kartenreservierung");
      return this.transaction(["packages","reservations","pending"],"readwrite",async({packages,reservations,pending})=>{
        if(nav){
          const current=await request(pending.get("navigation:plan"));
          if(session.signal){
            const tx=pending.transaction;
            session.signal.throwIfAborted();
            session.signal.addEventListener("abort",()=>{try{tx.abort();}catch{/* Already committed. */}},{once:true});
          }
          if(session.valid&&!session.valid())throw Error("Standort nicht mehr aktuell.");
          if(session.expectedRevision!=null&&(current?.revision??0)!==session.expectedRevision)
            throw Error("Andere Navigationsrevision aktiv.");
          if(current?.id!==session.expectedId||!id.startsWith("nav:")||session.expectedId&&session.expectedId!==id)
            throw Error("Andere Navigation vorhanden.");
          await request(pending.put({key:"navigation:plan",...nav,id,packages:unique}));
          await request(pending.put({key:"navigation:progress",id,revision:nav.revision,packages:unique,progress:session.progress}));
        }
        for(const key of unique)if(!await request(packages.getKey(key)))throw new Error("Kartenpaket fehlt");
        // A navigation can be durable without owning any map packages.
        if(unique.length)await request(reservations.put({id,packages:unique}));
        else await request(reservations.delete(id));
        if(nav&&session.valid&&!session.valid())throw Error("Standort nicht mehr aktuell.");
      });
    }

    navigation(){
      return this.transaction(["pending","reservations"],"readonly",async({pending,reservations})=>{
        const plan=await request(pending.get("navigation:plan"));
        if(!plan)return null;
        const checkpoint=await request(pending.get("navigation:progress"));
        const lock=await request(reservations.get(plan.id));
        if(checkpoint?.id!==plan.id)throw Error("Sitzungsstand fehlt.");
        return {...plan,progress:checkpoint.progress,
          reserved:plan.packages.length>0&&plan.packages.every(key=>lock?.packages.includes(key))};
      });
    }

    navigationCheckpoint(id,progress,revision){
      return this.transaction(["pending","reservations","packages"],"readwrite",async({pending,reservations,packages})=>{
        const current=await request(pending.get("navigation:progress"));
        if(revision!=null&&current?.revision!==revision)return;
        if(current?.id!==id)throw Error("Navigation nicht mehr aktiv.");
        const lock=await request(reservations.get(id));
        for(const key of current.packages){
          if(!lock?.packages.includes(key))throw Error("Kartenreservierung verloren.");
          if(!await request(packages.getKey(key)))throw Error("Kartenpaket fehlt.");
        }
        await request(pending.put({...current,progress}));
      });
    }

    release(id){
      return this.transaction(["reservations","pending"],"readwrite",async({reservations,pending})=>{
        if(id.startsWith("nav:")&&(await request(pending.get("navigation:plan")))?.id===id){
          await request(pending.delete("navigation:plan"));
          await request(pending.delete("navigation:progress"));
        }
        await request(reservations.delete(id));
      });
    }

    close(){this.database.close();}
  }

  OfflineMapLibrary.digest=digest;
  root.Pin2MapOfflineMapLibrary=OfflineMapLibrary;
  if(typeof module!=="undefined"&&module.exports)module.exports=OfflineMapLibrary;
})(typeof window!=="undefined"?window:globalThis);
