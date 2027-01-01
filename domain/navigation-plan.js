"use strict";
(function(root){
  const geo=root.Pin2MapNavigationGeometry||require("./navigation-geometry.js");
  const profiles={
    car:{speed:20,max:65,accuracy:45,off:40,radius:5000},
    bicycle:{speed:5,max:24,accuracy:30,off:25,radius:3000},
    pedestrian:{speed:1.4,max:5,accuracy:22,off:18,radius:2000}
  };
  function freeze(value){
    if(value&&typeof value==="object"&&!Object.isFrozen(value)){
      for(const field of Object.values(value))freeze(field);
      Object.freeze(value);
    }
    return value;
  }
  function append(chain,point){
    if(!geo.valid(point))throw Error("Ungültige Koordinaten.");
    const d=chain.points.length?geo.distance(chain.points.at(-1),point):0;
    if(d>20015000)throw Error("Streckenrichtung ist nicht eindeutig.");
    if(chain.points.length&&d<.001)return;
    chain.points.push(point.slice(0,2));
    chain.length+=d;
    chain.offsets.push(chain.length);
  }
  function chainAt(index){
    return {index,points:[],offsets:[],length:0,cues:[],times:[]};
  }
  function cue(chain,along,kind,text,source,details={}){
    chain.cues.push({stage:"stage-1",chain:chain.index,along,position:geo.pointAt(chain,along),
      kind,text,source,...details});
  }
  function turns(chain,from,to,span,source){
    // Compare chords over a physical baseline on both sides. Retain the
    // strongest bend per neighbourhood instead of announcing GPS noise.
    const {points,offsets}=chain;
    let last;
    function emit(){
      const right=last.angle>0;
      cue(chain,last.m,right?"right":"left",right?"Rechts halten":"Links halten",source,{quality:"geometry"});
    }
    for(let i=geo.locate(offsets,from);i<points.length-1;i++){
      const m=offsets[i];
      if(m<from+span)continue;
      if(m>to-span)break;
      const before=geo.pointAt(chain,m-span),after=geo.pointAt(chain,m+span);
      if(geo.distance(before,points[i])<span*.65||geo.distance(points[i],after)<span*.65)continue;
      const angle=geo.wrap(geo.bearing(points[i],after)-geo.bearing(before,points[i]));
      if(Math.abs(angle)<38||Math.abs(angle)>162)continue;
      if(last&&m-last.m>span*1.6){emit();last=null;}
      if(!last||Math.abs(angle)>Math.abs(last.angle))last={m,angle};
    }
    if(last)emit();
  }
  function sections(chain,leg,at,indices){
    const same=(a,b)=>a&&b&&a[0]===b[0]&&a[1]===b[1];
    const coords=leg.geometry.coordinates;
    let cursor=0,count=0;
    for(const s of leg.timeSections||[]){
      const c=s.cue,part=s.coordinates;
      if(!part?.length||!same(coords[cursor],part[0])||!part.every((p,i)=>same(coords[cursor+i],p)))break;
      const m=indices[cursor];
      cursor+=part.length-1;
      if(!c||!same(c.location,part[0])||!["osrm","valhalla"].includes(c.provider)||
        !(s.seconds>=0&&s.distanceMeters>=0))continue;
      count++;
      if(["depart","arrive"].includes(c.kind)||m>=chain.length||s.ferry&&m===at)continue;
      const kind=["left","right"].includes(c.kind)?c.kind:"neutral";
      const text=c.instruction||(kind==="left"?"Links abbiegen":kind==="right"?"Rechts abbiegen":"Route folgen");
      cue(chain,m,kind,text,c.provider==="osrm"?"OSRM":"Valhalla",{
        street:c.street,quality:"provider",type:c.type,modifier:c.modifier||null});
    }
    return count>0&&cursor===coords.length-1;
  }
  function journey(data,{mode=data.mode||"pedestrian",reverse=false}={}){
    const path=Array.isArray(data.chains);
    if(!Object.hasOwn(profiles,mode)||!path&&(reverse||data.mode!==mode||data.failed||data.loading))
      throw Error("Keine bereite Route.");
    const chains=[],warnings=new Set();
    if(path){
      const gaps=new Set(data.trackGaps);
      const real=data.chains.filter((points,i)=>!gaps.has(i)&&points.length>=2);
      if(reverse)real.reverse();
      for(const part of real){
        const c=chainAt(chains.length);
        for(const p of reverse?[...part].reverse():part)append(c,p);
        if(c.length<=0)continue;
        turns(c,0,c.length,mode==="pedestrian"?15:mode==="bicycle"?25:40,"Pfadgeometrie");
        chains.push(c);
      }
    }else{
      for(const leg of data.legs||[]){
        const coords=leg.geometry?.coordinates;
        if(!coords?.length)throw Error("Teilstrecke fehlt.");
        let c=chains.at(-1);
        if(!c||geo.distance(c.points.at(-1),[coords[0][1],coords[0][0]])>.01){
          c=chainAt(chains.length);chains.push(c);
        }
        const start=c.length;
        const indices=coords.map(([lng,lat])=>{append(c,[lat,lng]);return c.length;});
        if(start===c.length)continue;
        if(leg.ferry)cue(c,start,"ferry","Fähre nehmen","Route",{quality:"route",street:leg.ferryName||""});
        const before=c.cues.length;
        if(!sections(c,leg,start,indices)){
          warnings.add("Manöver fehlen teilweise. Geometrische Hinweise beachten.");
          if(before===c.cues.length&&!leg.ferry)turns(c,start,c.length,25,"Routengeometrie");
        }
        c.times.push({start,end:c.length,seconds:Number.isFinite(leg.durationSeconds)&&leg.durationSeconds>0?leg.durationSeconds:null});
        if(leg.toId&&!leg.toFlag&&leg.toId!==data.targetId&&data.waypointIds?.includes(leg.toId))
          cue(c,c.length,"waypoint","Zwischenziel","Route",{quality:"role",roleId:leg.toId});
      }
    }
    if(!chains.length||chains.some(c=>!c.length))throw Error("Keine zusammenhängende Strecke vorhanden.");
    const sourceKind=path?"path":"route";
    for(const c of chains){
      const end=c===chains.at(-1);
      cue(c,c.length,end?"goal":"gap",end?"Ziel":"Ende des Abschnitts",path?"Pfad":"Route",
        {quality:"role",roleId:end?data.targetId||null:null});
      c.cues.sort((a,b)=>a.along-b.along).forEach((t,i)=>{t.id="stage-1:"+c.index+":"+i;});
    }
    const stage={id:"stage-1",sourceKind,mode,profile:path?mode:data.activeProfile||data.profile||mode,
      timeProfile:data.timeProfile||null,variant:data.selectedVariant??null,reverse,chains,
      originalId:data.id||data.startId||null,revision:data.revision??data.updatedAt??null,
      title:path?data.name||"Gespeicherter Pfad":"Berechnete Route",length:chains.reduce((n,c)=>n+c.length,0)};
    if(!path&&data.routing){
      // A precise guide ends a flagged leg. Never promote a soft preference
      // to a required stop. Ambiguous soft projections stay preferences.
      const guides=data.routing.guides.map(g=>{
        const hits=chains.flatMap(c=>geo.matches(c,[g.lat,g.lng]).map(h=>({...h,chain:c.index})));
        hits.sort((a,b)=>a.cross-b.cross);
        return {...g,at:hits.length===1?{chain:hits[0].chain,along:hits[0].along}:null};
      });
      stage.routing={...data.routing,stops:data.routing.stops.map(s=>({...s})),guides};
    }
    return freeze({version:1,coordinates:"WGS84 lat,lng",units:"m,s",stages:[stage],warnings:[...warnings]});
  }
  function areas(plan){
    return plan.stages.map(stage=>({kind:"corridor",radiusMeters:profiles[stage.mode].radius,
      chains:stage.chains.map(c=>c.points)}));
  }
  function remainingTime(chain,m){
    if(!chain.times.length||chain.times.some(t=>t.seconds==null))return null;
    return chain.times.reduce((s,t)=>s+t.seconds*geo.clamp((t.end-m)/(t.end-t.start),0,1),0);
  }
  const api={journey,areas,remainingTime,freeze,profiles:freeze(profiles)};
  root.Pin2MapNavigationPlan=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(globalThis);
