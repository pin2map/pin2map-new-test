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
   if(meters<nearest.meters)nearest={meters,east,north,position:i-1+fraction};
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

 function candidates(guides,{along=false}={}){
  const unsatisfied=guides.filter(guide=>guide.meters>guide.radius);
  if(!unsatisfied.length)return [];
  const selected=unsatisfied.sort((a,b)=>a.meters-b.meters).slice(0,MAX_SHAPE_POINTS)
   .sort((a,b)=>a.position-b.position);
  // Prefer the near and far sides first. A second pass tries through roads
  // along the corridor when these points snap to side roads or dead ends.
  return (along?[.35,-.35]:[.55,-.55]).map(offset=>selected.map(({flag,radius,meters,east,north})=>({
   lat:Math.max(-89.999,Math.min(89.999,flag.lat+offset*radius*(along?east:north)/meters/METERS_PER_DEGREE)),
   lng:wrap(flag.lng+offset*radius*(along?-north:east)/meters/longitudeScale(flag.lat))
  })));
 }

 function repeatedPoints(geometry){
  const visited=new Set(),repeated=new Set();
  let previous;
  for(const [lng,lat] of geometry?.coordinates||[]){
   const point=lng.toFixed(5)+","+lat.toFixed(5);
   if(point===previous)continue;
   if(visited.has(point))repeated.add(point);
   visited.add(point);
   previous=point;
  }
  return repeated;
 }
 function selectLeg(baseline,alternatives,guides){
  let best=baseline;
  const penalty=meters=>meters.reduce((sum,meters,index)=>sum+Math.max(0,meters-guides[index].radius),0);
  const initial=penalty(guides.map(guide=>guide.meters));
  if(initial===0)return baseline;
  let bestPenalty=initial;
  const baselineRepeats=repeatedPoints(baseline.geometry);
  for(const option of alternatives){
   if(option.durationSeconds>baseline.durationSeconds*2+600||
      option.distanceMeters>baseline.distanceMeters*2+10000)continue;
   const misses=guides.map(guide=>locate(option.geometry,guide.flag).meters);
   if(misses.some((meters,index)=>guides[index].meters<=guides[index].radius&&meters>guides[index].radius))continue;
   const remaining=penalty(misses);
   if(remaining<bestPenalty||(remaining===bestPenalty&&remaining<initial&&option.durationSeconds<best.durationSeconds)){
    if([...repeatedPoints(option.geometry)].some(point=>!baselineRepeats.has(point)))continue;
    best=option;bestPenalty=remaining;
   }
  }
  return best;
 }

 const api=Object.freeze({DEFAULT_RADIUS,validRadius,radiusForScale,assignGuides,candidates,selectLeg});
 root.Pin2MapRouteGuideCorridor=api;
 if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
