"use strict";

(function(root){
  const media={
    style:"application/json",source:"application/json",tile:"application/vnd.mapbox-vector-tile",
    glyph:"application/x-protobuf",sprite:"image/png","sprite-index":"application/json",license:"text/plain"
  };
  const idPattern=/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
  const hashPattern=/^[a-f0-9]{64}$/;
  const keyPattern=/^[a-zA-Z0-9_@.-]+(?:\/[a-zA-Z0-9_@., -]+)*$/;
  function resourceKey(key){
    return typeof key==="string"&&key.length<=300&&keyPattern.test(key)&&
      !key.split("/").some(part=>part==="."||part==="..");
  }
  function validate(manifest){
    if(manifest?.version!==1||typeof manifest.id!=="string"||!idPattern.test(manifest.id)||typeof manifest.name!=="string"||
      !manifest.name.trim()||manifest.name.length>200||!["liberty","bright","positron"].includes(manifest.style)||
      !Number.isFinite(Date.parse(manifest.date))||typeof manifest.revision!=="string"||!manifest.revision||
      !["licensed-fixture","openfreemap-public"].includes(manifest.origin)||
      !Array.isArray(manifest.resources)||!manifest.resources.length)
      throw new TypeError("Ungültiges Kartenpaket");
    const keys=new Map();
    const lengths=new Map();
    for(const entry of manifest.resources){
      if(!resourceKey(entry.key)||keys.has(entry.key)||!hashPattern.test(entry.hash)||
        !Number.isSafeInteger(entry.bytes)||entry.bytes<1||!Object.hasOwn(media,entry.kind)||
        (lengths.has(entry.hash)&&lengths.get(entry.hash)!==entry.bytes))
        throw new TypeError("Ungültige Kartenressource");
      if(entry.kind==="tile"){
        if(!/^tile\/(0|[1-9]\d*)\/(0|[1-9]\d*)\/(0|[1-9]\d*)$/.test(entry.key))
          throw new TypeError("Ungültiger Kachelindex");
        const [,z,x,y]=entry.key.split("/").map(Number);
        if(z>24||x>=2**z||y>=2**z)throw new TypeError("Ungültiger Kachelindex");
      }
      keys.set(entry.key,entry);
      lengths.set(entry.hash,entry.bytes);
    }
    if(keys.get("style")?.kind!=="style"||!manifest.resources.some(row=>row.kind==="license")||
      !manifest.resources.some(row=>row.kind==="tile"))
      throw new TypeError("Kartenpaket ist unvollständig");
    return {keys,lengths};
  }

  function offlineStyle(value,packageId,resources){
    if(!value||value.version!==8||!Array.isArray(value.layers)||!value.sources||
      typeof value.sources!=="object"||Array.isArray(value.sources)||value.imports||value.models||
      Object.values(value.sources).length!==1||typeof packageId!=="string"||!idPattern.test(packageId))
      throw new TypeError("Nicht unterstützter Offline-Kartenstil");
    const prefix="p2mofm://"+packageId+"/";
    const style=structuredClone(value);
    const [source]=Object.values(style.sources);
    if(source.type!=="vector"||source.url||source.data||source.tiles?.length!==1||
      source.tiles[0]!=="tile/{z}/{x}/{y}"||!Array.isArray(source.bounds)||source.bounds.length!==4||
      !source.bounds.every(Number.isFinite)||!Number.isInteger(source.minzoom)||!Number.isInteger(source.maxzoom)||
      source.minzoom<0||source.maxzoom<source.minzoom||source.maxzoom>24)
      throw new TypeError("Nicht unterstützte Offline-Kartenquelle");
    if(style.glyphs!==undefined){
      if(style.glyphs!=="glyph/{fontstack}/{range}"||![...resources.values()].some(entry=>entry.kind==="glyph"))
        throw new TypeError("Lokale Schriftdateien fehlen");
      style.glyphs=prefix+style.glyphs;
    }
    if(style.sprite!==undefined){
      if(style.sprite!=="sprite"||["","@2x"].some(scale=>
        resources.get("sprite"+scale+".png")?.kind!=="sprite"||
        resources.get("sprite"+scale+".json")?.kind!=="sprite-index"))
        throw new TypeError("Lokale Symboldateien fehlen");
      style.sprite=prefix+"sprite";
    }
    for(const layer of style.layers){
      if(!["background","fill","line","symbol","circle","fill-extrusion","heatmap","hillshade"].includes(layer.type)||
        (layer.source!==undefined&&!Object.hasOwn(style.sources,layer.source)))
        throw new TypeError("Unzulässige Kartenebene");
    }
    source.tiles=[prefix+source.tiles[0]];
    return style;
  }

  const api=Object.freeze({validate,offlineStyle,resourceKey,media:Object.freeze(media)});
  root.Pin2MapOfflineMapPackage=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
