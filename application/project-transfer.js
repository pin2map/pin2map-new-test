"use strict";
/* Offline project transfer. No network, DOM, Leaflet or storage access.
   New format round-trips the complete project. The predecessor's list-based
   .pin2map format and GPX need explicit conversion, never silent geocoding. */
(function(root){
  const basemaps=root.Pin2MapBasemaps||(typeof require==="function"?require("../domain/basemaps.js"):null);
  const model=root.Pin2MapProjectModel||(typeof module!=="undefined"?require("../domain/project-model.js"):null);
  const notes=root.Pin2MapNoteLinks||(typeof module!=="undefined"?require("../domain/note-links.js"):null);
  const tags=root.Pin2MapProjectTags||(typeof require==="function"?require("../domain/project-tags.js"):null);
  const tracks=root.Pin2MapTrackGeometry||(typeof require==="function"?require("../domain/track-geometry.js"):null);
  const files=root.Pin2MapProjectFileTransfer||(typeof require==="function"?require("./project-file-transfer.js"):null);
  const clone=x=>JSON.parse(JSON.stringify(x));
  const isObj=x=>!!x&&typeof x==="object"&&!Array.isArray(x);
  const string=x=>String(x??"").trim();
  const id=()=>root.crypto?.randomUUID?.()||"import-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2);
  function point(lat,lng){
    if(lat===null||lng===null||String(lat).trim()===""||String(lng).trim()==="")throw Error("Fehlende Koordinaten");
    lat=Number(lat);lng=Number(lng);
    if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)
      throw Error("Ungültige Koordinaten");return {lat,lng};
  }
  function validateProject(project){
    if(!isObj(project)||!Array.isArray(project.layers)||!Array.isArray(project.pins))
      throw Error("Die Datei enthält kein gültiges pin2map-Projekt.");
    if(project.layers.length>10000||project.pins.length>150000||
      (project.areas||[]).length>20000||(project.rivers||[]).length>20000)
      throw Error("Projekt überschreitet die zulässigen Größen.");
    const ids=new Set();
    for(const layer of project.layers){
      if(!isObj(layer)||!string(layer.id)||!string(layer.name)||ids.has(layer.id))
        throw Error("Ungültige oder doppelte Ebene.");
      ids.add(layer.id);
    }
    if(!ids.has("private"))throw Error("Projekt enthält keine private Ebene.");
    const objectIds=new Set();
    for(const [kind,items] of [["Pin",project.pins],["Fläche",project.areas||[]],["Fluss",project.rivers||[]]]){
      if(!Array.isArray(items))throw Error("Ungültige "+kind+"-Sammlung.");
      for(const item of items){
        if(!isObj(item)||!string(item.id)||!ids.has(item.layerId)||objectIds.has(item.id))
          throw Error("Ungültige oder doppelte "+kind+"-ID bzw. Ebene.");
        objectIds.add(item.id);
        if(kind==="Pin"){
          point(item.lat,item.lng);
          if(item.gpxAttachment!==undefined){
            const a=item.gpxAttachment;
            if(!isObj(a)||(a.sourceGpx!==undefined&&
              (typeof a.sourceGpx!=="string"||a.sourceGpx.length>50*1024*1024))||
              !Array.isArray(a.chains)||!a.chains.length||
              !a.chains.every(chain=>Array.isArray(chain)&&chain.length>=2&&chain.every(p=>
              Array.isArray(p)&&p.length>=2&&Number.isFinite(Number(p[0]))&&Number.isFinite(Number(p[1]))&&
              Math.abs(Number(p[0]))<=90&&Math.abs(Number(p[1]))<=180)))
              throw Error("Ungültiger GPX-Anhang");
          }
        }
        if(kind==="Fläche"&&(!["area","lake"].includes(item.kind)||
          !["Polygon","MultiPolygon"].includes(item.geometry?.type)||!Array.isArray(item.geometry?.coordinates)))
          throw Error("Ungültige Polygongeometrie.");
        if(kind==="Fluss"&&(!Array.isArray(item.chains)||!item.chains.every(chain=>
          Array.isArray(chain)&&chain.length>=2&&chain.every(p=>Array.isArray(p)&&p.length>=2&&
          Number.isFinite(Number(p[0]))&&Number.isFinite(Number(p[1]))&&
          Math.abs(Number(p[0]))<=90&&Math.abs(Number(p[1]))<=180))))
          throw Error("Ungültige Flussgeometrie.");
        if(kind==="Fluss"&&(item.kind==="track"||Object.hasOwn(item,"trackGaps"))){
          const features=root.Pin2MapProjectFeatures||
            (typeof require==="function"?require("../domain/project-features.js"):null);
          if(!features?.validateTrack(item))throw Error("Ungültige Track-Geometrie.");
        }
      }
    }
    if(project.routeGuides!==undefined){
      if(!Array.isArray(project.routeGuides)||project.routeGuides.length>10000)
        throw Error("Ungültige Richtungsflaggen.");
      const seen=new Set();
      for(const guide of project.routeGuides){
        if(!isObj(guide)||!string(guide.id)||seen.has(guide.id))
          throw Error("Ungültige oder doppelte Richtungsflagge.");
        seen.add(guide.id);point(guide.lat,guide.lng);
      }
    }
    if(project.routingSets!==undefined){
      if(!Array.isArray(project.routingSets)||project.routingSets.length>10000)
        throw Error("Ungültige Routing-Sets.");
      for(const set of project.routingSets){
        const routing=set?.routing,plan=routing?.plan;
        if(!string(set?.id)||objectIds.has(set.id)||!ids.has(set.layerId)||!string(set.name)||
          !isObj(plan)||typeof plan.startId!=="string"||typeof plan.targetId!=="string"||
          !Array.isArray(plan.waypointIds)||!plan.waypointIds.every(id=>typeof id==="string")||
          !["car","bicycle","pedestrian","transit"].includes(routing.mode)||!isObj(routing.activeProfiles)||
          !Array.isArray(routing.views)||routing.views.length>100||!routing.views.every(pair=>
            Array.isArray(pair)&&typeof pair[0]==="string"&&isObj(pair[1])&&Array.isArray(pair[1].variants)&&
            Array.isArray(pair[1].transitJourneys))||!isObj(set.guides))
          throw Error("Ungültiges Routing-Set.");
        objectIds.add(set.id);
      }
    }
    if(project.favorites!==undefined&&!Array.isArray(project.favorites))
      throw Error("Ungültige Favoriten.");
    tags.validate(project);
    return project;
  }
  function safeProject(data){
    validateProject(data);
    const {legacySources,...project}=data;
    const copy=clone(project);
    if(copy.basemap==="humanitarian")copy.basemap=basemaps.normalize(copy.basemap);
    if(Array.isArray(copy.favorites))copy.favorites=basemaps.normalizeFavorites(copy.favorites);
    for(const collection of [copy.pins,copy.areas||[],copy.rivers||[]]){
      for(const object of collection){
        if(Object.hasOwn(object,"noteLinks"))
          object.noteLinks=notes.normalizeRanges(String(object.note??""),object.noteLinks);
      }
    }
    return copy;
  }
  function removeEmptyLayers(project){
    // The mandatory private layer is retained even without content. Other
    // layers are transferred only when they own a pin, area, or river.
    const occupied=new Set([...(project.pins||[]),...(project.areas||[]),
      ...(project.rivers||[]),...(project.routingSets||[])].map(x=>x.layerId));
    project.layers=project.layers.filter(layer=>
      layer.id==="private"||occupied.has(layer.id));
    return project;
  }
  function fromLegacy(doc,name){
    if(!isObj(doc)||doc.format!=="pin2map"||typeof doc.list!=="string")
      throw Error("Nicht unterstütztes Vorgängerformat.");
    const layers=[{id:"private",name:"Privat",color:model.DEFAULT_COLORS[0],visible:true}];
    const pins=[],areas=[],unresolved=[];
    const cache=isObj(doc.cache)?doc.cache:{};
    const colors={red:"#e64545",blue:"#326cc2",green:"#16836b",yellow:"#ffd700",
      orange:"#e07c2b",purple:"#865ab8",pink:"#c14d72"};
    const visibility=isObj(doc.categoryVisibility)?doc.categoryVisibility:{};
    let category="Ohne Kategorie",layerId=null;
    function ensureCategory(name,color){
      category=name||"Kategorie";
      const existing=layers.find(l=>l.name===category);
      if(existing){layerId=existing.id;return;}
      layerId=id();
      layers.push({id:layerId,name:category,color:colors[string(color).toLowerCase()]||
        (/^#[0-9a-f]{3,8}$/i.test(string(color))?color:"#326cc2"),
        visible:visibility[category]!==false});
    }
    for(const source of doc.list.replace(/\r/g,"").split("\n")){
      const line=source.trim();if(!line)continue;
      if(line.startsWith("#")){
        const header=line.slice(1).trim();
        const match=header.match(/\[([^\]]+)\]/);
        const remainder=(match?header.replace(match[0],""):header).trim();
        // Match the predecessor parser: optional leading emoji/symbol.
        const parts=remainder.split(/\s+/),named=parts.length>1?parts.slice(1).join(" "):remainder;
        ensureCategory(named,match?.[1]);continue;
      }
      const area=line.startsWith("@"),raw=(area?line.slice(1):line).trim();
      const labelMatch=raw.match(/\s+\((.*)\)\s*$/);
      const query=labelMatch?raw.slice(0,labelMatch.index).trim():raw;
      const name=(labelMatch?.[1]||query).trim();
      const saved=isObj(cache[line])?cache[line]:null;
      if(saved && !area && saved.kind==="pin"){
        try{
          const loc=point(saved.lat,saved.lon);
          if(!layerId)ensureCategory("Ohne Kategorie");
          pins.push({id:id(),lat:loc.lat,lng:loc.lng,name:name.slice(0,120),layerId,
            note:string(saved.note),
            ...(saved.createdAt?{createdAt:saved.createdAt}:{})});
          continue;
        }catch(_){}
      }
      if(saved && area && saved.kind==="area" &&
        ["Polygon","MultiPolygon"].includes(saved.geometry?.type) &&
        Array.isArray(saved.geometry?.coordinates) && saved.geometry.coordinates.length){
        if(!layerId)ensureCategory("Ohne Kategorie");
        areas.push({id:id(),name:name.slice(0,120),layerId,kind:"area",
          geometry:clone(saved.geometry),note:""});
        continue;
      }
      const coord=query.match(/^([-+]?\d+(?:\.\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?)$/);
      if(coord&&!area){
        try{
          const loc=point(coord[1],coord[2]);
          if(!layerId)ensureCategory("Ohne Kategorie");
          pins.push({id:id(),lat:loc.lat,lng:loc.lng,name:name.slice(0,120),layerId});
          continue;
        }catch(_){}
      }
      // A bare place name / @polygon query has no resolved geometry.
      // Preserve the exact source document, and expose the count in the UI.
      unresolved.push(line);
    }
    const viewport=Array.isArray(doc.view?.center)&&doc.view.center.length===2?
      {lat:Number(doc.view.center[0]),lng:Number(doc.view.center[1]),zoom:Number(doc.view.zoom)||6}:null;
    const rivers=[];
    // Restore separately persisted predecessor river geometry.
    for(const legacyRiver of (Array.isArray(doc.rivers)?doc.rivers:[])){
      if(!isObj(legacyRiver)||!Array.isArray(legacyRiver.chains))continue;
      try{
        const chains=legacyRiver.chains.map(chain=>chain.map(p=>{
          const valid=point(p[0],p[1]);return [valid.lat,valid.lng];
        })).filter(chain=>chain.length>=2);
        if(chains.length)rivers.push({id:id(),name:string(legacyRiver.name)||"Fluss (Vorgänger)",
          layerId:"private",chains,note:""});
      }catch(_){}
    }
    for(const chain of (Array.isArray(doc.gpxTracks)?doc.gpxTracks:[])){
      if(!Array.isArray(chain)||chain.length<2)continue;
      try{
        const valid=chain.map(p=>{const v=point(p[0],p[1]);return [v.lat,v.lng]});
        pins.push(trackPin({name:"GPX-Track (Vorgänger)",chains:[valid]},"GPX-Track (Vorgänger).gpx"));
      }catch(_){}
    }
    const incoming={layers,pins,areas,rivers,favorites:[],...(viewport?{viewport}:{})};
    // Do not embed the predecessor source file in the NEW data model.
    // Unsupported entries are reported by the import preview.
    return {project:removeEmptyLayers(safeProject(incoming)),unresolved:unresolved.length,legacy:true};
  }
  function fromNew(doc){
    if(doc?.version===2)return files.validate(doc,safeProject);
    if(!isObj(doc)||doc.format!=="pin2map-new"||doc.version!==1)
      throw Error("Nicht unterstützte pin2map-Dateiversion.");
    return {project:safeProject(doc.project),unresolved:0,legacy:false,historicalProject:true};
  }
  function parseProject(text,name="Projekt.pin2map"){
    if(typeof text!=="string")throw Error("Ungültige pin2map-Datei.");
    const trimmed=text.startsWith("PIN2MAP\n")?text.slice(8):text;
    let doc;try{doc=JSON.parse(trimmed)}catch(_){throw Error("Ungültige pin2map/JSON-Datei.");}
    if(doc?.format==="pin2map-new")return fromNew(doc);
    if(text.length>50*1024*1024)throw Error("Datei ist zu groß.");
    if(doc?.format==="pin2map")return fromLegacy(doc,name);
    throw Error("Unbekanntes pin2map-Dateiformat.");
  }
  function encodeProject(state){
    const project=removeEmptyLayers(safeProject(state));
    return JSON.stringify({format:"pin2map-new",version:1,created:new Date().toISOString(),
      project});
  }
  function copyRoutingSets(result,other,nextId,layerIdFor,pinIds,{keepUnresolved=false}={}){
    if(!other.routingSets?.length)return;
    if(!Array.isArray(result.routingSets))result.routingSets=[];
    for(const saved of other.routingSets){
      const routing=clone(saved.routing),plan=routing.plan;
      const resolve=id=>pinIds.get(id)||(keepUnresolved?id:null);
      const start=resolve(plan.startId),target=resolve(plan.targetId);
      if(!start||!target)continue;
      const orderedPins=ids=>ids.map(resolve).filter(Boolean);
      plan.startId=start;plan.targetId=target;plan.waypointIds=orderedPins(plan.waypointIds);
      try{
        const signature=JSON.parse(routing.signature);
        signature[0]=start;signature[1]=target;signature[2]=orderedPins(signature[2]);
        routing.signature=JSON.stringify(signature);
      }catch{routing.signature=null;}
      for(const [,view] of routing.views)
        for(const route of view.variants)
          for(const leg of route.legs||[]){
            if(leg.fromId)leg.fromId=resolve(leg.fromId);
            if(leg.toId)leg.toId=resolve(leg.toId);
          }
      result.routingSets.push({...saved,id:nextId(saved.id),layerId:layerIdFor(saved.layerId),routing});
    }
  }
  function copyTags(result,incoming){
    const mapping=new Map();
    const known=result.tags||[];
    const ids=new Set(known.map(tag=>tag.id));
    for(const tag of incoming.tags||[]){
      let name=tag.name,index=2,identity=tag.id;
      while(tags.hasName(result,name)){
        const suffix=" ("+index++ +")";
        name=tag.name.slice(0,120-suffix.length)+suffix;
      }
      while(ids.has(identity))identity=id();
      tags.create(result,identity,name);
      ids.add(identity);mapping.set(tag.id,identity);
    }
    return mapping;
  }
  function merge(base,incoming,{preserveLayers=false,copyPrivate=false,copyPrivateName=null}={}){
    const current=safeProject(base),other=preserveLayers?safeProject(incoming):removeEmptyLayers(safeProject(incoming));
    const result=clone(current),layerMap=new Map([["private","private"]]);
    const layerNames=new Set(result.layers.map(l=>l.name.toLocaleLowerCase("de")));
    const allIds=new Set([...result.layers,...result.pins,...(result.areas||[]),...(result.rivers||[]),...(result.routingSets||[])].map(x=>x.id));
    function nextId(preferred){
      let next=preserveLayers&&preferred?preferred:id();
      while(allIds.has(next))next=id();
      allIds.add(next);return next;
    }
    for(const layer of other.layers){
      if(layer.id==="private"&&(!copyPrivate||
         ![other.pins,other.areas,other.rivers,other.routingSets].some(items=>items?.some(item=>item.layerId==="private"))))continue;
      const baseName=layer.id==="private"&&copyPrivateName?copyPrivateName:layer.name;
      let name=baseName,n=2;
      while(layerNames.has(name.toLocaleLowerCase("de"))){
        const suffix=" ("+n++ +")";
        name=baseName.slice(0,120-suffix.length)+suffix;
      }
      layerNames.add(name.toLocaleLowerCase("de"));
      const newId=nextId(layer.id==="private"?null:layer.id);layerMap.set(layer.id,newId);
      result.layers.push({...layer,id:newId,name});
    }
    const pinIds=new Map(),tagMapping=preserveLayers?copyTags(result,other):tags.importTags(result,other);
    for(const kind of ["pins","areas","rivers"]){
      if(!Array.isArray(result[kind]))result[kind]=[];
      for(const object of (other[kind]||[])){
        const objectId=nextId(object.id);
        if(kind==="pins")pinIds.set(object.id,objectId);
        result[kind].push({...object,id:objectId,layerId:layerMap.get(object.layerId)||"private",
          ...(object.tagIds?{tagIds:[...new Set(object.tagIds.map(id=>tagMapping.get(id)))]}:{})});
      }
    }
    copyRoutingSets(result,other,nextId,layerId=>layerMap.get(layerId)||"private",pinIds,{keepUnresolved:preserveLayers});
    // Favorites are device/project-owned records. Import without overwriting
    // existing favorites; regenerate their IDs if an ID is present.
    if(!Array.isArray(result.favorites))result.favorites=[];
    for(const favorite of other.favorites||[]){
      const copied={...favorite,...(favorite.id?{id:nextId(favorite.id)}:{})};
      if(preserveLayers){
        if(Array.isArray(copied.layers))copied.layers=copied.layers.filter(layer=>layerMap.has(layer.id))
          .map(layer=>({...layer,id:layerMap.get(layer.id)}));
        for(const field of ["layerIds","visibleLayerIds"])
          if(Array.isArray(copied[field]))copied[field]=copied[field].map(id=>layerMap.get(id)).filter(Boolean);
      }
      result.favorites.push(copied);
    }
    return safeProject(result);
  }
  function addInNewLayer(base,incoming,filename,{ownedIncoming=false}={}){
    const current=validateProject(base),other=ownedIncoming?incoming:validateProject(incoming);
    if(!other.pins.length&&!other.areas?.length&&!other.rivers?.length)throw Error("Die Datei enthält keine Pins, Flächen oder Flüsse zum Hinzufügen.");
    const rawName=string(filename).split(/[\\/]/).pop().replace(/\.pin2map$/i,"").slice(0,120);
    if(!rawName)throw Error("Der Dateiname für die neue Ebene fehlt.");
    const {legacySources,...retained}=current;
    const result=clone(retained);
    // A second import of the same file creates a distinct layer. Never
    // overwrite an existing one or mutate the project's current settings.
    const names=new Set(result.layers.map(layer=>layer.name.toLocaleLowerCase("de")));
    let name=rawName,number=2;
    while(names.has(name.toLocaleLowerCase("de"))){
      const suffix=" ("+number++ +")";
      name=rawName.slice(0,120-suffix.length)+suffix;
    }
    const ids=new Set([...result.layers,...result.pins,...(result.areas||[]),
      ...(result.rivers||[]),...(result.routingSets||[])].map(obj=>obj.id));
    function uniqueId(){
      let value=id();while(ids.has(value))value=id();
      ids.add(value);return value;
    }
    const layerId=uniqueId();
    const [privateLayer]=result.layers.splice(result.layers.findIndex(layer=>layer.id==="private"),1);
    result.layers.unshift(privateLayer,{id:layerId,name,color:"#326cc2",visible:true});
    const pinIds=new Map(),tagMapping=tags.importTags(result,other);
    for(const kind of ["pins","areas","rivers"]){
      if(!Array.isArray(result[kind]))result[kind]=[];
      for(const obj of other[kind]||[]){
        const objectId=uniqueId();
        if(kind==="pins")pinIds.set(obj.id,objectId);
        result[kind].push({...(ownedIncoming?obj:clone(obj)),id:objectId,layerId,
          ...(obj.tagIds?{tagIds:[...new Set(obj.tagIds.map(id=>tagMapping.get(id)))]}:{})});
      }
    }
    copyRoutingSets(result,other,uniqueId,()=>layerId,pinIds);
    // Favorites, viewport, basemap and all other project preferences remain
    // owned by the receiving project when importing into a new layer.
    return validateProject(result);
  }
  const kilometers=new Intl.NumberFormat("de-DE",{maximumFractionDigits:1});
  function trackPin(track,filename,sourceGpx,label=track.name,start=track.chains[0][0]){
    const [lat,lng]=start;
    const elevation=Number.isFinite(track.minElevation)
      ? ", "+Math.round(track.maxElevation-track.minElevation)+" Hm":"";
    const summary="("+kilometers.format(track.meters/1000)+" km"+elevation+")";
    return {id:id(),name:label.slice(0,120),lat,lng,layerId:"private",
      gpxAttachment:{filename,name:track.name,summary,chains:track.chains,...(sourceGpx?{sourceGpx}:{})}};
  }
  function gpxTrackNames(tracks,basename){
    if(tracks.length===1)return [basename];
    const counts=new Map();
    for(const {name} of tracks)counts.set(name,(counts.get(name)||0)+1);
    const needsNumber=name=>!name||counts.get(name)>1;
    let numbered=tracks.filter(({name})=>needsNumber(name)).length;
    // Reserve numeric suffixes for the fallback names, extending their range
    // when an otherwise unique internal name would collide.
    for(let i=1;i<=numbered;i++)if(counts.get(String(i))===1)numbered++;
    let next=1;
    return tracks.map(({name})=>{
      const numeric=Number(name);
      const reserved=String(numeric)===name&&Number.isInteger(numeric)&&numeric>0&&numeric<=numbered;
      return basename+" – "+(needsNumber(name)||reserved?next++:name);
    });
  }
  function gpxRead(text,DOMParserApi=root.DOMParser,{filename,startPinOnly=false}={}){
    if(!DOMParserApi)throw Error("GPX/XML-Parser nicht verfügbar.");
    const doc=new DOMParserApi().parseFromString(text,"application/xml");
    if(doc.getElementsByTagName("parsererror").length||
      doc.documentElement?.localName?.toLowerCase()!=="gpx")
      throw Error("Ungültige GPX-Datei.");
    const elements=(element,name)=>Array.from(element.getElementsByTagNameNS("*",name));
    const names=el=>elements(el,"name")[0]?.textContent?.trim()||"GPX-Punkt";
    const waypoints=elements(doc,"wpt");
    const categoryId=w=>Array.from(w.children||[]).find(e=>e.localName==="extensions"&&
      e.namespaceURI===w.namespaceURI)?.getElementsByTagNameNS?.(GPX_CATEGORY_NS,"categoryId")[0]?.textContent;
    const pins=(startPinOnly?[]:waypoints).map((w,i)=>{
      const p=point(w.getAttribute("lat"),w.getAttribute("lon"));
      const category=categoryId(w);
      return {id:id(),...(validCategory(category)?{categoryId:category}:{}),name:(names(w)||"GPX-Punkt "+(i+1)).slice(0,120),
        ...p,layerId:"private"};
    });
    const attachments=[];
    const field=(node,name)=>Array.from(node.children||[]).find(child=>child.localName===name)?.textContent?.trim()||"";
    const sample=node=>{
      const ele=field(node,"ele"),time=field(node,"time");
      return {...(ele&&Number.isFinite(Number(ele))?{ele:Number(ele)}:{}),
        ...(time&&Number.isFinite(Date.parse(time))?{time}:{} )};
    };
    const radians=Math.PI/180;
    function readTrack(element,segments,pointTag){
      const track={name:field(element,"name"),description:field(element,"desc"),chains:[],samples:[],meters:0,minElevation:Infinity,maxElevation:-Infinity};
      for(const segment of segments){
        const chain=[],samples=[];
        let meters=0,minElevation=Infinity,maxElevation=-Infinity,previousCos;
        for(const node of elements(segment,pointTag)){
          const p=point(node.getAttribute("lat"),node.getAttribute("lon"));
          const cos=Math.cos(p.lat*radians);
          const previous=chain.at(-1);
          if(previous){
            const a=Math.sin((p.lat-previous[0])*radians/2)**2+
              previousCos*cos*Math.sin((p.lng-previous[1])*radians/2)**2;
            meters+=12742000*Math.asin(Math.sqrt(Math.min(1,a)));
          }
          previousCos=cos;
          chain.push([p.lat,p.lng]);samples.push(sample(node));
          for(const child of node.children||[]){
            if(child.localName!=="ele")continue;
            const value=child.textContent.trim(),height=Number(value);
            if(value&&Number.isFinite(height)){
              minElevation=Math.min(minElevation,height);
              maxElevation=Math.max(maxElevation,height);
            }
            break;
          }
        }
        if(chain.length<2)continue;
        track.chains.push(chain);track.samples.push(samples);
        track.meters+=meters;
        track.minElevation=Math.min(track.minElevation,minElevation);
        track.maxElevation=Math.max(track.maxElevation,maxElevation);
      }
      if(track.chains.length)attachments.push(track);
    }
    for(const element of Array.from(doc.documentElement.children||[])){
      if(element.localName==="trk")readTrack(element,elements(element,"trkseg"),"trkpt");
      if(element.localName==="rte")readTrack(element,[element],"rtept");
    }
    // Some legacy parser ports expose only namespace queries.
    if(!doc.documentElement.children){
      for(const trk of elements(doc,"trk"))readTrack(trk,elements(trk,"trkseg"),"trkpt");
      for(const route of elements(doc,"rte"))readTrack(route,[route],"rtept");
    }
    if(startPinOnly){
      if(!attachments.length)throw Error("GPX enthält keinen Track oder keine Route mit mindestens zwei Punkten.");
      const combined=attachments.reduce((track,part)=>{
        track.chains.push(...part.chains);
        track.meters+=part.meters;
        track.minElevation=Math.min(track.minElevation,part.minElevation);
        track.maxElevation=Math.max(track.maxElevation,part.maxElevation);
        return track;
      },{name:attachments[0].name||string(filename).replace(/\.gpx$/i,"")||"Route",chains:[],meters:0,minElevation:Infinity,maxElevation:-Infinity});
      const explicit=waypoints.find(w=>/^(?:start(?:punkt)?|départ|departure|begin)(?:$|\s|[-_:])/iu.test(names(w)));
      const waypoint=explicit||waypoints[0];
      const start=waypoint?point(waypoint.getAttribute("lat"),waypoint.getAttribute("lon")):null;
      pins.push(trackPin(combined,filename??"Route.gpx",text,string(filename).replace(/\.gpx$/i,"")||combined.name,
        start?[start.lat,start.lng]:undefined));
    }
    const importedNames=filename===undefined?attachments.map(track=>track.name||"Route"):
      gpxTrackNames(attachments,String(filename).replace(/\.gpx$/i,"")||"Track");
    const rivers=startPinOnly?[]:attachments.map((track,index)=>{
      const item={id:id(),kind:"track",layerId:"private",name:importedNames[index],chains:track.chains,
        trackGaps:[],waypoints:[],trackSamples:track.samples};
      const duration=track.samples.reduce((sum,chain)=>{
        const start=Date.parse(chain[0]?.time),end=Date.parse(chain.at(-1)?.time);
        return sum+(end>start?end-start:0);
      },0);
      const first=track.samples.flat().find(p=>p.time);
      const data=[first&&new Date(first.time).toLocaleDateString("de-DE"),
        (track.meters/1000).toLocaleString("de-DE",{maximumFractionDigits:2})+" km",
        duration&&Math.floor(duration/3600000)+" h "+Math.floor(duration/60000)%60+" min"].filter(Boolean);
      const note=[track.description,data.join(" · ")].filter(Boolean);
      let up=0,down=0,hasElevation=false;
      for(const chain of track.samples)for(let i=1;i<chain.length;i++){
        const delta=chain[i].ele-chain[i-1].ele;
        if(!Number.isFinite(delta))continue;
        hasElevation=true;up+=Math.max(0,delta);down+=Math.max(0,-delta);
      }
      if(hasElevation){
        up=Math.round(up);down=Math.round(down);
        const text="Aufstieg "+up+" m · Abstieg "+down+" m";
        item.trackElevationLine={index:note.join("\n").split("\n").length,text,up,down};note.push(text);
      }
      item.note=note.join("\n");
      return item;
    });
    if(rivers.length){
      tracks.assign(rivers,waypoints.map(w=>({...point(w.getAttribute("lat"),w.getAttribute("lon")),
        name:field(w,"name"),description:field(w,"desc"),...sample(w)})));
      pins.length=0;
    }
    if(!pins.length&&!rivers.length)throw Error("GPX enthält weder Wegpunkte noch Tracks/Routen.");
    const project={layers:[{id:"private",name:"Privat",color:model.DEFAULT_COLORS[0],visible:true}],
      pins,areas:[],rivers,favorites:[]};
    return {project:safeProject(project),unresolved:0,gpx:true};
  }
  const xmlEscape=s=>String(s??"").replace(/&/g,"&amp;").replace(/</g,"&lt;")
    .replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&apos;");
  const GPX_CATEGORY_NS="https://pin2map.github.io/ns/gpx/1";
  const validCategory=value=>typeof value==="string"&&/^[a-z][a-z0-9-]{0,63}$/.test(value);
  function encodeGpx(state){
    const project=safeProject(state);
    const out=['<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="pin2map NEW" xmlns="http://www.topografix.com/GPX/1/1">'];
    for(const p of project.pins)out.push('<wpt lat="'+p.lat+'" lon="'+p.lng+'"><name>'+
      xmlEscape(p.name||"Pin")+'</name>'+(validCategory(p.categoryId)?
        '<extensions><p2m:categoryId xmlns:p2m="'+GPX_CATEGORY_NS+'">'+
        p.categoryId+'</p2m:categoryId></extensions>':'')+'</wpt>');
    const metadata=(sample,withTime=true)=>(Number.isFinite(sample?.ele)?"<ele>"+sample.ele+"</ele>":"")+
      (withTime&&sample?.time?"<time>"+xmlEscape(sample.time)+"</time>":"");
    for(const track of project.rivers)for(const wpt of track.waypoints||[]){
      out.push('<wpt lat="'+wpt.lat+'" lon="'+wpt.lng+'">'+metadata(wpt)+
        (wpt.name?"<name>"+xmlEscape(wpt.name)+"</name>":"")+
        (wpt.description?"<desc>"+xmlEscape(wpt.description)+"</desc>":"")+'</wpt>');
    }
    for(const pin of project.pins){
      const attachment=pin.gpxAttachment;
      if(!attachment?.chains?.length)continue;
      out.push('<trk><name>'+xmlEscape(attachment.name||attachment.filename||pin.name)+'</name>');
      for(const chain of attachment.chains){
        out.push('<trkseg>');
        for(const pt of chain)out.push('<trkpt lat="'+pt[0]+'" lon="'+pt[1]+'"></trkpt>');
        out.push('</trkseg>');
      }
      out.push('</trk>');
    }
    for(const river of project.rivers||[]){
      out.push('<trk><name>'+xmlEscape(river.name)+'</name>'+
        (river.kind==="track"&&river.note?"<desc>"+xmlEscape(river.note)+"</desc>":""));
      const gaps=new Set(river.trackGaps);
      for(const [index,chain] of river.chains.entries()){
        if(gaps.has(index))continue;
        out.push('<trkseg>');
        for(const [i,pt] of chain.entries())out.push('<trkpt lat="'+pt[0]+'" lon="'+pt[1]+'">'+
          metadata(river.trackSamples?.[index]?.[i],!river.trackReversed)+'</trkpt>');
        out.push('</trkseg>');
      }
      out.push('</trk>');
    }
    out.push('</gpx>');return out.join("\n");
  }
  function exportSubset(state,{visible=false,filterPins=null,layerId=null,mapMode="all",fileSync=false}={}){
    const source=safeProject(state);
    const preserve=project=>fileSync?project:removeEmptyLayers(project);
    if(layerId!==null){
      const inLayer=item=>item.layerId===layerId;
      return preserve(safeProject({...source,pins:source.pins.filter(inLayer),
        areas:(source.areas||[]).filter(inLayer),rivers:(source.rivers||[]).filter(inLayer),
        routingSets:(source.routingSets||[]).filter(inLayer),favorites:[],
        layers:source.layers.filter(layer=>layer.id==="private"||layer.id===layerId)}));
    }
    if(!visible)return preserve(source);
    const filter=root.Pin2MapPinFilter||(typeof require==="function"?require("../domain/pin-filter.js"):null);
    const active=new Map(source.layers.filter(l=>l.visible).map(l=>[l.id,l]));
    const visibleObject=(item,kind)=>active.has(item.layerId)&&filter.showsObject(active.get(item.layerId),kind);
    const project={...source,
      pins:source.pins.filter(pin=>(mapMode==="all"||mapMode==="pins")&&visibleObject(pin,"pins")&&(!filterPins||filterPins(pin))),
      areas:(source.areas||[]).filter(a=>(mapMode==="all"||mapMode==="areas"&&a.kind!=="lake")&&visibleObject(a,filter.objectKind("areas",a))),
      rivers:(source.rivers||[]).filter(r=>(mapMode==="all"||mapMode===(r.kind==="track"?"tracks":"rivers"))&&visibleObject(r,filter.objectKind("rivers",r))),
      favorites:[],routingSets:(source.routingSets||[]).filter(item=>visibleObject(item,"routingSets")),
      routeGuides:fileSync?[]:source.routeGuides,
      layers:source.layers.filter(l=>l.id==="private"||active.has(l.id))
    };
    return preserve(safeProject(project));
  }
  function obsidianRead(markdown,sourceLink){
    let source;
    try{source=new URL(string(sourceLink));}catch{}
    const file=string(source?.searchParams.get("file"));
    const path=string(source?.searchParams.get("path"));
    const vault=string(source?.searchParams.get("vault"));
    if(source?.protocol!=="obsidian:"||source.hostname!=="open"||!(path||vault&&file))
      throw Error("Bitte den Obsidian-Link zur Ursprungsnotiz einfügen.");
    const notePath=file||path;
    const filename=notePath.split(/[\\/]/).pop().replace(/\.md$/i,"")||"Obsidian";
    const lines=String(markdown).replace(/^\uFEFF/,"").split(/\r\n?|\n/);
    const pins=[];
    function pushNote(pin,text){
      const prefix=text?text+"\n\n":"";
      const note=prefix+"Obsidian-Quelle";
      pins.push({id:id(),layerId:"private",...pin,note,
        noteLinks:[{start:prefix.length,end:note.length,href:source.href}]});
    }
    let block=null,fence=null;
    for(let index=0;index<lines.length;index++){
      const line=lines[index];
      const marker=line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if(fence){
        if(marker&&marker[1][0]===fence[0]&&marker[1].length>=fence.length&&!marker[2].trim())fence=null;
        continue;
      }
      if(marker){fence=marker[1];continue;}
      if(block&&line.trim()==="---"&&!lines[index-1].trim()){
        pushNote(block.pin,lines.slice(block.start,index-1).join("\n"));
        block=null;
        continue;
      }
      const heading=line.match(/^####[ \t]+(\S.*)$/);
      if(!heading)continue;
      const coords=lines[index+1]?.match(/^\s*([+-]?\d+(?:\.\d+)?),\s*([+-]?\d+(?:\.\d+)?)\s*$/);
      const stamp=lines[index+2]?.match(/^\s*(\d{1,2})\.(\d{1,2})\.(\d{4})\s*•\s*(\d{1,2}):(\d{2})\s*$/);
      if(!coords||!stamp)continue;
      const [,day,month,year,hour,minute]=stamp.map(Number);
      const created=new Date(0);
      created.setFullYear(year,month-1,day);
      created.setHours(hour,minute,0,0);
      if(created.getFullYear()!==year||created.getMonth()!==month-1||created.getDate()!==day||
        hour>23||minute>59)continue;
      const lat=Number(coords[1]),lng=Number(coords[2]);
      if(Math.abs(lat)>90||Math.abs(lng)>180)continue;
      const pin={name:heading[1].trim(),lat,lng,createdAt:created.toISOString()};
      const framed=/^<!-- pin2map-note-lines:(\d+) -->$/.exec(lines[index+3]||"");
      if(framed){
        const count=Number(framed[1]),first=index+4;
        if(!Number.isSafeInteger(count)||first+count>lines.length)
          throw Error("Unvollständige Obsidian-Notiz.");
        pushNote(pin,lines.slice(first,first+count).join("\n"));
        block=null;index=first+count-1;continue;
      }
      let start=index+3;
      if(/^\s*(?:<?[a-z][a-z0-9+.-]*:\/\/[^\s>]+>?|\[[^\]]+\]\([a-z][a-z0-9+.-]*:\/\/[^)]+\))\s*$/i.test(lines[start]||""))start++;
      block={start,pin};
      index=start-1;
    }
    if(!pins.length)throw Error("Keine vollständigen Pin-Blöcke gefunden.");
    return {filename,project:{pins,layers:[{id:"private",name:"Privat",color:model.DEFAULT_COLORS[0],visible:true}]}};
  }
  function encodePinTexts(pins){
    return pins.map(pin=>{
      const created=new Date(pin.createdAt);
      const fields=[
        ["Name",pin.name],
        ["Erstellt",Number.isNaN(created.getTime())?pin.createdAt:created.toLocaleString("de-DE")],
        ["Koordinaten",Number(pin.lat).toFixed(6)+", "+Number(pin.lng).toFixed(6)],
        ["Pin-Notizen",pin.note],
        ["GPX-Track",pin.gpxAttachment?.name||pin.gpxAttachment?.filename]
      ];
      return ["📍",...fields.filter(([,value])=>String(value??"").trim())
        .map(([label,value])=>label+": "+String(value).trim())].join("\n");
    }).join("\n\n---\n\n");
  }
  const api=Object.freeze({safeProject,parseProject,encodeProject,merge,addInNewLayer,gpxRead,encodeGpx,exportSubset,encodePinTexts,obsidianRead});
  root.Pin2MapProjectTransfer=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
