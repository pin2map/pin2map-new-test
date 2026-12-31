"use strict";
/* Project-owned area, lake and river objects: no map, DOM or storage APIs.
 * GeoJSON polygons preserve [longitude, latitude]; river chains preserve
 * the predecessor's [latitude, longitude] point convention.
 */
(function(root){
  const notes=root.Pin2MapNoteLinks||(typeof module!=="undefined"?require("./note-links.js"):null);
  function isPolygon(geometry){
    return !!geometry&&["Polygon","MultiPolygon"].includes(geometry.type)&&
      Array.isArray(geometry.coordinates)&&geometry.coordinates.length>0;
  }
  function validateChains(chains){
    return Array.isArray(chains)&&chains.length>0&&chains.every(chain=>
      Array.isArray(chain)&&chain.length>=2&&chain.every(p=>
        Array.isArray(p)&&p.length>=2&&Number.isFinite(p[0])&&Number.isFinite(p[1])&&
        Math.abs(p[0])<=90&&Math.abs(p[1])<=180));
  }
  function ensure(state){
    if(!Array.isArray(state.areas))state.areas=[];
    if(!Array.isArray(state.rivers))state.rivers=[];
    return state;
  }
  function createArea(state,{id,name,geometry,kind="area",categoryId,note="",color=null,createdAt=""},privateLayerId="private"){
    if(!["area","lake"].includes(kind)||!isPolygon(geometry))throw new TypeError("Valid area polygon required");
    if(!id||!String(name||"").trim())throw new TypeError("Area id and name required");
    ensure(state);
    if(state.areas.some(a=>a.id===id))throw new Error("Duplicate area id");
    const area={id:String(id),name:String(name).trim().slice(0,120),kind,layerId:privateLayerId,
      geometry,note:String(note)};
    if(color!==null){if(!/^#[0-9A-F]{6}$/i.test(color))throw new RangeError("Invalid object color");area.color=color.toUpperCase();}
    if(createdAt){area.createdAt=String(createdAt);area.updatedAt=String(createdAt);}
    if(categoryId)area.categoryId=categoryId;
    state.areas.push(area);return area;
  }
  function validateTrack(item){
    const validMetadata=sample=>sample&&typeof sample==="object"&&!Array.isArray(sample)&&
      (sample.ele===undefined||Number.isFinite(sample.ele))&&
      (sample.time===undefined||typeof sample.time==="string"&&Number.isFinite(Date.parse(sample.time)));
    const waypoints=item.waypoints;
    if(waypoints!==undefined&&(!Array.isArray(waypoints)||waypoints.some(point=>
      !validMetadata(point)||!Number.isFinite(point.lat)||Math.abs(point.lat)>90||
      !Number.isFinite(point.lng)||Math.abs(point.lng)>180||
      ["name","description"].some(key=>point[key]!==undefined&&typeof point[key]!=="string"))))return false;
    if(item.trackSamples!==undefined&&(!Array.isArray(item.trackSamples)||!Array.isArray(item.chains)||
      item.trackSamples.length!==item.chains.length||item.trackSamples.some((chain,i)=>
        !Array.isArray(chain)||chain.length!==item.chains[i]?.length||!chain.every(validMetadata))))return false;
    return item.kind==="track"&&validateChains(item.chains)&&Array.isArray(item.trackGaps)&&
      item.trackGaps.every((index,position)=>Number.isInteger(index)&&index>=0&&index<item.chains.length&&
        item.chains[index].length===2&&(position===0||index>item.trackGaps[position-1]));
  }
  function createTrack(state,item,layerId){
    if(!validateTrack(item))throw new TypeError("Ungültige Track-Geometrie.");
    const track=createRiver(state,item,layerId);
    track.kind="track";
    track.trackGaps=[...item.trackGaps];
    if(item.waypoints)track.waypoints=structuredClone(item.waypoints);
    if(item.trackSamples)track.trackSamples=structuredClone(item.trackSamples);
    if(item.trackElevationLine)track.trackElevationLine={...item.trackElevationLine};
    if(item.tagIds?.length)track.tagIds=[...item.tagIds];
    if(item.noteLinks||item.noteImages)notes.updateNote(track,item);
    return track;
  }
  function createRiver(state,{id,name,chains,note="",color=null,createdAt=""},privateLayerId="private"){
    if(!validateChains(chains)||!id||!String(name||"").trim())
      throw new TypeError("Valid named river line required");
    ensure(state);
    if(state.rivers.some(r=>r.id===id))throw new Error("Duplicate river id");
    const river={id:String(id),name:String(name).trim().slice(0,120),layerId:privateLayerId,
      chains,note:String(note)};
    if(color!==null){if(!/^#[0-9A-F]{6}$/i.test(color))throw new RangeError("Invalid object color");river.color=color.toUpperCase();}
    if(createdAt){river.createdAt=String(createdAt);river.updatedAt=String(createdAt);}
    state.rivers.push(river);return river;
  }
  function change(state,type,id,patch,{updatedAt=""}={}){
    ensure(state);
    const collection=type==="river"?state.rivers:state.areas;
    const item=collection.find(x=>x.id===id);
    if(!item)return null;
    if(Object.hasOwn(patch,"noteImages")&&!Object.hasOwn(patch,"note"))notes.updateNote(item,patch);
    for(const key of ["name","note","layerId","color"]){
      if(Object.hasOwn(patch,key)){
        if(key==="layerId"&&!state.layers.some(l=>l.id===patch.layerId))throw new Error("Unknown layer");
        if(key==="color"){
          if(patch.color!==null&&!/^#[0-9A-F]{6}$/i.test(patch.color||""))throw new RangeError("Invalid object color");
          if(patch.color===null)delete item.color;
          else item.color=patch.color.toUpperCase();
        }else if(key==="note")notes.updateNote(item,patch);
        else item[key]=key==="name"?String(patch[key]).trim().slice(0,120):String(patch[key]||"");
      }
    }
    if(updatedAt&&Object.keys(patch).some(key=>["name","note","layerId","color"].includes(key)))item.updatedAt=String(updatedAt);
    return item;
  }
  function remove(state,type,id){
    ensure(state);
    const collection=type==="river"?state.rivers:state.areas;
    const i=collection.findIndex(x=>x.id===id);
    if(i<0)return false;
    collection.splice(i,1);return true;
  }
  const api=Object.freeze({isPolygon,validateChains,validateTrack,ensure,createArea,createRiver,createTrack,change,remove});
  root.Pin2MapProjectFeatures=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
