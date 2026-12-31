"use strict";
/* The file replica shares record identities and comparison with the project journal. */
(function(root){
  const journal=root.Pin2MapProjectChangeJournal||
    (typeof require==="function"?require("./project-change-journal.js"):null);
  const model=root.Pin2MapProjectModel||
    (typeof require==="function"?require("./project-model.js"):null);
  const images=root.Pin2MapNoteImageSlots||
    (typeof require==="function"?require("./note-image-slots.js"):null);
  const imageRecord=(entry,value)=>value?.noteImages&&["pins","areas","rivers"].includes(JSON.parse(entry)[0]);
  const lastChange=(entry,value,at)=>imageRecord(entry,value)
    ?images.slots(value).reduce((max,row)=>row?.at>max?row.at:max,at):at;
  const collections=[...journal.collections,"routeGuides"];
  const objects=["pins","areas","rivers","routingSets"];
  const singletons=["projectName","activeRouting","routeGuideOptions","layerOrder","favoriteOrder"];
  const epoch="1970-01-01T00:00:00.000Z";
  const key=(collection,id)=>JSON.stringify([collection,id]);
  const top=collection=>key(collection,"project");
  const order=(a,b)=>a<b?-1:a>b?1:0;
  const validId=value=>typeof value==="string"&&value.trim()===value&&value.length>0&&value.length<=512;
  const time=value=>typeof value==="string"&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
  const timestamp=(value,previous)=>new Date(Math.max(Date.parse(value),previous?Date.parse(previous)+1:0)).toISOString();
  const normalizedName=name=>name.normalize("NFKC").trim().toLocaleLowerCase("de");
  const canonical=value=>JSON.stringify(value,(_key,entry)=>entry&&typeof entry==="object"&&!Array.isArray(entry)
    ?Object.fromEntries(Object.keys(entry).sort().map(k=>[k,entry[k]])):entry);
  const clone=value=>structuredClone(value);

  function values(project){
    const map=new Map();
    for(const collection of collections){
      for(const value of project[collection]||[]){
        const entryKey=key(collection,value.id);
        if(!validId(value.id)||map.has(entryKey))throw Error("Ungültige Synchronisations-ID.");
        map.set(entryKey,value);
      }
    }
    const items={
      projectName:project.projectName||"",
      activeRouting:project.activeRouting??null,
      routeGuideOptions:project.routeGuideOptions||{},
      layerOrder:project.layers.map(layer=>layer.id),
      favoriteOrder:(project.favorites||[]).map(item=>item.id)
    };
    for(const [collection,value] of Object.entries(items))map.set(top(collection),value);
    return map;
  }

  function repairLegacyIdentities(project,projectId){
    const normalized={...project};
    const globalUsed=new Map();
    const reserved=new Set(collections.flatMap(collection=>(project[collection]||[]).map(record=>record.id)));
    for(const collection of collections){
      if(!project[collection])continue;
      const used=objects.includes(collection)?globalUsed:new Map();
      normalized[collection]=project[collection].flatMap((record,index)=>{
        const previous=used.get(record.id);
        if(previous?.collection===collection&&journal.equal(previous.record,record))return [];
        if(validId(record.id)&&!previous){
          used.set(record.id,{collection,record});
          return [record];
        }
        let identity=projectId+":"+collection+":"+index;
        while(reserved.has(identity))identity+="-";
        reserved.add(identity);
        const repaired={...record,id:identity};
        used.set(identity,{collection,record:repaired});
        return [repaired];
      });
    }
    return normalized;
  }

  function seed(project,createId,{legacy=true,projectId=project.fileSync?.projectId??createId()}={}){
    let sequence=0;
    const existing=new Set((project.favorites||[]).map(record=>record.id));
    const legacyFavoriteId=()=>{
      let id;
      do{id=projectId+":favorite:"+(++sequence);}while(existing.has(id));
      return id;
    };
    const identities=journal.migrateFavoriteIds(project,legacyFavoriteId);
    if(project.fileSync)return identities;
    const prepared=repairLegacyIdentities(identities,projectId);
    const versions=Object.fromEntries([...values(prepared)].map(([entry,value])=>[
      entry,[value?.updatedAt,value?.createdAt,value?.savedAt].find(time)||epoch
    ]));
    return {...prepared,fileSync:{projectId,legacy,versions,tombstones:{},authored:{}}};
  }

  function entries(project){
    const meta=project.fileSync;
    const result=new Map();
    for(const [entry,value] of values(project)){
      const stamp=meta.versions[entry];
      if(stamp)result.set(entry,{at:stamp,value:meta.authored[entry]??value});
    }
    for(const [entry,value] of Object.entries(meta.authored)){
      if(!result.has(entry))result.set(entry,{at:meta.versions[entry],value});
    }
    for(const [entry,record] of Object.entries(meta.tombstones))result.set(entry,record);
    return result;
  }

  function track(before,project,createId,now,mergeTargets=new Map()){
    const normalized=journal.migrateFavoriteIds(project,createId);
    if(!before?.fileSync||normalized.fileSync?.projectId!==before.fileSync.projectId)
      return seed(normalized,createId);
    const previous=values(before),next=values(normalized);
    const meta=before.fileSync;
    const versions={...meta.versions},tombstones={...meta.tombstones},authored={...meta.authored};
    for(const [entry,value] of next){
      if(journal.equal(value,previous.get(entry)))continue;
      // Image-only edits do not advance the clock that arbitrates note text.
      const onlyImages=imageRecord(entry,value)&&previous.has(entry)&&
        journal.equal(images.withoutImages(value),images.withoutImages(previous.get(entry)));
      if(!onlyImages)versions[entry]=timestamp(now,versions[entry]??tombstones[entry]?.at);
      delete tombstones[entry];
      // Retain a repaired reference when an unrelated field is edited.
      if(authored[entry]&&previous.has(entry)&&value&&typeof value==="object"&&!Array.isArray(value)){
        const original={...value},old=previous.get(entry);
        for(const field of ["layerId","tagIds","name","layers","visibleLayerIds","layerIds"]){
          if(!journal.equal(value[field],old[field]))continue;
          if(Object.hasOwn(authored[entry],field))original[field]=authored[entry][field];
          else delete original[field];
        }
        if(!journal.equal(original,value)){authored[entry]=original;continue;}
      }
      delete authored[entry];
    }
    for(const entry of previous.keys()){
      if(next.has(entry))continue;
      const [collection,id]=JSON.parse(entry);
      if(collection==="layers"&&id==="private")throw Error("Privat kann nicht gelöscht werden.");
      const to=collection==="layers"?mergeTargets.get(id):undefined;
      const layerId=objects.includes(collection)?previous.get(entry)?.layerId:undefined;
      const layerIds=collection==="tags"?[...new Set(objects.flatMap(kind=>
        (before[kind]||[]).filter(item=>item.tagIds?.includes(id)).map(item=>item.layerId)))]:[];
      tombstones[entry]={at:timestamp(now,lastChange(entry,previous.get(entry),versions[entry])),deleted:true,...(to?{to}:{}),
        ...(layerId?{layerId}:{}),...(layerIds.length?{layerIds}:{})};
      delete versions[entry];
      delete authored[entry];
    }
    return {...normalized,fileSync:{...meta,versions,tombstones,authored}};
  }

  function winner(a,b){
    if(!a)return b;
    if(!b)return a;
    if(a.at!==b.at)return order(a.at,b.at)>0?a:b;
    if(Boolean(a.deleted)!==Boolean(b.deleted))return a.deleted?a:b;
    return order(canonical(a),canonical(b))>=0?a:b;
  }

  function chooseRecord(entry,a,b){
    if(!a||!b||(!imageRecord(entry,a.value)&&!imageRecord(entry,b.value)))return winner(a,b);
    if(a.deleted||b.deleted){
      const live=a.deleted?b:a,deletion=a.deleted?a:b;
      return deletion.at>=lastChange(entry,live.value,live.at)?deletion:live;
    }
    const plain=record=>({at:record.at,value:images.withoutImages(record.value)});
    const selected=winner(plain(a),plain(b));
    return {at:selected.at,value:{...selected.value,noteImages:images.merge(a.value,b.value)}};
  }

  function distinctNames(records,maxLength){
    const names=new Set();
    for(const value of records){
      const base=value.name;
      let name=base,index=2;
      while(names.has(normalizedName(name))){
        const suffix=" ("+index++ +")";
        name=base.slice(0,maxLength-suffix.length)+suffix;
      }
      names.add(normalizedName(name));
      if(name!==base)value.name=name;
    }
  }

  function materialize(base,records,{legacy=base.fileSync.legacy}={}){
    const project={...base};
    const meta={...base.fileSync,legacy,versions:{},tombstones:{},authored:{}};
    const groups=new Map(collections.map(collection=>[collection,new Map()]));
    for(const [entry,record] of [...records].sort(([a],[b])=>order(a,b))){
      const [collection,id]=JSON.parse(entry);
      if(record.deleted){meta.tombstones[entry]=record;continue;}
      meta.versions[entry]=record.at;
      if(groups.has(collection))groups.get(collection).set(id,record.value);
    }
    const layers=groups.get("layers");
    const privateLayer={...(layers.get("private")||model.defaultProject().layers[0]),id:"private",name:"Privat"};
    layers.set("private",privateLayer);
    const recoveryId="recovery:"+meta.projectId;
    function destination(id,at){
      const seen=new Set();
      while(!layers.has(id)&&!seen.has(id)){
        seen.add(id);
        const deletion=meta.tombstones[key("layers",id)];
        if(deletion&&!deletion.to&&deletion.at>=at)return null;
        if(!deletion?.to)break;
        id=deletion.to;
      }
      if(layers.has(id))return id;
      if(!layers.has(recoveryId))layers.set(recoveryId,{
        id:recoveryId,name:"Wiederhergestellte Objekte",color:"#326cc2",visible:true
      });
      return recoveryId;
    }
    for(const collection of objects){
      const group=groups.get(collection);
      for(const [id,value] of group){
        const entry=key(collection,id);
        const target=destination(value.layerId,lastChange(entry,value,meta.versions[entry]));
        if(!target){group.delete(id);continue;}
        const item={...value,layerId:target};
        if(Array.isArray(value.tagIds)){
          const tags=value.tagIds.filter(tagId=>groups.get("tags").has(tagId));
          if(tags.length)item.tagIds=tags;
          else delete item.tagIds;
        }
        group.set(id,item);
      }
    }
    const knownLayers=new Set(layers.keys());
    for(const [id,entry] of groups.get("favorites")){
      const favorite={...entry};
      if(Array.isArray(entry.layers))favorite.layers=entry.layers.filter(layer=>knownLayers.has(layer.id));
      for(const field of ["layerIds","visibleLayerIds"]){
        if(Array.isArray(entry[field]))favorite[field]=entry[field].filter(layerId=>knownLayers.has(layerId));
      }
      groups.get("favorites").set(id,favorite);
    }
    distinctNames([privateLayer,...[...layers.values()].filter(item=>item.id!=="private").map(layer=>{
      const copy={...layer};layers.set(copy.id,copy);return copy;
    })],120);
    const tags=groups.get("tags");
    for(const [id,tag] of tags)tags.set(id,{...tag});
    distinctNames([...tags.values()],120);
    function ordered(group,ids){
      const rank=new Map((ids||[]).map((id,index)=>[id,index]));
      return [...group.values()].sort((a,b)=>(rank.get(a.id)??Infinity)-(rank.get(b.id)??Infinity)||order(a.id,b.id));
    }
    for(const [collection,group] of groups){
      const orderName={layers:"layerOrder",favorites:"favoriteOrder"}[collection];
      project[collection]=ordered(group,records.get(top(orderName))?.value);
    }
    project.layers=[privateLayer,...project.layers.filter(layer=>layer.id!=="private")];
    project.projectName=records.get(top("projectName"))?.value??"";
    project.activeRouting=records.get(top("activeRouting"))?.value??null;
    project.routeGuideOptions=records.get(top("routeGuideOptions"))?.value??{};
    if(!meta.versions[key("layers","private")])meta.versions[key("layers","private")]=epoch;
    if(layers.has(recoveryId)&&!meta.versions[key("layers",recoveryId)]){
      const entry=key("layers",recoveryId);
      meta.versions[entry]=meta.tombstones[entry]?.at??epoch;
      delete meta.tombstones[entry];
    }
    for(const [entry,record] of records){
      if(record.deleted)continue;
      const [collection,id]=JSON.parse(entry);
      if(groups.has(collection)&&!journal.equal(record.value,groups.get(collection).get(id)))
        meta.authored[entry]=record.value;
    }
    project.fileSync=meta;
    return project;
  }

  function combinedLinks(left,right){
    const table={...left};
    for(const [entry,value] of Object.entries(right||{})){
      if(!Object.hasOwn(table,entry)||order(canonical(table[entry]),canonical(value))<0)table[entry]=value;
    }
    return Object.keys(table).length?table:undefined;
  }

  function combine(base,incoming){
    const left=entries(base),right=entries(incoming),records=new Map(left);
    const counts={added:0,updated:0,deleted:0};
    for(const [entry,record] of right){
      const before=left.get(entry);
      const chosen=chooseRecord(entry,before,record);
      if(journal.equal(before,chosen))continue;
      records.set(entry,chosen);
      if(entry===top("layerOrder")||entry===top("favoriteOrder"))continue;
      if(chosen.deleted){if(before&&!before.deleted)counts.deleted++;}
      else if(!before||before.deleted)counts.added++;
      else counts.updated++;
    }
    const meta={...base.fileSync};
    if(base.fileSync.projectId===incoming.fileSync.projectId){
      const imports=[...new Set([...(meta.imports||[]),...(incoming.fileSync.imports||[])])].sort(order);
      if(imports.length)meta.imports=imports;
      for(const field of ["layerLinks","recordLinks"]){
        const links=combinedLinks(meta[field],incoming.fileSync[field]);
        if(links)meta[field]=links;
      }
    }
    if(!journal.equal([...left],[...records])||!journal.equal(meta,base.fileSync)){
      const project=materialize({...base,fileSync:meta},records,{legacy:false});
      return {project,counts,changed:true};
    }
    return {project:base,counts,changed:false};
  }

  const api=Object.freeze({collections,objects,singletons,epoch,key,top,validId,time,seed,entries,track,combine,materialize,canonical});
  root.Pin2MapProjectFileSync=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
