"use strict";
/* Sync-ready project favorites: only data, no DOM, map, or storage APIs.
 * Stable layer IDs preserve intent across synced devices; unknown/new IDs
 * remain untouched when a favorite is applied. */
(function(root){
  const basemaps=root.Pin2MapBasemaps||(typeof require==="function"?require("../domain/basemaps.js"):null);
  const CAPACITY=100;
  const ACTIVE_CAPACITY=100; // Product limit; original array order remains stable.
  const letter=index=>String.fromCharCode(65+index);
  function capture(view,layers,date,name="",basemap="street"){
    const lat=Number(view?.center?.lat),lng=Number(view?.center?.lng),zoom=Number(view?.zoom);
    if(!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lng)||Math.abs(lng)>180||
      !Number.isFinite(zoom))throw new RangeError("Invalid favorite viewport");
    return {
      viewport:{center:{lat,lng},zoom},
      layers:(layers||[]).filter(l=>typeof l?.id==="string").map(l=>({id:l.id,visible:!!l.visible})),
      savedAt:String(date),
      name:String(name||"").trim().slice(0,120),
      basemap:basemaps.normalize(basemap)
    };
  }
  function list(project){
    if(!Array.isArray(project.favorites))project.favorites=[];
    // Do not silently truncate older projects with more than 100 favorites.
    // The new limit applies to additions only, not existing user data.
    return project.favorites;
  }
  function items(project){return list(project).map((entry,index)=>({...entry,letter:letter(index)}));}
  const pinInfoFields=["pinInfoMode","pinInfoLastMode","pinInfoDailyPeriod","pinInfoPrecipitationPeriod","pinInfoSunPeriod"];
  function displaySnapshot(project){
    const labelTypes=Object.fromEntries(Object.entries(project.labelTypes||{})
      .filter(([,value])=>typeof value==="boolean"));
    const pinInfo=Object.fromEntries(pinInfoFields.filter(key=>typeof project[key]==="string")
      .map(key=>[key,project[key]]));
    return {labelsVisible:project.labelsVisible!==false,labelTypes,...pinInfo};
  }
  function append(project,view,layers,date,name="",basemap="street"){
    const values=list(project);
    if(values.length>=ACTIVE_CAPACITY)return null;
    const record=capture(view,layers,date,name,basemap);
    values.push({...record,display:displaySnapshot(project)});
    return letter(values.length-1);
  }
  function replace(project,index,view,layers,date,name="",basemap="street"){
    const values=list(project);
    if(!Number.isInteger(index)||index<0||index>=values.length)return false;
    const id=values[index].id;
    values[index]={...capture(view,layers,date,name,basemap),display:displaySnapshot(project),...(id?{id}:{})};
    return true;
  }
  function rename(project,index,name){
    const record=list(project)[index];
    if(!record||typeof name!=="string"||!name.trim())return false;
    record.name=name.trim().slice(0,120);
    return true;
  }
  function remove(project,index){
    const values=list(project);
    if(!Number.isInteger(index)||index<0||index>=values.length)return false;
    values.splice(index,1);return true;
  }
  function removeAll(project){
    const values=list(project);
    if(!values.length)return false;
    values.splice(0,values.length);
    return true;
  }
  function apply(project,index){
    const item=list(project)[index];
    if(!item)return null;
    const remembered=new Map((item.layers||[]).filter(l=>l&&typeof l.id==="string")
      .map(l=>[l.id,!!l.visible]));
    for(const layer of project.layers||[]){
      if(remembered.has(layer.id))layer.visible=remembered.get(layer.id);
    }
    const display=item.display;
    if(display){
      if(typeof display.labelsVisible==="boolean")project.labelsVisible=display.labelsVisible;
      if(display.labelTypes&&typeof display.labelTypes==="object"&&!Array.isArray(display.labelTypes)){
        project.labelTypes=Object.fromEntries(Object.entries(display.labelTypes)
          .filter(([,value])=>typeof value==="boolean"));
      }
      for(const key of pinInfoFields)if(typeof display[key]==="string")project[key]=display[key];
    }
    // A layer created later is intentionally left in its current visibility.
    return item.viewport;
  }
  function reorder(project,fromIndex,toIndex){
    const values=list(project);
    if(!Number.isInteger(fromIndex)||!Number.isInteger(toIndex)||
       fromIndex<0||toIndex<0||fromIndex>=values.length||toIndex>=values.length||
       fromIndex===toIndex)return false;
    const [favorite]=values.splice(fromIndex,1);
    values.splice(toIndex,0,favorite);
    return true;
  }
  const api=Object.freeze({CAPACITY,ACTIVE_CAPACITY,letter,capture,list,items,append,replace,rename,remove,removeAll,apply,reorder});
  root.Pin2MapMapFavorites=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
