"use strict";

(function(root){
  const schema=root.Pin2MapOfflineMapPackage||
    (typeof require==="function"?require("../domain/offline-map-package.js"):null);
  const marker="P2MMAP1\n";
  const maxHeaderBytes=16*1024*1024;

  function checkFields(manifest){
    // No project data, reservations, automatic switching, markup or network
    // endpoints from an archive may become application state.
    const fields=["version","id","name","region","date","style","revision","origin","resources"];
    if(Object.keys(manifest).some(key=>!fields.includes(key))||
      manifest.region!==undefined&&(typeof manifest.region!=="string"||manifest.region.length>300)||
      typeof manifest.date!=="string"||manifest.revision?.length>120||
      manifest.resources?.some(row=>Object.keys(row).some(k=>!["key","hash","bytes","kind"].includes(k))||
        row.bytes>16000000))throw new Error("Unzulässige Paketmetadaten oder Ressourcengröße");
  }
  async function write(manifests,readBlob){
    if(!Array.isArray(manifests)||!manifests.length)throw new TypeError("Keine Kartenpakete ausgewählt");
    const seen=new Set(),lengths=new Map();
    for(const manifest of manifests){
      if(seen.has(manifest.id))throw new Error("Doppelte Kartenpaket-ID");
      seen.add(manifest.id);
      if(manifest.origin!=="licensed-fixture")throw new Error("Exportfreigabe für diese Kartenquelle fehlt");
      checkFields(manifest);
      for(const [hash,bytes] of schema.validate(manifest).lengths){
        if(lengths.has(hash)&&lengths.get(hash)!==bytes)throw new Error("Inkonsistente Kartenressource");
        lengths.set(hash,bytes);
      }
    }
    const header=new TextEncoder().encode(JSON.stringify({version:1,manifests}));
    if(header.length>maxHeaderBytes)throw new RangeError("Kartenmanifest ist zu groß");
    const size=new Uint8Array(4);
    new DataView(size.buffer).setUint32(0,header.length);
    if([...lengths.values()].reduce((sum,length)=>sum+length,12+header.length)>256*1024*1024)
      throw new Error("Archiv über 256 MiB. Bitte kleinere Paketgruppen auswählen.");
    const parts=[marker,size,header];
    for(const [hash,bytes] of lengths){
      const blob=await readBlob(hash);
      if(!blob||blob.size!==bytes)throw new Error("Kartenressource fehlt");
      parts.push(blob);
    }
    return new Blob(parts,{type:"application/octet-stream"});
  }

  async function read(file,digest){
    // Bound the validated ArrayBuffers held for one atomic IndexedDB commit.
    if(file.size>256*1024*1024)throw new Error("Archiv über 256 MiB. Bitte in kleineren Sicherungen importieren.");
    const reader=new TextDecoder("utf-8",{fatal:true});
    const prefixLength=marker.length+4;
    const prefix=await file.slice(0,prefixLength).arrayBuffer();
    if(prefix.byteLength!==prefixLength||reader.decode(prefix.slice(0,marker.length))!==marker)
      throw new Error("Datei ist kein .p2mmap-Kartenarchiv");
    const length=new DataView(prefix).getUint32(marker.length);
    if(!length||length>maxHeaderBytes||prefixLength+length>file.size)
      throw new Error("Ungültige Größe des Kartenmanifests");
    const header=JSON.parse(reader.decode(await file.slice(prefixLength,prefixLength+length).arrayBuffer()));
    if(header.version!==1||!Array.isArray(header.manifests)||!header.manifests.length)
      throw new Error("Unbekannte Kartenarchiv-Version");
    const lengths=new Map(),ids=new Set();
    for(const manifest of header.manifests){
      if(manifest.origin!=="licensed-fixture")throw new Error("Bezugsweg des Kartenarchivs nicht freigegeben");
      if(ids.has(manifest.id))throw new Error("Doppelte Kartenpaket-ID");
      ids.add(manifest.id);
      checkFields(manifest);
      for(const [hash,bytes] of schema.validate(manifest).lengths){
        if(lengths.has(hash)&&lengths.get(hash)!==bytes)throw new Error("Inkonsistente Kartenressource");
        lengths.set(hash,bytes);
      }
    }
    let position=prefixLength+length;
    const payloads=new Map();
    for(const [hash,bytes] of lengths){
      if(bytes>file.size-position)throw new Error("Kartenarchiv unvollständig");
      const blob=file.slice(position,position+bytes);
      if(await digest(blob)!==hash)throw new Error("Prüfsumme der Kartenressource stimmt nicht");
      payloads.set(hash,blob);
      position+=bytes;
    }
    if(position!==file.size)throw new Error("Unerwartete Daten am Kartenarchiv-Ende");
    for(const manifest of header.manifests){
      const {keys}=schema.validate(manifest);
      const style=JSON.parse(await payloads.get(keys.get("style").hash).text());
      if(Object.keys(style).some(key=>!["version","layers","sources","glyphs","sprite"].includes(key))||
        Object.values(style.sources).some(s=>s.attribution||s.url||s.data)||
        JSON.stringify(style).match(/(?:https?:|javascript:|data:|<script|__proto__)/i))
        throw new Error("Externe oder aktive Stilressource");
      schema.offlineStyle(style,manifest.id,keys);
      const license=manifest.resources.find(row=>row.kind==="license");
      if(!(await payloads.get(license.hash).text()).trim())throw new Error("Lizenz fehlt");
      for(const layer of style.layers){
        if(!layer.layout?.["text-field"])continue;
        const stack=layer.layout["text-font"];
        if(!style.glyphs||!Array.isArray(stack)||!stack.length||!stack.every(f=>typeof f==="string")||
          keys.get("glyph/"+stack.join(",")+"/0-255")?.kind!=="glyph")throw new Error("Schrift fehlt");
      }
    }
    return {manifests:header.manifests,payloads};
  }

  const api=Object.freeze({read,write});
  root.Pin2MapOfflineMapArchive=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
