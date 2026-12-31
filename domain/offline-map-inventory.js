"use strict";

(function(root){
  function inventory(manifests,selection=[]){
    const selected=new Set(selection);
    const all=new Map();
    const retained=new Map();
    let logical=0;
    for(const pkg of manifests){
      for(const row of pkg.resources){
        all.set(row.hash,row.bytes);
        logical+=row.bytes;
        if(!selected.has(pkg.id))retained.set(row.hash,row.bytes);
      }
    }
    const sum=map=>[...map.values()].reduce((total,bytes)=>total+bytes,0);
    const unique=sum(all);
    const blocked=manifests.filter(pkg=>pkg.reserved&&selected.has(pkg.id)).map(pkg=>pkg.id);
    return {packages:manifests.length,unique,logical,saved:logical-unique,
      freeable:blocked.length?0:unique-sum(retained),blocked};
  }

  function list(manifests,query="",sortBy="recent",locale="de"){
    const lower=value=>value.toLocaleLowerCase(locale);
    const match=lower(String(query).trim());
    const collator=new Intl.Collator(locale,{numeric:true,sensitivity:"base"});
    const countBytes=pkg=>pkg.resources.reduce((bytes,row)=>bytes+row.bytes,0);
    const result=manifests.filter(pkg=>lower(pkg.name+" "+(pkg.region||"")).includes(match));
    return result.sort((a,b)=>{
      if(sortBy==="name")return collator.compare(a.name,b.name)||a.id.localeCompare(b.id);
      if(sortBy==="size")return countBytes(b)-countBytes(a)||collator.compare(a.name,b.name);
      return Date.parse(b.date)-Date.parse(a.date)||collator.compare(a.name,b.name);
    });
  }

  function coverTileKeys(manifests,requiredKeys,style){
    const need=new Set(requiredKeys);
    const versions=new Map();
    const groups=root.Pin2MapOfflineMapGrid?.index(manifests)||[];
    for(const pkg of manifests){
      if(pkg.style!==style||pkg.available!==true)continue;
      const groupKey=groups.find(g=>g.packages.includes(pkg))||pkg.origin+" "+pkg.revision;
      if(!versions.has(groupKey))versions.set(groupKey,{revision:pkg.revision,found:new Set(),packages:[]});
      const group=versions.get(groupKey);
      let relevant=false;
      for(const row of pkg.resources){
        if(row.kind!=="tile"||!need.has(row.key))continue;
        relevant=true;
        group.found.add(row.key);
      }
      if(relevant)group.packages.push(pkg.id);
    }
    const variants=[...versions.values()].sort((a,b)=>b.found.size-a.found.size||
      b.revision.localeCompare(a.revision));
    const best=variants[0];
    const missing=[...need].filter(key=>!best?.found.has(key));
    return {state:!need.size||!missing.length?"complete":missing.length===need.size?"absent":"partial",
      missing,revision:best?.revision??null,packages:best?.packages??[]};
  }

  const api=Object.freeze({inventory,list,coverTileKeys});
  root.Pin2MapOfflineMapInventory=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
