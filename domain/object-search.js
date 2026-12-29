"use strict";
/* Pure stored object search, independent of layer visibility and map rendering. */
(function(root){
 const links=root.Pin2MapNoteLinks||(typeof require==="function"?require("./note-links.js"):null);
 const markdown=root.Pin2MapNoteMarkdown||(typeof require==="function"?require("./note-markdown.js"):null);
 const tags=()=>root.Pin2MapProjectTags||(typeof require==="function"?require("./project-tags.js"):null);
 const filter=()=>root.Pin2MapPinFilter||
  (typeof require==="function"?require("./pin-filter.js"):null);
 const text=v=>String(v??"").normalize("NFKC").toLocaleLowerCase("de");
 const visibleNote=object=>{
  const raw=String(object.note??"");
  return /[*_#`\[\]\\]/.test(raw)?markdown.visibleText(raw,object.noteLinks):raw;
 };
 const TYPES=Object.freeze(["all","all-name","pins","areas","lakes","rivers","tracks","texts"]);
 function dateKey(value){
  if(typeof value!=="string"||!value.trim())return null;
  const stamp=Date.parse(value);if(!Number.isFinite(stamp))return null;
  return calendarDay(new Date(stamp));
 }
 function calendarDay(date,offset=0){
  const d=new Date(date.getFullYear(),date.getMonth(),date.getDate()+offset);
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
 }
 function search(project,options={}){
  const {query="",kind="all",pins=true,areas=true,rivers=true,texts=true,
   track=false,link=false,note=false,includeTrack=true,includeLink=true,includeNote=true,includeHidden=true,created="any",date="",dateField="createdAt",now=null}=options;
  if(!TYPES.includes(kind))throw new TypeError("Unknown object search type");
  if(!["any","today","yesterday","date"].includes(created))throw new TypeError("Unknown creation date filter");
  if(!["createdAt","updatedAt"].includes(dateField))throw new TypeError("Unknown date field");
  if(["today","yesterday"].includes(created)&&!(now instanceof Date))throw new TypeError("Calendar clock required");
  const day=created==="today"?calendarDay(now):created==="yesterday"?calendarDay(now,-1):
   created==="date"&&/^\d{4}-\d{2}-\d{2}$/.test(date)?date:null;
  if(created==="date"&&!day)throw new TypeError("Valid calendar date required");
  const needle=text(query.trim());
  if(!needle&&!day)return [];
  const visibleLayers=new Set((project?.layers||[]).filter(layer=>layer.visible===true).map(layer=>layer.id));
  const hits=[];
  const seen=new Set();
  for(const collection of ["pins","areas","rivers"])for(const object of project?.[collection]||[]){
   if(!object||!object.id)continue;
   if(!includeHidden&&!visibleLayers.has(object.layerId))continue;
   const type=collection==="areas"?(object.kind==="lake"?"lakes":"areas"):
    collection==="rivers"?"rivers":"pins";
   const category=type==="lakes"?"areas":type;
   const hasNote=Boolean(text(object.note).trim());
   if(kind!=="all"&&kind!==type&&!(kind==="areas"&&type==="lakes")&&!(kind==="texts"&&hasNote))continue;
   if(!(category==="pins"&&pins||category==="areas"&&areas||category==="rivers"&&rivers))continue;
   const gpx=object.gpxAttachment||{};
   const hasTrack=Boolean(object.kind==="track"||gpx.chains?.length||object.gpxKey||object.gpxTrackId||object.gpxFileId||object.gpxRef);
   const hasLink=(link||!includeLink)&&links.hasLinks(object);
   if(track&&!hasTrack||link&&!hasLink||note&&!hasNote)continue;
   if(!includeTrack&&hasTrack||!includeLink&&hasLink||!includeNote&&hasNote)continue;
   if(day&&dateKey(object[dateField])!==day)continue;
   const display=value=>{const d=dateKey(value);return d?[d,d.slice(8,10)+"."+d.slice(5,7)+"."+d.slice(0,4)]:[];};
   const fields=[object.name,object.createdAt,object.updatedAt,
    ...display(object.createdAt),...display(object.updatedAt)];
   if(type==="pins"&&kind!=="texts")fields.push(object.address);
   if(texts)fields.push(object.note,needle?visibleNote(object):"",gpx.filename,object.gpxFilename,object.gpxName);
   if(needle&&!fields.some(v=>text(v).includes(needle)))continue;
   // Leaflet marker ownership is keyed by ID: count each displayed marker once.
   const key=type+":"+String(object.id);
   if(seen.has(key))continue;
   seen.add(key);
   hits.push({type,id:object.id,object});
  }
  return hits;
 }
 // v295: object scope and AND-combined property filters. Empty query is allowed.
 function searchExpanded(project,{query="",kind="all",track=false,link=false,note=false,
   includeHidden=false,tagIds=[],tagOperator="and"}={}){
  if(!TYPES.includes(kind))throw new TypeError("Unknown object search type");
  const needle=text(String(query).trim());
  if(!needle&&!track&&!link&&!note&&!tagIds.length)return [];
  const hits=[];
  for(const hit of candidates(project,{includeHidden,tagIds,tagOperator})){
    const {type,object}=hit;
    const gpx=object.gpxAttachment||{};
    const hasTrack=Boolean(object.kind==="track"||gpx.chains?.length||object.gpxKey||object.gpxTrackId||
       object.gpxFileId||object.gpxRef);
    const hasNote=Boolean(text(object.note).trim());
    if(!(kind==="all"||kind==="all-name"||kind===type&&object.kind!=="track"||kind==="tracks"&&object.kind==="track"||kind==="areas"&&type==="lakes"||
      kind==="texts"&&hasNote))continue;
    if(track&&!hasTrack||link&&!links.hasLinks(object)||note&&!hasNote)continue;
    const day=dateKey(object.createdAt);
    const fields=[object.name,object.createdAt,day,
      day?day.slice(8,10)+"."+day.slice(5,7)+"."+day.slice(0,4):""];
    // All-object modes explicitly distinguish name-only from name + note.
    if(type==="pins"&&kind!=="all-name"&&kind!=="texts")fields.push(object.address);
    if(kind!=="all-name")fields.push(object.note,needle?visibleNote(object):"");
    if(needle&&!fields.some(v=>text(v).includes(needle)))continue;
    hits.push(hit);
  }
  return hits;
 }
 function* candidates(project,{includeHidden,tagIds,tagOperator,respectLayerObjectFilter=true}){
  const layers=new Map((project?.layers||[]).map(layer=>[layer.id,layer]));
  const {showsObject,objectKind}=filter();
  const seen=new Set();
  for(const collection of ["pins","areas","rivers"]){
   for(const object of project?.[collection]||[]){
    if(!object?.id)continue;
    // Identity is resolved BEFORE applying filters. Otherwise a stale
    // duplicate record can resurrect a pin whose authoritative first
    // record was edited to no longer match the active search.
    const key=collection+":"+String(object.id);
    if(seen.has(key))continue;
    seen.add(key);
    const layer=layers.get(object.layerId);
    if(!includeHidden&&layer?.visible!==true)continue;
    const type=collection==="areas"?(object.kind==="lake"?"lakes":"areas"):collection;
    if(respectLayerObjectFilter&&!showsObject(layer,objectKind(type,object)))continue;
    if(tagIds.length&&!tags().matches(object,tagIds,tagOperator))continue;
    yield {type,id:object.id,object};
   }
  }
 }
 function guidedGroups(project,{query="",tagIds=[],includeHidden=true,distance=()=>0}={}){
  const needle=text(query).trim();
  const groups={pins:[],areas:[],lakes:[],rivers:[],tracks:[],notes:[]};
  const available=new Set(),tagMatches=new Set(),all=[];
  const selected=new Set(tagIds);
  const catalog=new Map(tags().list(project,"",{count:false}).map(tag=>[tag.id,tag]));
  for(const tag of catalog.values()){
   if(!selected.has(tag.id)&&(!needle||text(tag.name).includes(needle)))tagMatches.add(tag.id);
  }
  for(const hit of candidates(project,{includeHidden,tagIds,tagOperator:"and",respectLayerObjectFilter:false})){
   const {object,type}=hit;
   const name=needle?text(object.name).includes(needle):selected.size>0;
   const address=Boolean(needle&&type==="pins"&&text(object.address).includes(needle));
   const day=needle&&dateKey(object.createdAt);
   const date=Boolean(day&&[text(object.createdAt),day,day.slice(8,10)+"."+day.slice(5,7)+"."+day.slice(0,4)]
    .some(field=>field.includes(needle)));
   const noteText=needle?visibleNote(object):"";
   const note=Boolean(needle&&(text(noteText).includes(needle)||text(object.note).includes(needle)));
   const tagged=object.tagIds?.some(id=>tagMatches.has(id));
   for(const id of object.tagIds||[])if(tagMatches.has(id))available.add(id);
   if(name||address||date)groups[object.kind==="track"?"tracks":type].push({
    ...hit,match:name?"name":address?"address":"date"
   });
   if(note)groups.notes.push({...hit,match:"note",noteText:text(noteText).includes(needle)?noteText:object.note});
   if(name||address||date||note||needle&&tagged)all.push(hit);
  }
  const distances=new Map(all.map(hit=>[hit.object,distance(hit)]));
  const order=(a,b)=>(distances.get(a.object)??Infinity)-(distances.get(b.object)??Infinity);
  for(const group of Object.values(groups))group.sort(order);
  all.sort(order);
  return {groups,all,tags:[...catalog.values()].filter(tag=>available.has(tag.id))};
 }
 function matchNavigationPins(pins,query){
  const terms=text(query).trim().split(/\s+/);
  return pins.filter(pin=>{
   const fields=[pin.name,pin.address,pin.note,visibleNote(pin)].map(text);
   return terms.every(term=>fields.some(field=>field.includes(term)));
  });
 }
 const api=Object.freeze({matchNavigationPins,search,searchExpanded,guidedGroups,dateKey,calendarDay,TYPES});
 root.Pin2MapObjectSearch=api;
 if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
