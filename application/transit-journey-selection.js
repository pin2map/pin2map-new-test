"use strict";
(function(root){
 const railModes=new Set(["RAIL","SUBURBAN","REGIONAL_RAIL","REGIONAL_FAST_RAIL",
  "LONG_DISTANCE","HIGHSPEED_RAIL","NIGHT_RAIL"]);
 const distantModes=new Set(["LONG_DISTANCE","HIGHSPEED_RAIL","NIGHT_RAIL"]);
 const walkModes=new Set(["WALK","TRANSFER","WAIT"]);
 const selectionLimit=3;
 function train(leg){return railModes.has(leg.mode);}
 function longDistance(leg){return distantModes.has(leg.mode)||/^(?:ICE|IC\b|IC\d|ECE|EC\b|FLX)/i.test(leg.line||"");}
 function transitLegs(journey){return journey.legs.filter(leg=>!walkModes.has(leg.mode));}
 function signature(journey){return transitLegs(journey).map(leg=>leg.mode+":"+(leg.line||"")).join("|");}
 function footMeters(journey){return journey.legs.reduce((sum,leg)=>sum+(walkModes.has(leg.mode)&&leg.mode!=="WAIT"?(leg.distanceMeters||0):0),0);}
 function connections(journey){
  const rides=transitLegs(journey),result=[];
  for(let i=1;i<rides.length;i++){
   const incoming=rides[i-1],outgoing=rides[i];
   if(outgoing.stayOnBoard||(incoming.tripId&&incoming.tripId===outgoing.tripId))continue;
   const gap=(outgoing.start-incoming.end)/60000;
   const railToRail=train(incoming)&&train(outgoing);
   const unsafe=(railToRail&&gap<3)||(longDistance(incoming)&&gap<=2);
   const warning=(railToRail&&gap<10)||(longDistance(incoming)&&gap<15);
   const penalty=railToRail?Math.max(0,10-gap)*2:longDistance(incoming)?Math.max(0,15-gap):0;
   result.push({gap,unsafe,warning,penalty});
  }
  return result;
 }
 function choose(journeys,{arriveBy=false}={}){
  if(!journeys.length)return [];
  const valid=journeys.filter(journey=>journey&&Number.isFinite(journey.start)&&Number.isFinite(journey.end)&&journey.legs?.length);
  if(!valid.length)return [];
  const best=arriveBy?Math.max(...valid.map(j=>j.start)):Math.min(...valid.map(j=>j.end));
  const evaluated=valid.map((journey,index)=>{
   const transfers=connections(journey),unsafe=transfers.some(item=>item.unsafe);
   const walk=footMeters(journey),duration=(journey.end-journey.start)/60000;
   const longJourney=duration>=150;
   const temporal=arriveBy?(best-journey.start)/60000:(journey.end-best)/60000;
   const score=temporal+walk*(longJourney?.004:.012)+Math.max(0,transitLegs(journey).length-1)*4+
    transfers.reduce((sum,item)=>sum+item.penalty,0);
   // Do not show an overnight fallback when the search already found an evening arrival.
   const tooLate=temporal>(longJourney?180:90);
   return {journey,index,score,unsafe,tooLate,key:signature(journey)};
  });
  const acceptable=evaluated.filter(item=>!item.unsafe&&!item.tooLate);
  const fallback=evaluated.filter(item=>!item.unsafe&&item.tooLate);
  const selected=[];
  function append(pool){
   while(selected.length<selectionLimit){
    const remaining=pool.filter(item=>!selected.includes(item));
    if(!remaining.length)break;
    remaining.sort((a,b)=>a.score-b.score||a.index-b.index);
    const distinct=remaining.find(item=>!selected.some(picked=>picked.key===item.key)&&item.score<=remaining[0].score+10);
    selected.push(distinct||remaining[0]);
   }
  }
  append(acceptable);
  // Only late (never physically impossible) fallbacks can fill missing alternatives.
  // Unsafe two-minute rail connections must not silently appear as recommendations.
  append(fallback);
  return selected.map(item=>item.journey);
 }
 const api={choose,connections,signature,footMeters};
 root.Pin2MapTransitJourneySelection=api;
 if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
