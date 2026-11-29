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

 function assignGuides(legs,flags,{precise=false}={}){
  const assigned=legs.map(()=>[]);
  for(const flag of flags){
   if(!Number.isFinite(flag?.lat)||!Number.isFinite(flag?.lng))continue;
   const exact=precise&&flag.precise===true;
   const radius=exact?20:validRadius(flag.radiusMeters)?flag.radiusMeters:DEFAULT_RADIUS;
   let best,index;
   for(let i=0;i<legs.length;i++){
    const match=locate(legs[i].geometry,flag);
    if(!best||match.meters<best.meters){best=match;index=i;}
   }
   if(Number.isFinite(best?.meters))assigned[index].push({flag,radius,exact,...best});
  }
  return assigned;
 }

 function candidates(guides){
  const unsatisfied=guides.filter(guide=>guide.meters>guide.radius);
  if(!unsatisfied.length)return [];
  const selected=unsatisfied.sort((a,b)=>a.meters-b.meters).slice(0,MAX_SHAPE_POINTS)
   .sort((a,b)=>a.position-b.position);
  // Probe on each side of the flag, inside its area. A candidate may pass
  // anywhere inside the area and can be rejected without changing the route.
  return [.55,-.55].map(offset=>selected.map(({flag,radius,meters,east,north,exact})=>exact?{lat:flag.lat,lng:flag.lng}:({
   lat:Math.max(-89.999,Math.min(89.999,flag.lat+offset*radius*north/meters/METERS_PER_DEGREE)),
   lng:wrap(flag.lng+offset*radius*east/meters/longitudeScale(flag.lat))
  }))).filter((points,index,list)=>index===0||JSON.stringify(points)!==JSON.stringify(list[0]));
 }

 function selectLeg(baseline,alternatives,guides){
  let best=baseline;
  const penalty=meters=>meters.reduce((sum,meters,index)=>sum+Math.max(0,meters-guides[index].radius),0);
  const initial=penalty(guides.map(guide=>guide.exact?0:guide.meters));
  let bestPenalty=initial;
  const exactMisses=distances=>distances.filter((distance,index)=>guides[index].exact&&distance>guides[index].radius).length;
  let bestExact=exactMisses(guides.map(guide=>guide.meters));
  for(const option of alternatives){
   const misses=guides.map(guide=>locate(option.geometry,guide.flag).meters);
   const followsExact=guides.some((guide,index)=>guide.exact&&guide.meters>guide.radius&&misses[index]<=guide.radius);
   if(!followsExact&&(option.durationSeconds>baseline.durationSeconds*2+600||
      option.distanceMeters>baseline.distanceMeters*2+10000))continue;
   if(misses.some((meters,index)=>guides[index].meters<=guides[index].radius&&meters>guides[index].radius))continue;
   const exact=exactMisses(misses);
   const remaining=penalty(misses.map((meters,index)=>guides[index].exact?0:meters));
   if(exact<bestExact||exact===bestExact&&(remaining<bestPenalty||
     remaining===bestPenalty&&best!==baseline&&option.durationSeconds<best.durationSeconds)){
    best=option;bestPenalty=remaining;bestExact=exact;
   }
  }
  return best;
 }

 const api=Object.freeze({DEFAULT_RADIUS,validRadius,radiusForScale,assignGuides,candidates,selectLeg});
 root.Pin2MapRouteGuideCorridor=api;
 if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
