"use strict";

(function(root){
  const installations=new WeakMap();

  function registryFor(renderer){
    if(installations.has(renderer))return installations.get(renderer);
    const packages=new Map();
    renderer.addProtocol("p2mofm",async ({url},signal)=>{
      signal?.signal?.throwIfAborted();
      const request=new URL(url);
      const active=packages.get(request.hostname);
      if(!active||request.search||request.hash)throw new Error("Offline-Karte ist nicht verfügbar");
      const key=request.pathname.slice(1).split("/").map(decodeURIComponent).join("/");
      if(active.resolve)return active.resolve(key,signal?.signal);
      const entry=active.resources.get(key);
      // MapLibre requests a padded viewport. Missing neighbours outside the
      // validated footprint must stay blank, never fall back to the network.
      if(!entry&&active.bounded&&key.startsWith("tile/"))return {data:new ArrayBuffer(0)};
      if(!entry&&active.bounded&&key.startsWith("earth/"))return {data:transparent()};
      if(!entry)throw new Error("Kartenressource fehlt: "+key);
      const body=await active.readBlob(entry.hash);
      if(body?.size!==entry.bytes)throw new Error("Kartenressource fehlt: "+key);
      const data=entry.kind==="sprite-index"?JSON.parse(await body.text()):await body.arrayBuffer();
      signal?.signal?.throwIfAborted();
      return {data};
    });
    installations.set(renderer,packages);
    return packages;
  }

  async function prepare(renderer,manifest,library){
    const schema=root.Pin2MapOfflineMapPackage;
    const {keys}=schema.validate(manifest);
    const entry=keys.get("style");
    const resource=await library.payload(entry.hash);
    if(resource?.size!==entry.bytes)throw new Error("Offline-Kartenstil fehlt");
    return register(renderer,JSON.parse(await resource.text()),keys,{
      bounded:manifest.origin==="openfreemap-public",readBlob:hash=>library.payload(hash)
    });
  }
  const transparent=()=>Uint8Array.from(
        atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQImWNgAAIAAAUAAWJVMogAAAAASUVORK5CYII="),c=>c.charCodeAt(0)).buffer;
  function register(renderer,original,keys,port){
    const schema=root.Pin2MapOfflineMapPackage;
    const id=root.crypto.randomUUID();
    const style=schema.offlineStyle(original,id,keys);
    const registry=registryFor(renderer);
    registry.set(id,{resources:keys,...port});
    return {style,prefix:"p2mofm://"+id+"/",release:()=>registry.delete(id)};
  }

  root.Pin2MapOfflineMapProtocol=Object.freeze({prepare,register,transparent});
})(typeof window!=="undefined"?window:globalThis);
