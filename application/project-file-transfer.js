"use strict";
/* Versioned offline envelopes and transfer choices. The UI supplies IDs and the clock. */
(function(root){
  const sync=root.Pin2MapProjectFileSync||
    (typeof require==="function"?require("../domain/project-file-sync.js"):null);
  const localCollections=["layers","pins","areas","rivers","favorites","routingSets","tags","routeGuides"];
  const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
  const bad=()=>Error("Ungültige Identität oder Änderungsinformationen in der pin2map-Datei.");
  const privateKey=sync.key("layers","private");
  const timeFields=["projectName","activeRouting","routeGuideOptions","layerOrder","favoriteOrder"];
  const own=(object,key)=>Object.hasOwn(object,key);
  const layerId=(id,origin)=>id==="private"||id==="layer-1"?origin+":"+id:id;
  const linkKey=(origin,id)=>JSON.stringify([origin,id]);
  const lookupLayer=(base,origin,from)=>base.fileSync.layerLinks?.[linkKey(origin,from)]??
    (origin===base.fileSync.projectId?from:layerId(from,origin));
  function link(base,origin,from,to,objects={}){
    const link=linkKey(origin,from);
    const meta=base.fileSync;
    return {...base,fileSync:{...meta,layerLinks:{...meta.layerLinks,[link]:to},
      recordLinks:{...meta.recordLinks,[link]:objects}}};
  }

  function select(project,subset,scope,createId){
    const state=Object.fromEntries(localCollections.map(collection=>[collection,subset[collection]||[]]));
    state.projectName=project.projectName||"";
    state.activeRouting=scope.kind==="full"?project.activeRouting??null:null;
    state.routeGuideOptions=scope.kind==="full"?project.routeGuideOptions||{}:{};
    const meta=project.fileSync;
    if(scope.kind==="full")return {...state,fileSync:meta};

    const included=new Set();
    if(scope.kind==="layer"){
      state.layers=state.layers.filter(layer=>layer.id===scope.layerId||layer.id==="private");
      state.routeGuides=[];
      state.favorites=[];
    }
    const relevant=new Set(sync.objects.flatMap(collection=>state[collection]).flatMap(value=>value.tagIds||[]));
    state.tags=state.tags.filter(tag=>relevant.has(tag.id));
    for(const collection of localCollections)
      for(const entry of state[collection])included.add(sync.key(collection,entry.id));
    const versions={},tombstones={},authored={};
    for(const [entry,record] of sync.entries(project)){
      const [collection,id]=JSON.parse(entry);
      if(record.deleted){
        if(scope.kind==="layer"&&(record.layerId===scope.layerId||record.layerIds?.includes(scope.layerId)||
          collection==="layers"&&record.to&&resolvesTo(meta,id,scope.layerId)))tombstones[entry]=record;
        continue;
      }
      if(!included.has(entry))continue;
      if(entry===privateKey&&(scope.kind==="layer"&&scope.layerId!=="private"||
         scope.kind==="visible"&&!state.layers.find(layer=>layer.id==="private")?.visible))continue;
      versions[entry]=record.at;
      if(own(meta.authored,entry))authored[entry]=meta.authored[entry];
    }
    return {...state,fileSync:{projectId:scope.kind==="layer"?createId():meta.projectId,
      legacy:meta.legacy,versions,tombstones,authored}};
  }

  function resolvesTo(meta,id,target){
    const seen=new Set();
    while(id&&!seen.has(id)){
      if(id===target)return true;
      seen.add(id);
      id=meta.tombstones[sync.key("layers",id)]?.to;
    }
    return false;
  }

  function encode(project,subset,scope,createId){
    const origin=project.fileSync.projectId;
    const exportScope=scope.kind==="layer"?{...scope,origin}:scope;
    return JSON.stringify({format:"pin2map-new",version:2,scope:exportScope,
      project:select(project,subset,scope,createId)});
  }

  function validate(doc,validateProject){
    const {scope,project}=doc;
    const meta=project?.fileSync;
    if(!object(scope)||!["full","visible","layer"].includes(scope.kind)||
       !object(meta)||!sync.validId(meta.projectId)||typeof meta.legacy!=="boolean"||
       !object(meta.versions)||!object(meta.tombstones)||!object(meta.authored))throw bad();
    if(scope.kind==="layer"&&(!sync.validId(scope.layerId)||!sync.validId(scope.origin)||
       scope.origin===meta.projectId||!project.layers?.some(layer=>layer.id===scope.layerId)))throw bad();
    if(scope.kind==="layer"&&project.layers.some(layer=>layer.id!=="private"&&layer.id!==scope.layerId))throw bad();
    if(scope.kind==="visible"&&Object.keys(meta.tombstones).length)throw bad();
    for(const table of [meta.layerLinks,meta.recordLinks]){
      if(table===undefined)continue;
      if(!object(table)||scope.kind!=="full")throw bad();
      for(const entry of Object.keys(table)){
        let refs;
        try{refs=JSON.parse(entry);}catch{throw bad();}
        if(!Array.isArray(refs)||refs.length!==2||refs.some(id=>!sync.validId(id))||linkKey(...refs)!==entry)throw bad();
      }
    }
    if(meta.imports!==undefined&&(scope.kind!=="full"||!Array.isArray(meta.imports)||
       meta.imports.some(id=>typeof id!=="string"||!/^([a-f0-9]{64})$/.test(id))))throw bad();
    for(const id of Object.values(meta.layerLinks||{}))if(!sync.validId(id))throw bad();
    for(const records of Object.values(meta.recordLinks||{}))
      if(!object(records)||Object.entries(records).some(([from,to])=>!sync.validId(from)||!sync.validId(to)))throw bad();
    const allowed=new Set([...localCollections,"projectName","activeRouting","routeGuideOptions","fileSync"]);
    if(Object.keys(project).some(field=>!allowed.has(field)))throw bad();
    if(typeof project.projectName!=="string"||project.projectName.length>96||!object(project.routeGuideOptions))throw bad();
    if(project.activeRouting!==null){
      const route=project.activeRouting,plan=route?.plan;
      if(scope.kind!=="full"||!object(route)||!object(plan)||
         ![plan.startId,plan.targetId].every(id=>id===null||sync.validId(id))||
         !Array.isArray(plan.waypointIds)||!plan.waypointIds.every(sync.validId)||
         !["car","bicycle","pedestrian","transit"].includes(route.mode)||!object(route.activeProfiles)||
         route.views!==undefined&&!Array.isArray(route.views))throw bad();
    }
    const clean=validateProject(project);
    if(clean.layers.find(layer=>layer.id==="private")?.name!=="Privat")throw bad();
    const coordinate=pair=>Array.isArray(pair)&&pair.length>=2&&
      Number.isFinite(pair[0])&&Math.abs(pair[0])<=180&&Number.isFinite(pair[1])&&Math.abs(pair[1])<=90;
    const validPolygon=rings=>Array.isArray(rings)&&rings.length>0&&rings.every(ring=>
      Array.isArray(ring)&&ring.length>=3&&ring.every(coordinate));
    for(const area of clean.areas||[]){
      const geometry=area.geometry;
      if(geometry.type==="Polygon"?!validPolygon(geometry.coordinates):
         !geometry.coordinates.length||!geometry.coordinates.every(validPolygon))
        throw Error("Ungültige Polygonkoordinaten.");
    }
    const live=new Map(localCollections.flatMap(collection=>
      (clean[collection]||[]).map(record=>[sync.key(collection,record.id),record])));
    const singletonKeys=new Set(timeFields.map(sync.top));
    const field=(entry,allowSingleton)=>{
      let parts;
      try{parts=JSON.parse(entry);}catch{throw bad();}
      if(!Array.isArray(parts)||parts.length!==2||sync.key(...parts)!==entry||
         !sync.validId(parts[1])||!localCollections.includes(parts[0])&&!(allowSingleton&&singletonKeys.has(entry)))throw bad();
      return parts;
    };
    for(const [entry,stamp] of Object.entries(meta.versions)){
      field(entry,scope.kind==="full");
      if(!sync.time(stamp)||own(meta.tombstones,entry)||!live.has(entry)&&
         !singletonKeys.has(entry)&&!own(meta.authored,entry))throw bad();
    }
    for(const [entry,record] of Object.entries(meta.tombstones)){
      const [collection,id]=field(entry,false);
      if(!object(record)||record.deleted!==true||!sync.time(record.at)||live.has(entry)||
         entry===privateKey||record.to!==undefined&&(collection!=="layers"||record.to===id||!sync.validId(record.to))||
         record.layerId!==undefined&&!sync.validId(record.layerId)||
         record.layerIds!==undefined&&(!Array.isArray(record.layerIds)||!record.layerIds.every(sync.validId)))throw bad();
    }
    for(const [entry,value] of Object.entries(meta.authored)){
      const [collection,id]=field(entry,false);
      if(!own(meta.versions,entry)||!object(value)||value.id!==id||
         sync.objects.includes(collection)&&!sync.validId(value.layerId))throw bad();
      // Authored records can retain an unresolved foreign reference, never bypass payload validation.
      const display=live.get(entry);
      if(display){
        const permitted=new Set(["layerId","tagIds","name","layers","visibleLayerIds","layerIds"]);
        const strip=value=>Object.fromEntries(Object.entries(value).filter(([field])=>!permitted.has(field)));
        if(sync.canonical(strip(value))!==sync.canonical(strip(display)))throw bad();
      }else if(!sync.objects.includes(collection)||!own(meta.tombstones,sync.key("layers",value.layerId))){
        throw bad();
      }else{
        validateProject({layers:[{id:"private",name:"Privat"}],pins:[],[collection]:[
          {...value,layerId:"private",tagIds:undefined}
        ]});
      }
    }
    for(const entry of live.keys()){
      if(own(meta.versions,entry)||entry===privateKey&&scope.kind!=="full"||
         entry===sync.key("layers","recovery:"+meta.projectId))continue;
      throw bad();
    }
    if(scope.kind==="full"&&[privateKey,...singletonKeys].some(entry=>!own(meta.versions,entry)))throw bad();
    return {project:clean,fileScope:scope,unresolved:0,legacy:false};
  }

  function remapLayer(incoming,from,to){
    if(from===to)return incoming;
    const rename=id=>id===from?to:id;
    const mapped=key=>{
      const [collection,id]=JSON.parse(key);
      return sync.key(collection,collection==="layers"?rename(id):id);
    };
    const prepareValue=value=>({...value,
      ...(value.layerId?{layerId:rename(value.layerId)}:{}),
      ...(value.layers?{layers:value.layers.map(layer=>({...layer,id:rename(layer.id)}))}:{})
    });
    const mapRecord=(entry,value)=>{
      const [collection]=JSON.parse(entry);
      return collection==="layers"?{...value,id:rename(value.id),
        name:value.id==="private"?"Privat (importiert)":value.name}:prepareValue(value);
    };
    const copy={...incoming};
    for(const collection of localCollections){
      copy[collection]=(incoming[collection]||[]).map(value=>mapRecord(sync.key(collection,value.id),value));
    }
    if(!copy.layers.some(layer=>layer.id==="private"))copy.layers.unshift({id:"private",name:"Privat",visible:true});
    const {projectId,legacy,versions,tombstones,authored}=incoming.fileSync;
    copy.fileSync={projectId,legacy,versions:Object.fromEntries(Object.entries(versions).map(([key,at])=>[mapped(key),at])),
      tombstones:Object.fromEntries(Object.entries(tombstones).map(([key,record])=>[mapped(key),{
        ...record,...(record.to?{to:rename(record.to)}:{}),...(record.layerId?{layerId:rename(record.layerId)}:{})
      }])),
      authored:Object.fromEntries(Object.entries(authored).map(([key,value])=>[mapped(key),mapRecord(key,value)]))};
    return copy;
  }

  function remapObjects(incoming,aliases){
    const id=value=>own(aliases,value)?aliases[value]:value;
    const mapped=entry=>{
      const [collection,recordId]=JSON.parse(entry);
      return sync.key(collection,sync.objects.includes(collection)?id(recordId):recordId);
    };
    const prepareValue=(collection,value)=>{
      const copy={...value,id:id(value.id)};
      if(collection==="routingSets"){
        const route=structuredClone(value.routing),plan=route.plan;
        plan.startId=id(plan.startId);plan.targetId=id(plan.targetId);
        plan.waypointIds=plan.waypointIds.map(id);
        try{
          const signature=JSON.parse(route.signature);
          signature[0]=id(signature[0]);signature[1]=id(signature[1]);signature[2]=signature[2].map(id);
          route.signature=JSON.stringify(signature);
        }catch{route.signature=null;}
        for(const [,view] of route.views)
          for(const variant of view.variants)
            for(const leg of variant.legs||[]){
              leg.fromId=id(leg.fromId);leg.toId=id(leg.toId);
            }
        copy.routing=route;
      }
      return copy;
    };
    const result={...incoming};
    for(const collection of sync.objects)result[collection]=(incoming[collection]||[]).map(record=>prepareValue(collection,record));
    const {versions,tombstones,authored}=incoming.fileSync;
    result.fileSync={...incoming.fileSync,
      versions:Object.fromEntries(Object.entries(versions).map(([entry,value])=>[mapped(entry),value])),
      tombstones:Object.fromEntries(Object.entries(tombstones).map(([entry,value])=>[mapped(entry),value])),
      authored:Object.fromEntries(Object.entries(authored).map(([entry,value])=>[
        mapped(entry),sync.objects.includes(JSON.parse(entry)[0])?prepareValue(JSON.parse(entry)[0],value):value
      ]))};
    return result;
  }

  function linked(base,incoming,scope){
    if(!scope)return null;
    if(scope.kind!=="layer")return base.fileSync.projectId===incoming.fileSync.projectId?incoming:null;
    const origin=scope.origin,from=scope.layerId,to=lookupLayer(base,origin,from);
    const entry=sync.key("layers",to);
    if(!base.layers.some(layer=>layer.id===to)&&!own(base.fileSync.tombstones,entry))return null;
    const aliases=base.fileSync.recordLinks?.[linkKey(origin,from)];
    const associated=aliases?remapObjects(incoming,aliases):incoming;
    return remapLayer(associated,from,to);
  }

  function addLayer(base,incoming,scope,createId){
    const {origin,layerId:from}=scope;
    const to=lookupLayer(base,origin,from);
    const used=new Set(sync.objects.flatMap(collection=>(base[collection]||[]).map(record=>record.id)));
    for(const [entry,record] of sync.entries(base)){
      if(record.deleted&&sync.objects.includes(JSON.parse(entry)[0]))used.add(JSON.parse(entry)[1]);
    }
    const aliases=Object.create(null);
    const incomingIds=new Set(sync.objects.flatMap(collection=>(incoming[collection]||[]).map(record=>record.id)));
    for(const id of incomingIds){
      if(!used.has(id))continue;
      let copy;
      do{copy=createId();}while(used.has(copy)||incomingIds.has(copy));
      used.add(copy);aliases[id]=copy;
    }
    const mapped=Object.keys(aliases).length?remapObjects(incoming,aliases):incoming;
    return sync.combine(link(base,origin,from,to,aliases),remapLayer(mapped,from,to));
  }

  function splitLinked(base,incoming,createId){
    const origin=incoming.fileSync.projectId;
    const sourceLayers=new Set();
    let project=base;
    for(const layer of incoming.layers){
      const scope={kind:"layer",layerId:layer.id,origin};
      const identity=lookupLayer(base,origin,layer.id);
      if(!base.layers.some(existing=>existing.id===identity)&&
         !own(base.fileSync.tombstones,sync.key("layers",identity)))continue;
      const subset={...incoming,routeGuides:[],favorites:[]};
      for(const collection of sync.objects)
        subset[collection]=(incoming[collection]||[]).filter(record=>record.layerId===layer.id);
      const selected=select(incoming,subset,scope,createId);
      const match=linked(project,selected,scope);
      if(match){
        project=sync.combine(project,match).project;
        sourceLayers.add(layer.id);
      }
    }
    if(!sourceLayers.size)return {project,incoming};
    const remaining={...incoming,layers:incoming.layers.filter(layer=>layer.id==="private"||!sourceLayers.has(layer.id))};
    for(const collection of sync.objects)
      remaining[collection]=(incoming[collection]||[]).filter(record=>!sourceLayers.has(record.layerId));
    const required=new Set(sync.objects.flatMap(collection=>remaining[collection]).flatMap(record=>record.tagIds||[]));
    remaining.tags=(incoming.tags||[]).filter(tag=>required.has(tag.id));
    return {project,incoming:remaining};
  }

  function localSettings(next,previous){
    const {fileSync,...local}=previous;
    for(const field of [...localCollections,"projectName","activeRouting","routeGuideOptions","privateColorCustomized"])
      delete local[field];
    return {...next,...local};
  }

  function adopt(incoming,scope,createId){
    if(!scope)return sync.seed(incoming,createId);
    // Standalone layer/visible backups become complete local projects once explicitly opened.
    const normalized=sync.seed({...incoming,fileSync:undefined},()=>incoming.fileSync.projectId,{legacy:false});
    const data=normalized.fileSync;
    const adopted={...incoming,fileSync:{...incoming.fileSync,legacy:false,
      versions:{...data.versions,...incoming.fileSync.versions}}};
    return scope.kind==="layer"?link(adopted,scope.origin,scope.layerId,scope.layerId):adopted;
  }

  class ProjectFileTracking{
    constructor(createId,clock=()=>new Date().toISOString()){
      this.createId=createId;
      this.clock=clock;
      this.mergeTargets=new Map();
    }
    initialize(project,{legacy=true,projectId}={}){
      const initial=sync.seed(project,this.createId,{legacy,projectId});
      this.baseline=structuredClone(initial);
      this.mergeTargets.clear();
      return initial;
    }
    recordMerge(ids,target){
      for(const id of ids)if(id!=="private")this.mergeTargets.set(id,target);
    }
    capture(project,at=this.clock()){
      const result=sync.track(this.baseline,project,this.createId,at,this.mergeTargets);
      project.favorites=result.favorites;
      project.fileSync=result.fileSync;
      this.baseline=structuredClone(result);
      this.mergeTargets.clear();
      return result;
    }
  }

  const api=Object.freeze({encode,validate,linked,addLayer,splitLinked,localSettings,adopt,ProjectFileTracking});
  root.Pin2MapProjectFileTransfer=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
