"use strict";
/* Geographic preferences stay separate from the itinerary. Coordinates in
 * provider geometry are [longitude, latitude]; projected offsets are meters. */
(function(root){
 const DEFAULT_RADIUS=10000,MIN_RADIUS=350,MAX_RADIUS=80000;
 const METERS_PER_DEGREE=111195, MAX_SHAPE_POINTS=8;
 const validRadius=value=>Number.isFinite(value)&&value>=MIN_RADIUS&&value<=MAX_RADIUS;
 const radiusForScale=meters=>Number.isFinite(meters)?Math.max(MIN_RADIUS,Math.min(MAX_RADIUS,meters)):DEFAULT_RADIUS;
 const wrap=degrees=>((degrees+180)%360+360)%360-180;
 const longitudeScale=lat=>METERS_PER_DEGREE*Math.max(.002,Math.cos(lat*Math.PI/180));

 function locate(geometry,flag){
  const coords=geometry?.coordinates||[];
  const scale=longitudeScale(flag.lat);
  let nearest={meters:Infinity};
  for(let i=1;i<coords.length;i++){
   const [lng,lat]=coords[i-1], [nextLng,nextLat]=coords[i];
   const deltaLng=wrap(nextLng-lng);
   const x=(wrap(lng+deltaLng/2-flag.lng)-deltaLng/2)*scale;
   const y=(lat-flag.lat)*METERS_PER_DEGREE;
   const dx=deltaLng*scale, dy=(nextLat-lat)*METERS_PER_DEGREE;
   const fraction=Math.max(0,Math.min(1,-(x*dx+y*dy)/(dx*dx+dy*dy||1)));
   const east=x+fraction*dx,north=y+fraction*dy,meters=Math.hypot(east,north);
   if(meters<nearest.meters)nearest={meters,east,north,position:i-1+fraction,dx,dy};
  }
  return nearest;
 }

 function assignGuides(legs,flags,{preferNearby=false}={}){
  const assigned=legs.map(()=>[]);
  for(const flag of flags){
   if(!Number.isFinite(flag?.lat)||!Number.isFinite(flag?.lng))continue;
   const area=validRadius(flag.radiusMeters)?flag.radiusMeters:DEFAULT_RADIUS;
   const radius=preferNearby?Math.min(area,Math.max(1500,area/4)):area;
   let best,index;
   for(let i=0;i<legs.length;i++){
    const match=locate(legs[i].geometry,flag);
    if(!best||match.meters<best.meters){best=match;index=i;}
   }
   if(Number.isFinite(best?.meters))assigned[index].push({flag,radius,...best});
  }
  return assigned;
 }

 function candidates(guides,{alternate=false}={}){
  const selected=guides.filter(guide=>guide.meters>guide.radius)
   .sort((a,b)=>b.meters-a.meters).slice(0,MAX_SHAPE_POINTS/2)
   .sort((a,b)=>a.position-b.position);
  if(!selected.length)return [];
  return (alternate?[[0,-Math.PI/4],[.2,Math.PI/4]]:[[.12,Math.PI/4],[0,0]]).map(([lateral,angle])=>selected.flatMap(
   ({flag,radius,meters,east,north,dx,dy})=>{
    // Align the passage with travel on the existing route, even if the
    // projection falls on a bend near the edge of the area.
    const direction=Math.sign(dx*north-dy*east)||1;
    const tangentEast=direction*(north*Math.cos(angle)+east*Math.sin(angle));
    const tangentNorth=direction*(north*Math.sin(angle)-east*Math.cos(angle));
    return [-.33,.36].map(offset=>({
     lat:Math.max(-89.999,Math.min(89.999,flag.lat+
      radius*(lateral*north+offset*tangentNorth)/meters/METERS_PER_DEGREE)),
     lng:wrap(flag.lng+
      radius*(lateral*east+offset*tangentEast)/meters/longitudeScale(flag.lat))
    }));
   }));
 }

 function pointKey([lng,lat]){
  return lng.toFixed(5)+","+lat.toFixed(5);
 }

 function lineLength(coords){
  let meters=0;
  for(let i=1;i<coords.length;i++){
   const [lng,lat]=coords[i-1],[nextLng,nextLat]=coords[i];
   meters+=Math.hypot(wrap(nextLng-lng)*longitudeScale((lat+nextLat)/2),
    (nextLat-lat)*METERS_PER_DEGREE);
  }
  return meters;
 }

 function passageAnchors(route,guides){
  const coordinates=route.geometry.coordinates;
  return guides.filter(guide=>guide.meters>guide.radius)
   .map(guide=>({guide,match:locate(route.geometry,guide.flag)}))
   .filter(({guide,match})=>match.meters<=guide.radius)
   .sort((a,b)=>a.match.position-b.match.position)
   .slice(0,MAX_SHAPE_POINTS/2).flatMap(({guide,match})=>{
   // Give the router room to undo local deviations introduced by the
   // exploratory points. Near a hard endpoint, keep the closer road point
   // if there is insufficient road for the wider approach or exit.
   const roadPoint=(index,direction,gap)=>{
    let remaining=gap;
    while(index+direction>=0&&index+direction<coordinates.length){
     const current=coordinates[index],next=coordinates[index+direction];
     const length=lineLength([current,next]);
     if(length>=remaining){
      const fraction=remaining/length;
      return {lng:wrap(current[0]+wrap(next[0]-current[0])*fraction),
       lat:current[1]+(next[1]-current[1])*fraction};
     }
     remaining-=length;
     index+=direction;
    }
   };
   const start=Math.floor(match.position),end=Math.ceil(match.position);
   const entry=roadPoint(start,-1,2*guide.radius)||roadPoint(start,-1,guide.radius);
   const exit=roadPoint(end,1,2*guide.radius)||roadPoint(end,1,guide.radius);
   return entry&&exit?[entry,exit]:[];
  });
 }

 function changesNearFlag(baseline,option,guide){
  const original=baseline.geometry.coordinates;
  const proposed=option.geometry.coordinates;
  const shared=new Map(original.map((point,index)=>[pointKey(point),index]));
  const change=locate(option.geometry,guide.flag).position;
  let before=Math.floor(change),after=Math.ceil(change);
  while(before>0&&!shared.has(pointKey(proposed[before])))before--;
  while(after<proposed.length-1&&!shared.has(pointKey(proposed[after])))after++;
  const start=shared.get(pointKey(proposed[before]))??0;
  const end=shared.get(pointKey(proposed[after]))??original.length-1;
  if(end<=start)return false;
  const previousLength=lineLength(original.slice(start,end+1));
  const newLength=lineLength(proposed.slice(before,after+1));
  // A through route must replace a meaningful stretch of the baseline.
  // A small departure and return near the same junction is an excursion.
  const normalSecondsPerMeter=baseline.durationSeconds/Math.max(1,baseline.distanceMeters);
  return previousLength>=guide.meters&&
   newLength-previousLength<=Math.max(guide.radius,previousLength*.5)&&
   option.durationSeconds-baseline.durationSeconds<=300+previousLength*normalSecondsPerMeter*.65;
 }

 function repeatedPoints(geometry){
  const visited=new Set(),repeated=new Set();
  let previous;
  for(const [lng,lat] of geometry?.coordinates||[]){
   const point=pointKey([lng,lat]);
   if(point===previous)continue;
   if(visited.has(point))repeated.add(point);
   visited.add(point);
   previous=point;
  }
  return repeated;
 }
 function selectLeg(baseline,alternatives,guides){
  let best=baseline;
  const initial=guides.filter(guide=>guide.meters<=guide.radius).length;
  let bestCount=initial;
  const baselineRepeats=repeatedPoints(baseline.geometry);
  for(const option of alternatives){
   const covered=guides.map(guide=>locate(option.geometry,guide.flag).meters<=guide.radius);
   if(guides.some((guide,index)=>guide.meters<=guide.radius&&!covered[index]))continue;
   const improved=guides.filter((guide,index)=>guide.meters>guide.radius&&covered[index]);
   const count=initial+improved.length;
   if(count<=initial||count<bestCount||(count===bestCount&&option.durationSeconds>=best.durationSeconds))continue;
   if([...repeatedPoints(option.geometry)].some(point=>!baselineRepeats.has(point)))continue;
   if(improved.some(guide=>!changesNearFlag(baseline,option,guide)))continue;
   best=option;
   bestCount=count;
  }
  return best;
 }

 const api=Object.freeze({DEFAULT_RADIUS,validRadius,radiusForScale,assignGuides,candidates,passageAnchors,selectLeg});
 root.Pin2MapRouteGuideCorridor=api;
 if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
