"use strict";
/* Fit ALL currently visible project objects after a layer visibility change.
 * Pure traversal and injected renderer port; no Leaflet, DOM or storage. */
(function(root){
 const filter=root.Pin2MapPinFilter||(typeof require==="function"?require("../domain/pin-filter.js"):null);
 function visiblePoints(project,pinFilter,currentFilter,layerId){
  const visible=new Map((project.layers||[]).filter(l=>layerId==null?l.visible:l.id===layerId).map(l=>[l.id,l]));
  const shows=(item,kind)=>visible.has(item.layerId)&&filter.showsObject(visible.get(item.layerId),kind);
  const positions=[],seen=new Set();
  function push(lat,lng){
   const y=Number(lat),x=Number(lng);
   if(!Number.isFinite(y)||!Number.isFinite(x)||
    Math.abs(y)>90||Math.abs(x)>180)return;
   const key=y+","+x;if(seen.has(key))return;
   seen.add(key);positions.push([y,x]);
  }
  const pins=layerId==null?pinFilter.visiblePins(project.pins||[],project.layers||[],currentFilter):
   (project.pins||[]).filter(pin=>shows(pin,"pins"));
  for(const pin of pins)push(pin.lat,pin.lng);
  if(layerId!=null&&positions.length)return positions;
  function visitGeometry(node){
   if(!Array.isArray(node))return;
   if(node.length>=2&&typeof node[0]==="number"&&typeof node[1]==="number"){
    push(node[1],node[0]);return;
   }
   for(const child of node)visitGeometry(child);
  }
  for(const area of project.areas||[])
   if(shows(area,area.kind==="lake"?"waters":"areas")&&["Polygon","MultiPolygon"].includes(area.geometry?.type))
    visitGeometry(area.geometry.coordinates);
  for(const river of project.rivers||[])
   if(shows(river,"waters"))for(const chain of river.chains||[])
    for(const point of chain)if(Array.isArray(point))push(point[0],point[1]);
  return positions;
 }
 function fit({project,pinFilter,currentFilter,mapPort,layerId,padding=[35,35],onFit=()=>{}}){
  const points=visiblePoints(project,pinFilter,currentFilter,layerId);
  if(!points.length)return false;
  if(points.length===1)mapPort.setView({center:{lat:points[0][0],lng:points[0][1]},
    zoom:Math.max(mapPort.getViewport().zoom,13)},{animate:false});
  else mapPort.fitBounds(points,{padding,maxZoom:15,animate:false});
  onFit();return true;
 }
 function distance(hit,center){
  if(!center)return Infinity;
  const {type,object}=hit,layer={id:object.layerId,visible:true};
  const collection=type==="lakes"?"areas":type;
  const points=visiblePoints({layers:[layer],[collection]:[object]},filter);
  if(!points.length)return Infinity;
  const first=points[0];
  let south=first[0],north=south,west=center.lng+((first[1]-center.lng+540)%360)-180,east=west;
  for(const [lat,lng] of points){
   south=Math.min(south,lat);north=Math.max(north,lat);
   const nearby=center.lng+((lng-center.lng+540)%360)-180;
   west=Math.min(west,nearby);east=Math.max(east,nearby);
  }
  return root.Pin2MapPlaceSearch.groundDistanceMeters(center,{lat:(south+north)/2,lon:(west+east)/2});
 }
 const api=Object.freeze({visiblePoints,fit,distance});
 root.Pin2MapFitVisibleProject=api;
 if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
