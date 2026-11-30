"use strict";
(function(root){
 const {jsonOrThrow,decodePolyline6}=root.Pin2MapCarRouting||
  (typeof module!=="undefined"?require("./car-routing-provider.js"):{});
 const {distance:groundDistanceMeters}=root.Pin2MapActiveCarRoute||
  (typeof module!=="undefined"?require("../../domain/active-car-route.js"):{});
 const {assignGuides}=root.Pin2MapRouteGuideCorridor||
  (typeof module!=="undefined"?require("../../domain/route-guide-corridor.js"):{});
 const {walking,paddedTransfer}=root.Pin2MapTransitJourney||
  (typeof module!=="undefined"?require("../../domain/transit-journey.js"):{});
 function serviceName(leg){
  return leg.displayName||leg.tripShortName||leg.routeShortName||leg.routeLongName||null;
 }
 const location=point=>point.stopId||point.lat+","+point.lng;
 const coordinate=place=>[place?.lon,place?.lat];
 function geometry(leg){
  const shape=leg.legGeometry;
  if(!shape?.points||![6,7].includes(shape.precision??6))return null;
  try{
   const coordinates=decodePolyline6(shape.points,shape.precision??6);
   return {type:"LineString",coordinates};
  }catch{return null;}
 }
 const validPoint=point=>point?.length===2&&point.every(Number.isFinite);
 const meters=(a,b)=>groundDistanceMeters(...[a,b].map(([lng,lat])=>({lat,lng})));
 const rail=mode=>["RAIL","SUBURBAN","REGIONAL_RAIL","REGIONAL_FAST_RAIL","LONG_DISTANCE","HIGHSPEED_RAIL","NIGHT_RAIL","SUBWAY"].includes(mode);
 function sparseRail(coordinates){
  const lengths=coordinates.slice(1).map((point,index)=>meters(coordinates[index],point));
  const longest=Math.max(...lengths),total=lengths.reduce((sum,length)=>sum+length,0);
  return longest>2500&&longest>=.65*total||longest>4500&&total/lengths.length>1600;
 }
 const stationName=stop=>String(stop?.name||"").normalize("NFKC").toLowerCase()
  .replace(/\([^)]*\)/g," ").replace(/[^\p{L}\p{N}]+/gu," ").replace(/\b(?:bahnhof|hbf)\b/g,"")
  .replace(/\s+/g," ").trim();
 function matchesObservedPath(geometry,leg,alternate){
  const points=leg.geometry?.coordinates||[];
  const step=Math.max(1,Math.floor(points.length/8));
  const samples=points.filter((_,index)=>index%step===0);
  const knownStops=(leg.intermediateStops||[]).filter(stop=>validPoint(coordinate(stop)));
  const match=coordinates=>assignGuides([{geometry}],coordinates.map(([lng,lat])=>({lng,lat})))[0];
  const stations=match(knownStops.map(coordinate)).map((item,index)=>{
   // A bad coordinate can create the same spike as a bad shape. When the
   // remaining track is corroborated, look for a same-named stop on it.
   if(item.meters<=250||!samples.length||!leg.geometryGaps?.length)return item;
   const bad=knownStops[index],name=stationName(bad);
   const nearbyStops=(alternate.intermediateStops||[]).filter(stop=>name&&stationName(stop)===name&&
    validPoint(coordinate(stop))&&meters(coordinate(bad),coordinate(stop))<=4000);
   return match(nearbyStops.map(coordinate)).find(stop=>stop.meters<=250)||item;
  });
  return (samples.length>0||knownStops.length>0)&&match(samples).every(item=>item.meters<=350)&&
   stations.every((item,index)=>item.meters<=250&&(!index||item.position>=stations[index-1].position));
 }
 function tripSegment(source,from,to){
  if(!validPoint(from)||!validPoint(to))return null;
  const [start,end]=assignGuides([{geometry:source}],[from,to].map(([lng,lat])=>({lng,lat})))[0];
  if(start.meters>250||end.meters>250||end.position<=start.position)return null;
  const coordinates=source.coordinates;
  const at=position=>{
   const index=Math.floor(position),point=coordinates[index],next=coordinates[index+1];
   return position===index?point:point.map((v,i)=>v+(next[i]-v)*(position-index));
  };
  return [at(start.position),...coordinates.slice(Math.floor(start.position)+1,Math.ceil(end.position)),
   at(end.position)];
 }
 function repairBoundaryGap(leg,source){
  const path=leg.geometry?.coordinates;
  if(!path||leg.geometryGaps?.length!==1)return null;
  const [a,b]=leg.geometryGaps[0];
  const prefix=meters(b,path[0])<2,suffix=meters(a,path.at(-1))<2;
  if(!prefix&&!suffix)return null;
  const bridge=tripSegment(source.geometry,a,b);
  if(!bridge||sparseRail(bridge))return null;
  const length=bridge.slice(1).reduce((sum,point,index)=>sum+meters(bridge[index],point),0);
  if(length>meters(a,b)*1.5+300)return null;
  const coordinates=prefix?[...bridge,...path]:[...path,...bridge];
  const geometry={type:"LineString",coordinates};
  return matchesObservedPath(geometry,leg,source)?{geometry,geometryGaps:[]}:null;
 }
 function displayGeometry(leg,shape){
  if(walking(leg.mode))return {geometry:shape,geometryGaps:[]};
  const from=coordinate(leg.from),to=coordinate(leg.to);
  if(!shape)return {geometry:null,geometryGaps:[from,to].every(validPoint)?[[from,to]]:[]};
  let coordinates=shape.coordinates;
  const gaps=[];
  // Coarse rail shapes can begin with a detached sharp spike followed by a
  // multi-kilometre chord. Keep the remaining trace and show the gap as such.
  if(rail(leg.mode)&&sparseRail(coordinates)&&coordinates.length<3){
   const endpoints=[from,to].every(validPoint)?[from,to]:[coordinates[0],coordinates.at(-1)];
   return {geometry:null,geometryGaps:[endpoints]};
  }
  if(rail(leg.mode)&&coordinates.length>=3){
   const [a,b,c]=coordinates;
   const first=meters(a,b),next=meters(b,c),direct=meters(a,c);
   if(first>350&&next>2500&&direct*direct<first*first+next*next){
    gaps.push([a,c]);coordinates=coordinates.slice(2);
   }
  }
  for(const pair of [[from,shape.coordinates[0]],[shape.coordinates.at(-1),to]]){
   if(pair.every(validPoint)&&meters(...pair)>150)gaps.push(pair);
  }
  return {geometry:coordinates.length>=2?{...shape,coordinates}:null,geometryGaps:gaps};
 }
 const routedTransferFactor=1.67;
 function normalize(itinerary,transferFactor,additionalTransferTime){
  if(!itinerary?.legs?.length)return null;
  const legs=itinerary.legs.map((leg,index)=>{
   const start=Date.parse(leg.startTime),end=Date.parse(leg.endTime);
   const shape=geometry(leg);
   const points=shape?.coordinates.map(([lng,lat])=>({lat,lng}));
   const distance=points?points.slice(1).reduce((sum,point,i)=>sum+groundDistanceMeters(point,points[i]),0):
    Number.isFinite(leg.distance)&&leg.distance>0?leg.distance:null;
   return {index,mode:leg.mode,...displayGeometry(leg,shape),start,end,durationSeconds:(end-start)/1000,
    distanceMeters:distance??0,measured:distance!==null,tripId:leg.tripId,intermediateStops:leg.intermediateStops,stayOnBoard:leg.interlineWithPreviousLeg,
    walkBaselineMinutes:walking(leg.mode)&&Number.isFinite(leg.duration)?
      Math.max(0,(leg.duration/60-additionalTransferTime)/transferFactor):undefined,
    cancelled:leg.cancelled,from:leg.from,to:leg.to,ferry:leg.mode==="FERRY",
    line:serviceName(leg),headsign:leg.headsign||leg.tripTo?.name,operator:leg.agencyName};
  });
  if(legs.some(leg=>!Number.isFinite(leg.start)||!Number.isFinite(leg.end)||leg.end<leg.start||leg.cancelled))return null;
  const start=Date.parse(itinerary.startTime),end=Date.parse(itinerary.endTime);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<start)return null;
  return {start,end,legs,durationSeconds:(end-start)/1000,transfers:itinerary.transfers,
   distanceMeters:legs.reduce((sum,leg)=>sum+leg.distanceMeters,0)};
 }
 class TransitRoutingProvider{
  constructor({fetchImpl,base="https://api.transitous.org/api/v6/"}){this.fetch=fetchImpl;this.base=base;}
  request(path,params,signal){
   const url=new URL(path,this.base);url.search=new URLSearchParams(params);
   return jsonOrThrow(this.fetch,url.href,{signal,headers:{Accept:"application/json"}});
  }
  async calculate({waypoints,query,via=[],signal}){
   const [from,to]=waypoints;
   const transferFactor=query.itineraryLimit?1:query.moreTransferTime?paddedTransfer.factor:routedTransferFactor;
   const additionalTransferTime=query.moreTransferTime?paddedTransfer.additional:0;
   const plan=accessTime=>this.request("plan",{fromPlace:location(from),toPlace:location(to),
    time:new Date(query.time).toISOString(),arriveBy:String(query.arriveBy),searchWindow:(query.searchMinutes||60)*60,
    maxPreTransitTime:accessTime,maxPostTransitTime:accessTime,
    detailedLegs:true,detailedTransfers:true,directModes:"",
    transitModes:"RAIL,BUS,COACH,TRAM,FERRY,FUNICULAR,AERIAL_LIFT",
    language:"en",useRoutedTransfers:true,transferTimeFactor:transferFactor,
    ...(additionalTransferTime?{additionalTransferTime}:{}),
    ...(query.itineraryLimit?{timetableView:true,numItineraries:query.itineraryLimit,maxItineraries:query.itineraryLimit}:{}),
    ...(via.length?{via:via.join(",")}:{})},signal);
   const read=data=>{
    if(!Array.isArray(data.itineraries))throw new Error("Ungültige Fahrplanauskunft");
    return data.itineraries.map(item=>normalize(item,transferFactor,additionalTransferTime)).filter(Boolean);
   };
   if(query.itineraryLimit)return read(await plan(1800));
   const nearby=read(await plan(900));
   return nearby.length?nearby:read(await plan(1800));
  }
  async completeGeometry(routes,signal,available=routes){
   const trips=new Map();
   const observed=[...new Set(available.flatMap(route=>route.legs))].filter(leg=>
    rail(leg.mode)&&leg.geometry&&!leg.geometryGaps?.length&&!sparseRail(leg.geometry.coordinates));
   const candidate=(leg,source)=>{
    const coordinates=source&&tripSegment(source,coordinate(leg.from),coordinate(leg.to));
    if(!coordinates||sparseRail(coordinates))return null;
    const display=displayGeometry(leg,{...source,coordinates});
    return display.geometry&&!display.geometryGaps.length?display:null;
   };
   const patch=async leg=>{
    if(!rail(leg.mode)||(leg.geometry&&!leg.geometryGaps?.length&&!sparseRail(leg.geometry.coordinates)))return leg;
    if(leg.tripId&&!trips.has(leg.tripId)&&trips.size<6){
     // One bounded lookup per distinct trip in this set of displayed journeys.
     const deadline=AbortSignal.timeout?.(5000);
     const requestSignal=signal&&deadline&&AbortSignal.any?AbortSignal.any([signal,deadline]):signal||deadline;
     trips.set(leg.tripId,this.request("trip",{tripId:leg.tripId,detailedLegs:true},requestSignal)
      .then(detail=>Array.isArray(detail?.legs)?detail.legs:[]).catch(()=>[]));
    }
    for(const part of await trips.get(leg.tripId)||[]){
     if(part.tripId&&part.tripId!==leg.tripId)continue;
     const display=candidate(leg,geometry(part));
     if(display)return {...leg,...display};
    }
    // Reuse provider track data from another offered train only when its
    // oriented corridor also fits the stops and the known part of this leg.
    for(const source of observed){
     const patched=repairBoundaryGap(leg,source);
     if(patched)return {...leg,...patched};
     const display=candidate(leg,source.geometry);
     if(display&&matchesObservedPath(display.geometry,leg,source))return {...leg,...display};
    }
    // A sparse straight line is a fallback, even when Transitous supplied it.
    return leg.geometry&&!leg.geometryGaps?.length&&sparseRail(leg.geometry.coordinates)?
     { ...leg,geometry:null,geometryGaps:[...leg.geometryGaps||[],leg.geometry.coordinates] }:leg;
   };
   return Promise.all(routes.map(async route=>({...route,legs:await Promise.all(route.legs.map(patch))})));
  }
  async stopsNear(flag,radius,signal,modes){
   const lat=radius/111195,lng=lat/Math.max(.1,Math.cos(flag.lat*Math.PI/180));
   const stops=await this.request("map/stops",{min:(flag.lat-lat)+","+(flag.lng-lng),
    max:(flag.lat+lat)+","+(flag.lng+lng),grouped:true,...(modes?{modes}:{})},signal);
   return stops.filter(stop=>stop.stopId&&coordinate(stop).every(Number.isFinite))
    .map(stop=>({stop,distance:groundDistanceMeters(flag,{lat:stop.lat,lng:stop.lon})}))
    .filter(item=>item.distance<=radius)
    .sort((a,b)=>a.distance/(.25+(a.stop.importance||0))-b.distance/(.25+(b.stop.importance||0)))
    .map(item=>item.stop);
  }
  async stopNear(flag,signal){
   return (await this.stopsNear(flag,Math.max(1000,Math.min(25000,flag.radiusMeters||5000)),signal))[0]?.stopId;
  }
  async railAccess(pin,arrival,walk,signal){
   const [stop]=await this.stopsNear(pin,1300,signal,"RAIL");
   if(!stop)return null;
   const point={lat:stop.lat,lng:stop.lon};
   const origin={name:pin.name||"Adresse",lat:pin.lat,lon:pin.lng};
   const route=await walk({waypoints:arrival?[point,pin]:[pin,point],signal});
   if(!route.geometry||route.durationSeconds>1800||route.distanceMeters>2200)return null;
   return {point:{...point,stopId:stop.stopId},leg:{mode:"WALK",from:arrival?stop:origin,to:arrival?origin:stop,
    geometry:route.geometry,measured:true,durationSeconds:route.durationSeconds,distanceMeters:route.distanceMeters}};

  }
 }
 root.Pin2MapTransitRoutingProvider=TransitRoutingProvider;
 if(typeof module!=="undefined"&&module.exports)module.exports=TransitRoutingProvider;
})(typeof window!=="undefined"?window:globalThis);
