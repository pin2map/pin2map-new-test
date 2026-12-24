"use strict";
(function(root){
 const {walking,transitTransfers,assess}=root.Pin2MapTransitJourney||
  (typeof module!=="undefined"?require("../domain/transit-journey.js"):{});
 const {assignGuides}=root.Pin2MapRouteGuideCorridor||
  (typeof module!=="undefined"?require("../domain/route-guide-corridor.js"):{});
 const {choose}=root.Pin2MapTransitJourneySelection||
  (typeof module!=="undefined"?require("./transit-journey-selection.js"):{});
 const minute=60000;
 const searchMinutes=120;
 function withinWindow(route,{time,arriveBy}){
  const offset=arriveBy?time-route.end:route.start-time;
  return offset>=0&&offset<=searchMinutes*minute;
 }
 const sameStop=(a,b)=>Boolean(a?.stopId&&a.stopId===b?.stopId);
 const samePlatform=(a,b)=>sameStop(a,b)&&(!a.track&&!b.track||Boolean(a.track&&a.track===b.track));
 function joinTransfer(before,after,oldWalk){
  const incoming=before.at(-1),outgoing=after[0];
  if(!incoming||!outgoing||incoming.end>outgoing.start)return null;
  // A provider-supplied path touching the preserved endpoint already joins the parts.
  if(walking(outgoing.mode)&&samePlatform(incoming.to,outgoing.from)||
     walking(incoming.mode)&&samePlatform(incoming.to,outgoing.from))return [];
  if(oldWalk.length&&samePlatform(incoming.to,oldWalk[0].from)&&
     samePlatform(oldWalk.at(-1).to,outgoing.from)){
   const offset=incoming.end-oldWalk[0].start;
   if(oldWalk.at(-1).end+offset<=outgoing.start)
    return oldWalk.map(leg=>({...leg,start:leg.start+offset,end:leg.end+offset}));
  }
  return [{mode:"WALK",from:incoming.to,to:outgoing.from,start:incoming.end,end:outgoing.start,
   durationSeconds:(outgoing.start-incoming.end)/1000,distanceMeters:0,measured:false,unknownTransfer:true}];
 }
 class TransitRouteSearch{
  constructor({calculate,stopNear,completeGeometry=routes=>routes}){Object.assign(this,{calculate,stopNear,completeGeometry});}
  async search({waypoints,guides=[],query,signal,onProgress=()=>{}}){
   const request={waypoints,query:{...query,searchMinutes,itineraryLimit:15},signal};
   let routes,requests=1;
   onProgress({phase:"request",requests});
   routes=(await this.calculate(request)).filter(route=>withinWindow(route,query));
   if(guides.length&&!choose(routes,query).some(route=>this.guideCount(route,guides)===guides.length)){
    try{
     onProgress({phase:"stops",requests,received:routes.length});
     const via=[...new Set((await Promise.all(guides.map(flag=>this.stopNear(flag,signal)))).filter(Boolean))];
     if(via.length){
      onProgress({phase:"request",requests:++requests,received:routes.length});
      const guided=(await this.calculate({...request,via})).filter(route=>withinWindow(route,query));
      if(guided.length)routes=guided;
     }
    }catch(error){if(signal.aborted)throw error;}
   }
   onProgress({phase:"review",requests,received:routes.length});
   const finalists=await this.completeGeometry(choose(routes,query),signal,routes);
   return {selected:0,journeys:finalists.map(route=>({...route,transfers:transitTransfers(route),
    guideCount:this.guideCount(route,guides)}))};
  }
  guideCount(route,guides){
   return assignGuides(route.legs,guides).flat().filter(guide=>guide.meters<=guide.radius).length;
  }
  async replanGuidance(journey,{index,reached,now,earliest,origin,target,signal}){
   const affected=journey.legs[index];
   if(!affected||!origin||!target)return null;
   const history=journey.legs.slice(0,index+(reached?1:0));
   const last=history.at(-1);
   const endpoint=reached?affected.to:affected.from;
   const coordinate=Number.isFinite(endpoint?.lat)&&Number.isFinite(endpoint?.lon)?
    {lat:endpoint.lat,lng:endpoint.lon}:null;
   const from=coordinate||(endpoint?.stopId?{stopId:endpoint.stopId}:null)||(history.length?null:origin);
   if(!from)return null;
   const ready=Math.max(now,earliest,reached?now:last?.end??now);
   const query={time:ready,arriveBy:false,searchMinutes,itineraryLimit:15};
   const results=await this.calculate({waypoints:[from,target],query,signal});
   const eligible=results.filter(route=>withinWindow(route,query)&&route.legs.some(leg=>!walking(leg.mode)));
   const selected=choose(eligible,query).sort((a,b)=>a.end-b.end)[0];
   if(!selected)return null;
   const [alternative]=await this.completeGeometry([selected],signal,eligible);
   if(reached&&last.end>now&&last.start<=now){
    history[history.length-1]={...last,end:now,durationSeconds:(now-last.start)/1000};
   }
   const legs=[...history,...alternative.legs].map((leg,index)=>({...leg,index}));
   const start=legs[0].start,end=alternative.end;
   const revised={...alternative,legs,start,end,durationSeconds:(end-start)/1000,
    distanceMeters:legs.reduce((sum,leg)=>sum+leg.distanceMeters,0)};
   return {branch:history.length,journey:{...revised,transfers:transitTransfers(revised)}};
  }
  async nextJourney(journey,{index,now,earliest=null,origin,target,signal}){
   const planned=journey.legs[index];
   if(!planned||walking(planned.mode)||!origin||!target)return null;
   // Only the section before the vehicle being replaced can be retained.
   // Keep walks already in progress, while allowing a fresh path for future walks.
   const retained=journey.legs.slice(0,index).filter(leg=>leg.start<=now);
   const endpoint=retained.at(-1)?.to;
   const from=endpoint?.stopId?{stopId:endpoint.stopId}:
    Number.isFinite(endpoint?.lat)&&Number.isFinite(endpoint?.lon)?{lat:endpoint.lat,lng:endpoint.lon}:null;
   if(retained.length&&!from)return null;
   const ready=Math.max(now,retained.at(-1)?.end??now);
   const access=Math.max(0,planned.start-(retained.at(-1)?.end??journey.start));
   const query={time:Math.max(ready,(earliest??planned.start)-access),arriveBy:false,searchMinutes,itineraryLimit:15};
   const routes=await this.calculate({waypoints:[from||origin,target],query,signal});
   const candidates=routes.flatMap(route=>{
    const board=route.legs.find(leg=>!walking(leg.mode));
    if(!board||!withinWindow(route,query)||board.start<(earliest??ready)||
      (earliest===null&&board.start<=planned.start))return [];
    const incoming=retained.at(-1);
    // A replacement may not begin at an unrelated platform with an
    // unaccounted walk. Only a provider path or verified common platform can join.
    if(incoming&&!samePlatform(incoming.to,route.legs[0].from))return [];
    const legs=[...retained,...route.legs].map((leg,index)=>({...leg,index}));
    const start=legs[0].start,end=legs.at(-1).end;
    const revised={...route,legs,start,end,durationSeconds:(end-start)/1000,
     distanceMeters:legs.reduce((sum,leg)=>sum+leg.distanceMeters,0)};
    if(assess(revised,query).transfers.some(transfer=>transfer.leg.index>=retained.length&&transfer.critical))return [];
    return [{route,revised,departure:board.start}];
   }).sort((a,b)=>a.departure-b.departure||a.revised.end-b.revised.end);
   const result=candidates[0];
   if(!result)return null;
   const [completed]=await this.completeGeometry([result.route],signal,routes);
   const legs=[...retained,...completed.legs].map((leg,index)=>({...leg,index}));
   const revised={...result.revised,legs};
   return {branch:retained.length,journey:{...revised,transfers:transitTransfers(revised)}};
  }
  async continueJourney(journey,{index,delay,target,origin,query,signal,earlierFeeder=false}){
   const leg=journey.legs[index];
   if(!leg||walking(leg.mode))return null;
   const transfer=journey.transfers.find(item=>item.leg.index===index);
   if(earlierFeeder&&(query.arriveBy||journey.legs.find(item=>!walking(item.mode))!==leg))return null;
   const backwards=query.arriveBy||earlierFeeder;
   const stop=backwards?leg.to:transfer?.previous.to;
   if(!stop?.stopId)return null;
   const branch=transfer?transfer.previous.index+1:index;
   const originalWalk=backwards?[]:journey.legs.slice(branch,index);
   const retained=backwards?journey.legs.slice(index+1):journey.legs.slice(0,branch);
   const scheduled=Date.parse(leg.from?.scheduledDeparture);
   const planned=Number.isFinite(scheduled)?scheduled:leg.start;
   const deadline=backwards?leg.end-delay*minute:
    Math.max(retained.at(-1).end,planned+delay*minute);
   const partialQuery={time:deadline,arriveBy:backwards,searchMinutes,itineraryLimit:3};
   const routes=await this.calculate({waypoints:backwards?[origin,{stopId:stop.stopId}]:[{stopId:stop.stopId},target],
    signal,query:partialQuery});
   for(const route of routes){
    if(!route.legs.length||!withinWindow(route,partialQuery))continue;
    if(earlierFeeder){
     const first=route.legs.find(item=>!walking(item.mode));
     if(!first||first.start>leg.start-delay*minute)continue;
    }
    const [completed]=await this.completeGeometry([route],signal,routes);
    const before=backwards?completed.legs:retained;
    const after=backwards?retained:completed.legs;
    const transition=after.length?joinTransfer(before,after,originalWalk):[];
    if(!transition)continue;
    const legs=[...before,...transition,...after].map((item,i)=>({...item,index:i}));
    const start=legs[0].start,end=legs.at(-1).end;
    const revised={start,end,legs,durationSeconds:(end-start)/1000,
     distanceMeters:legs.reduce((sum,item)=>sum+item.distanceMeters,0)};
    return {branch:backwards?0:branch,journey:{...revised,transfers:transitTransfers(revised)}};
   }
   return null;
  }
 }
 root.Pin2MapTransitRouteSearch=TransitRouteSearch;
 if(typeof module!=="undefined"&&module.exports)module.exports=TransitRouteSearch;
})(typeof window!=="undefined"?window:globalThis);
