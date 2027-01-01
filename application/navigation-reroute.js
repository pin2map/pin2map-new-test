"use strict";
(function(root){
  const geo=root.Pin2MapNavigationGeometry||require("../domain/navigation-geometry.js");
  const plan=root.Pin2MapNavigationPlan||require("../domain/navigation-plan.js");
  const active=root.Pin2MapActiveCarRoute||require("../domain/active-car-route.js");
  const {CarRouteSession}=root.Pin2MapCarRouteSession||require("./car-route-session.js");
  const point=({lat,lng})=>[lat,lng];
  const missing="Routingparameter oder Pflichtziele fehlen. Route neu öffnen.";
  function parameters(stage,s,target){
    if(target){
      const [lat,lng]=target.point;
      return {stops:[{id:"reentry",lat,lng}],profile:"fast",avoidTolls:false,
        activeProfile:{bicycle:"everyday",pedestrian:"normal"}[stage.mode],
        factor:1,timeProfile:"standard",variant:0,guides:[]};
    }
    const r=stage.routing;
    if(!r?.stops?.length||!r.stops.every(p=>p.id&&geo.valid(point(p)))||
      typeof r.avoidTolls!=="boolean"||!r.profile||!stage.profile||
      !Object.hasOwn(active.TIME_FACTORS,stage.timeProfile)||!active.validTimeFactor(r.factor)||
      stage.mode==="car"&&r.profile!==stage.profile||
      stage.chains.at(-1).cues.at(-1).roleId!==r.stops.at(-1).id)throw Error(missing);
    const stops=r.stops.filter((stop,i)=>i===r.stops.length-1||!s.visited?.includes(stop.id));
    const guides=r.guides.filter(({at})=>!at||at.chain>s.chain||at.chain===s.chain&&at.along>=s.along);
    return {...r,stops,guides,timeProfile:stage.timeProfile,variant:stage.variant,
      activeProfile:stage.mode==="car"?undefined:stage.profile};
  }
  function validate(leg,mode,profile,tolls){
    const coords=leg.geometry?.coordinates;
    if(leg.mode!==mode||leg.profile!==profile||mode==="car"&&leg.avoidTolls!==tolls||
      !coords?.length||!leg.timeSections?.length||!(leg.distanceMeters>0))throw Error("Routendaten unvollständig.");
    let offset=0,meters=0;
    const same=(a,b)=>a&&b&&a[0]===b[0]&&a[1]===b[1];
    for(const {coordinates:part,cue,seconds,distanceMeters} of leg.timeSections){
      if(!part?.length||!part.every((p,i)=>same(p,coords[offset+i]))||!same(cue?.location,part[0])||
        !["valhalla","osrm"].includes(cue.provider)||!Number.isFinite(seconds)||seconds<0||
        !Number.isFinite(distanceMeters)||distanceMeters<0)throw Error("Manöver passen nicht zur Route.");
      offset+=part.length-1;
    }
    for(let i=1;i<coords.length;i++)meters+=geo.distance([coords[i-1][1],coords[i-1][0]],[coords[i][1],coords[i][0]]);
    if(offset!==coords.length-1||Math.abs(meters-leg.distanceMeters)>Math.max(50,meters*.3))throw Error("Streckenlänge unplausibel.");
  }
  async function calculate(stage,state,target,calculate,signal){
    const p=parameters(stage,state,target),mode=stage.mode;
    const route=new active.ActiveCarRoute(),pins=new Map(p.stops.map(stop=>[stop.id,stop]));
    let start="navigation-start";
    while(pins.has(start))start+="-";
    pins.set(start,{id:start,lat:state.previous[0],lng:state.previous[1]});
    route.setOptions(p);route.setEndpoint("start",start);route.setEndpoint("target",p.stops.at(-1).id);
    for(const stop of p.stops.slice(0,-1))if(!route.addWaypoint(stop.id))throw Error(missing);
    // Keep the project session, its variant cache and its guide sets untouched.
    let failure;
    const session=new CarRouteSession({plan:route,getPin:id=>pins.get(id),getGuides:()=>p.guides,
      timeFactors:{[p.timeProfile]:p.factor},onChange(){},onError:text=>{failure||=Error(text);},
      async calculate(request){
        signal.throwIfAborted();
        if(failure)throw failure;
        try{return await calculate({...request,navigation:true});}
        catch(error){
          if(error.status===429||error.status===503||error.retryMs)failure=error;
          throw error;
        }
      }});
    session.mode=mode;session.timeProfile=p.timeProfile;session.selectedVariant=p.variant;
    if(p.activeProfile)session.activeProfiles[mode]=p.activeProfile;
    signal.throwIfAborted();
    signal.addEventListener("abort",()=>session.cancel(),{once:true});
    await session.recalculate({preserveVariant:true});
    signal.throwIfAborted();
    if(failure)throw failure;
    const selected=session.variants[session.selectedVariant];
    let i=0;
    for(const leg of selected.legs){
      validate(leg,mode,p.activeProfile||p.profile,p.avoidTolls);
      if(leg.toFlag)continue;
      const stop=p.stops[i++],last=leg.geometry.coordinates.at(-1);
      if(stop?.id!==leg.toId||geo.distance(point(stop),[last[1],last[0]])>(target?10:plan.profiles[mode].off))
        throw Error("Ziel liegt außerhalb der Route.");
    }
    const result=plan.journey(session.navigationSnapshot());
    if(i!==p.stops.length||result.stages[0].chains.length!==1||
      result.stages[0].chains[0].cues.filter(c=>c.kind==="waypoint").length!==i-1)
      throw Error("Route unterbrochen oder Zwischenziel fehlt.");
    return result;
  }
  const api={calculate,parameters};
  root.Pin2MapNavigationReroute=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(globalThis);
