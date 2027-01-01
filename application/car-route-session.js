"use strict";
/* Route use case. No DOM, Leaflet, project storage or HTTP implementation.
 * Each real pin leg is calculated independently to preserve duration/distance
 * and a distinct color. Soft guide flags are deliberately NOT hard waypoints.
 */
(function(root){
 const {TIME_FACTORS,validTimeFactor,timeMarkers,splitFerryLegs,joinFlagLegs,distance}=root.Pin2MapActiveCarRoute||
  (typeof module!=="undefined"?require("../domain/active-car-route.js"):{});
 const {assignGuides,candidates,passageAnchors,selectLeg}=root.Pin2MapRouteGuideCorridor||
  (typeof module!=="undefined"?require("../domain/route-guide-corridor.js"):{});
 const ACTIVE_PROFILES={bicycle:["everyday","gravel","mountain","road"],
  pedestrian:["normal","shortest","stroll","hike","accessible"]};
 // Keep at most three full itineraries, including every required pin in each.
 function combineLegs(choices){
  let routes=[{rank:0,legs:[],seconds:0}];
  for(const options of choices){
   routes=routes.flatMap(route=>options.map((leg,index)=>({
    rank:route.rank+index,legs:[...route.legs,leg],seconds:route.seconds+leg.durationSeconds
   }))).sort((a,b)=>a.rank-b.rank||a.seconds-b.seconds).slice(0,3);
  }
  return routes.map(route=>itinerary(route.legs));
 }
 function itinerary(legs){
  const ascents=legs.map(leg=>leg.ascentMeters);
  return {legs,
   ascentMeters:ascents.length&&ascents.every(Number.isFinite)?ascents.reduce((sum,m)=>sum+m,0):null,
   distanceMeters:legs.reduce((sum,leg)=>sum+leg.distanceMeters,0),
   durationSeconds:legs.reduce((sum,leg)=>sum+leg.durationSeconds,0)};
 }
 function distinctRoutes(routes){
  const seen=new Set();
  return routes.filter(route=>{
   const key=JSON.stringify(route.geometry.coordinates);
   if(seen.has(key))return false;
   seen.add(key);return true;
  });
 }
 function reachesFlags(route,from,to){
  const coordinates=route.geometry?.coordinates;
  const reaches=(flag,pair)=>!flag||(pair&&distance(flag,{lat:pair[1],lng:pair[0]})<=20);
  return reaches(from.flag,coordinates?.[0])&&reaches(to.flag,coordinates?.at(-1));
 }
 class CarRouteSession {
  constructor({plan,calculate,getPin,onChange,onError,getGuides=()=>[],transitSearch=null,onGuideWarning=()=>{},timeFactors={}}){
   if(!plan||[calculate,getPin,onChange,onError].some(x=>typeof x!=="function"))throw new TypeError("Route session ports required");
   Object.assign(this,{plan,calculate,getPin,onChange,onError,getGuides,transitSearch,onGuideWarning});
   this.mode="car";this.quickStartId=null;this.generation=0;this.pending=null;this.variants=[];this.selectedVariant=0;this.failed=false;this.loading=false;this.allVisibleActive=false;
   this.transitQuery={time:Date.now(),arriveBy:false,when:"depart"};
   this.transitJourneys=[];this.transitComparison=null;this.transitComparisons={};
   this.activeProfiles={bicycle:"everyday",pedestrian:"normal"};this.routeCache=new Map();this.routeViews=new Map();
   this.factors={...TIME_FACTORS};this.timeProfile="standard";
   for(const key of Object.keys(TIME_FACTORS))if(validTimeFactor(timeFactors[key]))this.factors[key]=timeFactors[key];
  }
  activeTransitJourney(){
   const comparison=this.transitComparison;
   return comparison?comparison[comparison.active]:this.transitJourneys[this.selectedVariant];
  }
  // For navigation retain leg boundaries until continuity has been checked.
  // Joining separate snapped ends for the panel would create a fictitious segment.
  navigationSnapshot(){
   const selected=this.variants[this.selectedVariant];
   if(this.mode==="transit"||!selected||this.loading||this.failed)throw Error("Keine bereite Route.");
   const factor=this.mode==="car"?this.factors[this.timeProfile]:1;
   const legs=splitFerryLegs(selected.legs).map(leg=>({...leg,durationSeconds:leg.durationSeconds*(leg.ferry?1:factor)}));
   const stops=this.plan.ids().slice(1).map(id=>{
    const point=this.getPin(id);
    return {id,lat:point?.lat,lng:point?.lng};
   });
   const routing={stops,factor,profile:this.plan.profile,avoidTolls:this.plan.avoidTolls,
    guides:this.getGuides(this.guideKey()).map(({lat,lng,precise})=>({lat,lng,precise:!!precise}))};
   return {...this.plan.snapshot(),mode:this.mode,activeProfile:this.activeProfiles[this.mode],routing,
    selectedVariant:this.selectedVariant,timeProfile:this.timeProfile,legs};
  }
  snapshot(){
   const factor=this.mode==="car"?this.factors[this.timeProfile]:1;
   const transit=this.mode==="transit";
   const selected=transit?this.activeTransitJourney():this.variants[this.selectedVariant];
   const raw=selected?.legs||[];
   const legs=(transit?raw:splitFerryLegs(joinFlagLegs(raw))).map(leg=>({...leg,durationSeconds:leg.durationSeconds*(leg.ferry?1:factor)}));
   const variants=this.variants.length>1?this.variants.map(route=>route&&
    ({ascentMeters:route.ascentMeters,distanceMeters:route.distanceMeters,durationSeconds:route.durationSeconds})):[];
   const route=this.plan.snapshot();
   return {...route,quickStartId:this.quickStartId,waypointIds:transit?[]:route.waypointIds,mode:this.mode,
    transit:transit?{query:this.transitQuery,searched:this.transitSearched,journeys:this.transitJourneys,progress:this.transitProgress,
     active:selected,comparison:this.transitComparison,
     proposal:this.transitProposal,continuing:Boolean(this.continueRequest),continuationMessage:this.continuationMessage,continuationIndex:this.continuationIndex}:null,activeProfile:this.activeProfiles[this.mode],
    ascentMeters:selected?.ascentMeters??null,variants,selectedVariant:this.selectedVariant,failed:this.failed,allVisibleActive:this.allVisibleActive,legs,loading:this.loading,
    timeProfile:this.timeProfile,timeMarkers:transit?[]:timeMarkers(legs),
    distanceMeters:legs.reduce((s,l)=>s+l.distanceMeters,0),
    durationSeconds:legs.reduce((s,l)=>s+l.durationSeconds,0)};
  }
  setTimeProfile(profile){
   if(!Object.hasOwn(TIME_FACTORS,profile)||profile===this.timeProfile)return;
   if(this.mode!=="car"){this.timeProfile=profile;this.publish();return;}
   const oldGuides=this.getGuides(this.guideKey());
   this.rememberView();
   this.timeProfile=profile;
   if(this.routeViews.has(this.viewKey())||oldGuides.length||this.getGuides(this.guideKey()).length)this.restoreView();
   else this.publish();
  }
  setTimeFactors(factors){
   for(const key of Object.keys(TIME_FACTORS))if(validTimeFactor(factors[key]))this.factors[key]=factors[key];
   this.publish();
  }
  viewKey(){
   if(this.mode==="car")return ["car",this.plan.profile,Number(this.plan.avoidTolls),this.timeProfile].join(":");
   return this.activeProfiles[this.mode]?this.mode+":"+this.activeProfiles[this.mode]:this.mode;
  }
  guideKey(index=this.selectedVariant){return this.viewKey()+":"+index;}
  pinSignature(){
   return JSON.stringify([this.plan.startId,this.plan.targetId,this.plan.waypointIds,this.plan.order,
    ...[this.plan.startId,this.plan.targetId,...this.plan.waypointIds].filter(Boolean).map(id=>{
     const pin=this.getPin(id);return pin?[pin.lat,pin.lng]:null;
    })]);
  }
  rememberView(){
   if(this.loading||!this.plan.ready()||(this.failed&&!this.variants.length))return;
   const {variants,selectedVariant,transitQuery,transitJourneys,transitComparison,transitComparisons,transitSearched,failed}=this;
   this.routeViews.set(this.viewKey(),{variants,selectedVariant,transitQuery,transitJourneys,transitComparison,transitComparisons,transitSearched,failed});
  }
  restoreView(){
   const saved=this.routeViews.get(this.viewKey());
   if(!saved)return this.recalculate();
   if(this.mode!=="transit"&&saved.variants[saved.selectedVariant]&&
     this.getGuides(this.guideKey(saved.selectedVariant)).some(flag=>flag.precise)&&
     !saved.variants[saved.selectedVariant].legs.some(leg=>leg.fromFlag||leg.toFlag)){
    this.variants=saved.variants;this.selectedVariant=saved.selectedVariant;
    return this.recalculate({onlyVariant:true});
   }
   this.cancel();
   Object.assign(this,saved);
   this.publish();
  }
  setMode(mode,{departNow=false}={}){
   if(!["car","bicycle","pedestrian","transit"].includes(mode)||mode===this.mode)return;
   this.rememberView();
   this.mode=mode;
   if(mode==="transit"&&departNow){
    this.transitQuery={time:Date.now(),arriveBy:false,when:"depart"};
    return this.startTransitSearch();
   }
   return this.restoreView();
  }
  snapshotForJournal(){
   const {startId,targetId,waypointIds,order,profile,avoidTolls}=this.plan;
   if(!startId&&!targetId)return null;
   const guideKey=this.guideKey();
   const transit=this.mode==="transit"?{
    query:this.transitQuery,journey:this.activeTransitJourney()??null,
    comparison:this.transitComparison??null
   }:null;
   return structuredClone({
    plan:{startId,targetId,waypointIds,order,profile,avoidTolls},
    mode:this.mode,timeProfile:this.timeProfile,activeProfiles:this.activeProfiles,
    selectedVariant:this.selectedVariant,allVisibleActive:this.allVisibleActive,
    guides:{[guideKey]:this.getGuides(guideKey)},transit
   });
  }
  exportSet({includeViews=true}={}){
   if(includeViews)this.rememberView();
   const {startId,targetId,waypointIds,order,profile,avoidTolls}=this.plan;
   return structuredClone({plan:{startId,targetId,waypointIds,order,profile,avoidTolls},mode:this.mode,
    timeProfile:this.timeProfile,activeProfiles:this.activeProfiles,...(includeViews?{views:[...this.routeViews]}:{}),
    allVisibleActive:this.allVisibleActive,signature:this.pinSignature()});
  }
  restoreSet(data,{calculate=true}={}){
   this.cancel();
   this.plan.reset();
   this.quickStartId=null;
   Object.assign(this.plan,data.plan);
   this.plan.removeMissingPins(this.getPin);
   this.plan.updateOrder(this.getPin);
   this.mode=data.mode;this.timeProfile=data.timeProfile;
   this.activeProfiles={...data.activeProfiles};this.allVisibleActive=data.allVisibleActive;
   this.routeViews=new Map(data.views);
   this.signature=this.pinSignature();
   if(data.signature!==this.signature)this.routeViews.clear();
   if(calculate)return this.restoreView();
   this.variants=[];this.selectedVariant=0;this.loading=false;this.failed=false;
   this.transitJourneys=[];this.transitComparison=null;this.transitComparisons={};
   this.transitSearched=false;this.transitQuery=data.transit?.query??{time:Date.now(),arriveBy:false,when:"depart"};
   this.publish();
  }
  setTransitQuery(query){
   if(this.mode!=="transit"||!Number.isFinite(query.time))return;
   this.transitQuery={...query};this.publish();
  }
  setActiveProfile(profile){
   if(!ACTIVE_PROFILES[this.mode]?.includes(profile)||profile===this.activeProfiles[this.mode])return;
   this.rememberView();
   this.activeProfiles[this.mode]=profile;return this.restoreView();
  }
  async calculateLeg(request){
   if(request.mode==="car")return this.calculate(request);
   const coords=points=>points.map(({lat,lng})=>[lat,lng]);
   const key=JSON.stringify([request.mode,request.activeProfile,coords(request.waypoints),
    coords(request.shapePoints||[])]);
   const cached=this.routeCache.get(key);
   this.routeCache.delete(key);
   if(cached&&cached.expires>Date.now()){
    this.routeCache.set(key,cached);
    return cached.route;
   }
   const route=await this.calculate(request);
   if(!request.signal.aborted){
    this.routeCache.set(key,{route,expires:Date.now()+15*60*1000});
    if(this.routeCache.size>40)this.routeCache.delete(this.routeCache.keys().next().value);
   }
   return route;
  }
  selectVariant(index){
   const transit=this.mode==="transit";
   const routes=transit?this.transitJourneys:this.variants;
   if(!Number.isInteger(index)||index<0||index>=routes.length||index===this.selectedVariant)return;
   if(transit){
    this.transitComparisons={...this.transitComparisons,[this.selectedVariant]:this.transitComparison};
    this.cancelTransitContinuation();
    this.transitComparison=this.transitComparisons[index]||null;
   }
   this.selectedVariant=index;
   this.failed=!transit&&!routes[index];
   this.publish();
  }
  pinsChanged(){
   if(this.plan.removeMissingPins(this.getPin))return this.recalculate();
  }
  pinMoved(id){
   if(this.plan.ids().includes(id))return this.recalculate();
  }
  setOrder(order){
   if(!["fixed","optimal"].includes(order)||this.plan.order===order)return;
   this.plan.order=order;void this.recalculate();
  }
  publish(){this.onChange(this.snapshot());}
  cancel(){this.cancelTransitContinuation();this.generation++;this.pending?.abort();this.pending=null;this.loading=false;this.transitProgress=null;}
  reset(){this.cancel();this.quickStartId=null;this.routeViews.clear();this.transitComparisons={};this.signature=null;this.mode="car";this.timeProfile="standard";this.activeProfiles={bicycle:"everyday",pedestrian:"normal"};this.transitQuery={time:Date.now(),arriveBy:false,when:"depart"};this.transitSearched=false;this.plan.reset();this.variants=[];this.transitJourneys=[];this.failed=false;this.selectedVariant=0;this.allVisibleActive=false;}
  clear(){this.reset();this.publish();}
  startFast(startId,targetId){
   this.reset();
   this.quickStartId=startId;
   this.plan.setEndpoint("start",startId);
   this.plan.setEndpoint("target",targetId);
   return this.recalculate();
  }
  startTransitSearch(){
   if(this.mode!=="transit"||!this.plan.ready()||!this.transitQuery.when)return;
   return this.recalculate({startTransit:true,onlyVariant:this.getGuides(this.guideKey()).length>0});
  }
  async recalculate({startTransit=false,onlyVariant=false,preserveVariant=false}={}){
   const signature=this.pinSignature();
   if(this.signature!==signature){this.routeViews.clear();this.signature=signature;}
   else this.routeViews.delete(this.viewKey());
   const previousVariant=this.selectedVariant;
   const previousVariants=this.mode==="transit"?this.transitJourneys:this.variants;
   const scoped=onlyVariant&&previousVariants.length>previousVariant;
   const guides=this.getGuides(this.guideKey(scoped||preserveVariant?previousVariant:0));
   this.cancel();
   if(this.mode==="transit"){
    if(scoped)delete this.transitComparisons[previousVariant];else this.transitComparisons={};
   }
   if(!scoped){this.variants=[];this.transitJourneys=[];this.selectedVariant=0;}
   const transit=this.mode==="transit";
   this.plan.removeMissingPins(this.getPin);
   this.plan.updateOrder(this.getPin);
   this.transitSearched=transit&&startTransit&&this.plan.ready();
   if(transit&&!this.transitSearched){this.failed=false;this.publish();return;}
   const ids=transit?[this.plan.startId,this.plan.targetId]:this.plan.ids();
   if(!ids.length){this.failed=false;this.publish();return;}
   const points=ids.map(this.getPin);
   if(points.some(p=>!p||!Number.isFinite(p.lat)||!Number.isFinite(p.lng))){
    this.failed=true;this.onError("Ein Routen-Pin ist nicht mehr vorhanden.");this.publish();return;
   }
   const generation=this.generation,controller=new AbortController();this.pending=controller;this.loading=true;this.publish();
   const completed=[],choices=[];
   const stops=points.map((point,index)=>({point,id:ids[index]}));
   const precise=transit?[]:guides.filter(flag=>flag.precise);
   const soft=guides.filter(flag=>!flag.precise);
   const requestFor=(from,to)=>({mode:this.mode,waypoints:[from.point,to.point],
    profile:this.plan.profile,activeProfile:this.activeProfiles[this.mode],avoidTolls:this.plan.avoidTolls,signal:controller.signal});
   try{
    if(transit){
     const result=await this.searchTransit(points,guides.slice(0,2),generation,controller.signal);
     if(generation!==this.generation)return;
     this.transitJourneys=result.journeys;
     this.selectedVariant=preserveVariant&&result.journeys[previousVariant]?previousVariant:result.selected;
     if(scoped){
      this.transitJourneys=[...previousVariants];
      if(result.journeys.length)this.transitJourneys[previousVariant]=result.journeys[0];
      this.selectedVariant=previousVariant;
     }
     const selected=this.transitJourneys[this.selectedVariant];
     this.failed=false;
     if(selected&&guides.length>selected.guideCount)this.onGuideWarning(guides.length-selected.guideCount);
     return;
    }
    const loadLeg=async(from,to)=>{
     const result=await this.calculateLeg(requestFor(from,to));
     const options=[result,...(result.alternatives||[])].filter(route=>reachesFlags(route,from,to));
     if(!options.length)throw Error("Eine verpflichtende Richtungsflagge konnte nicht angefahren werden.");
     return options.map(({alternatives,...route})=>({...route,fromId:from.id,toId:to.id,
      fromFlag:Boolean(from.flag),toFlag:Boolean(to.flag)}));
    };
    for(let i=0;i<stops.length-1;i++){
     const options=await loadLeg(stops[i],stops[i+1]);
     if(generation!==this.generation)return;
     completed.push(options[0]);choices.push(options);
    }
    if(precise.length){
     const groups=assignGuides(completed,precise);
     const routed=[],routedChoices=[],waypoints=[];
     if(groups.flat().length!==precise.length)throw Error("Richtungsflaggen konnten der Route nicht zugeordnet werden.");
     for(let i=0;i<groups.length;i++){
      const flags=groups[i].sort((a,b)=>a.position-b.position).map(({flag})=>({point:flag,flag}));
      const local=[stops[i],...flags,stops[i+1]];
      waypoints.push(...local.slice(0,-1));
      for(let j=0;j<local.length-1;j++){
       const options=flags.length?await loadLeg(local[j],local[j+1]):choices[i];
       if(generation!==this.generation)return;
       routed.push(options[0]);routedChoices.push(options);
      }
     }
     waypoints.push(stops.at(-1));
     stops.splice(0,stops.length,...waypoints);
     completed.splice(0,completed.length,...routed);
     choices.splice(0,choices.length,...routedChoices);
    }
    const guidance={preferNearby:true};
    const assigned=assignGuides(completed,soft,guidance);
    for(let i=0;i<completed.length;i++){
     const [from,to]=[stops[i],stops[i+1]];
     if(from.id&&from.id===to.id)continue;
     const alternatives=choices[i].slice(1);
     const guides=assigned[i];
     const probeAll=async proposals=>{
      for(const shapePoints of proposals){
       try{
        const sample=await this.calculateLeg({...requestFor(from,to),shapePoints});
        if(generation!==this.generation)return;
        const anchors=passageAnchors(sample,guides);
        if(!anchors.length)continue;
        const probe=await this.calculateLeg({...requestFor(from,to),shapePoints:anchors});
        if(generation!==this.generation)return;
        if(!reachesFlags(probe,from,to))continue;
        alternatives.push({...probe,fromId:from.id,toId:to.id,
         fromFlag:Boolean(from.flag),toFlag:Boolean(to.flag)});
       }catch{/* A failed optional passage leaves the existing route available. */}
       if(generation!==this.generation)return;
      }
     };
     const stillDistant=route=>assignGuides([route],guides.map(guide=>guide.flag),guidance)[0]
      .some(guide=>guide.meters>guide.radius);
     let preferred=selectLeg(completed[i],alternatives,guides);
     if(stillDistant(preferred)){
      await probeAll(candidates(guides));
      if(generation!==this.generation)return;
      preferred=selectLeg(completed[i],alternatives,guides);
     }
     if(stillDistant(preferred)){
      await probeAll(candidates(guides,{alternate:true}));
      if(generation!==this.generation)return;
      preferred=selectLeg(completed[i],alternatives,guides);
     }
     if(this.mode!=="car")choices[i]=distinctRoutes([preferred,...choices[i],...alternatives]).slice(0,3);
     completed[i]=preferred;
    }
    this.variants=this.mode==="car"?[itinerary(completed)]:combineLegs(choices);
    if(preserveVariant&&this.variants[previousVariant])this.selectedVariant=previousVariant;
    if(scoped){
     const best=this.variants[0];
     this.variants=[...previousVariants];
     if(best)this.variants[previousVariant]=best;
     this.selectedVariant=previousVariant;
    }
    this.failed=false;
    if(soft.length){
     const missed=assignGuides(completed,soft,guidance).flat().filter(guide=>guide.meters>guide.radius).length;
     if(missed)this.onGuideWarning(missed);
    }
   }catch(error){
    if(generation!==this.generation)return;
    if(precise.length&&scoped){this.variants=[...previousVariants];this.variants[previousVariant]=null;}
    if(!controller.signal.aborted){if(transit)controller.abort();this.failed=true;this.onError(({car:"Autoroute",bicycle:"Fahrradroute",pedestrian:"Fußroute",transit:"ÖPNV-Verbindung"}[this.mode])+" konnte nicht berechnet werden: "+String(error?.message||error));}
   }finally{
    if(generation===this.generation){
     this.loading=false;this.pending=null;this.publish();
    }
   }
  }
  cancelTransitContinuation(){
   this.continueRequest?.abort();
   this.continueRequest=null;this.transitProposal=null;this.transitComparison=null;this.continuationMessage="";
  }
  decideGuidance(accept){
   const proposal=this.transitProposal;
   if(!proposal){
    if(!accept&&this.continueRequest){
     this.continueRequest.abort();this.continueRequest=null;this.continuationMessage="";
     this.publish();
    }
    return;
   }
   this.transitProposal=null;
   if(accept){
    const previous=this.transitComparison&&{...this.transitComparison,previous:null,guidance:false};
    this.transitComparison={...proposal,active:"alternative",guidance:true,previous};
   }
   this.publish();
  }
  compareTransit(mode){
   const comparison=this.transitComparison;
   const undo=mode==="undo"&&comparison?.guidance&&comparison.active==="alternative";
   if(!undo&&(!comparison||!["original","alternative"].includes(mode)||comparison.active===mode))return;
   this.continueRequest?.abort();this.continueRequest=null;this.continuationMessage="";
   if(undo)this.transitComparison=comparison.previous;
   else comparison.active=mode;
   this.publish();
  }
  async continueTransit(index,{delay,earlierFeeder=false,now,earliest=null,reached=null}={}){
   const journey=this.activeTransitJourney(),target=this.getPin(this.plan.targetId);
   if(this.mode!=="transit"||!journey||!target||!Number.isFinite(now)&&![5,10,15,20,30,45,60,90].includes(delay))return;
   this.continueRequest?.abort();
   const controller=new AbortController(),signal=controller.signal;
   this.transitProposal=null;this.continueRequest=controller;this.continuationIndex=index;this.continuationMessage="Neue Restverbindung wird gesucht …";this.publish();
   try{
    const options={index,target,origin:this.getPin(this.plan.startId),signal};
    const result=await this.withTransitDeadline(signal,()=>reached!==null?
     this.transitSearch.replanGuidance(journey,{...options,now,earliest,reached}):Number.isFinite(now)?
     this.transitSearch.nextJourney(journey,{...options,now,earliest}):
     this.transitSearch.continueJourney(journey,{...options,delay,earlierFeeder,query:this.transitQuery}));
    if(signal.aborted||this.continueRequest!==controller)return;
    if(result&&reached!==null){
     this.transitProposal={branch:result.branch,original:journey,alternative:result.journey};
     this.continuationMessage="";
    }else if(result){
     const previous=this.transitComparison&&{...this.transitComparison,previous:null,guidance:false};
     this.transitComparison={branch:result.branch,original:journey,alternative:result.journey,active:"alternative",
      ...(Number.isFinite(now)?{guidance:true,previous}:{})};
     this.continuationMessage="";
    }else this.continuationMessage="Für diesen Zeitpunkt wurde keine passende Teilverbindung gefunden.";
   }catch(error){
    if(!signal.aborted){this.continuationMessage=error.message;controller.abort();}
   }finally{
    if(this.continueRequest===controller){this.continueRequest=null;this.publish();}
   }
  }
  async withTransitDeadline(signal,task){
   let timer,cancel;
   const interrupted=new Promise((_,reject)=>{
    cancel=()=>reject(new Error("Suche abgebrochen"));
    signal.addEventListener("abort",cancel,{once:true});
    timer=setTimeout(()=>reject(new Error("Zeitlimit der Fahrplanauskunft erreicht")),120000);
   });
   try{return await Promise.race([interrupted,task()]);}
   finally{clearTimeout(timer);signal.removeEventListener("abort",cancel);}
  }
  searchTransit(waypoints,guides,generation,signal){
   return this.withTransitDeadline(signal,()=>this.transitSearch.search({
    waypoints,guides,query:this.transitQuery,signal,
    onProgress:progress=>{
     if(generation!==this.generation||signal.aborted)return;
     this.transitProgress=progress;this.publish();
    }
   }));
  }
  endpoint(kind,id,{toggle=true}={}){
   if(toggle)this.plan.toggleEndpoint(kind,id);
   else if(this.plan[kind+"Id"]===id)return;
   else this.plan.setEndpoint(kind,id);
   this.allVisibleActive=false;
   void this.recalculate({startTransit:this.mode==="transit"});
  }
  endpoints(start,target){
   this.plan.setEndpoint("start",start);
   this.plan.setEndpoint("target",target);
   this.allVisibleActive=false;
   void this.recalculate({startTransit:this.mode==="transit"});
  }
  waypoint(id){if(this.mode==="transit")return;if(this.plan.removeWaypoint(id)||this.plan.addWaypoint(id)){this.allVisibleActive=false;void this.recalculate();}else this.publish();}
  removeWaypoint(id){if(this.plan.removeWaypoint(id)){this.allVisibleActive=false;void this.recalculate();}}
  addVisible(ids){const n=this.plan.addVisible(ids);if(n)void this.recalculate();return n;}
  toggleVisible(ids){
   if(!this.plan.ready())return {active:false,count:0};
   if(this.allVisibleActive){
    this.allVisibleActive=false;this.plan.waypointIds=[];
    void this.recalculate();return {active:false,count:0};
   }
   const n=this.plan.addVisible(ids);
   if(!n){this.publish();return {active:false,count:0};}
   this.allVisibleActive=true;void this.recalculate();
   return {active:true,count:n};
  }
  reverse(){
   if(!this.plan.ready())return;
   this.plan.reverse();
   return this.recalculate({startTransit:this.mode==="transit",preserveVariant:true});
  }
  guidesChanged({added}={}){
   if(this.mode==="transit"){
    this.publish();
    return;
   }
   if(added&&!added.precise&&!this.loading&&!this.failed){
    const legs=this.variants[this.selectedVariant]?.legs||[];
    const matches=assignGuides(legs,[added],{preferNearby:true}).flat();
    if(matches.some(match=>match.meters<=match.radius))return;
   }
   return this.recalculate({onlyVariant:true});
  }
  options(options){this.rememberView();this.plan.setOptions(options);return this.restoreView();}
 }
 const api=Object.freeze({CarRouteSession});
 root.Pin2MapCarRouteSession=api;
 if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
