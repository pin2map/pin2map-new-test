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
    return {index,points:[],offsets:[],length:0,cues:[],segments:[],times:[]};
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
      // A bend spread over a long arc has little change on the inner chords.
      const close=span*.42;
      const sharp=geo.wrap(geo.bearing(points[i],geo.pointAt(chain,m+close))-
        geo.bearing(geo.pointAt(chain,m-close),points[i]));
      if(sharp/angle<.66||Math.abs(sharp)<30)continue;
      if(last&&(m-last.m>span*1.6||m-last.m>=span&&Math.abs(angle)>65&&Math.abs(last.angle)>65)){emit();last=null;}
      if(!last||Math.abs(angle)>Math.abs(last.angle))last={m,angle};
    }
    if(last)emit();
  }
  // Road names describe the segment after a step. Keep them independently
  // of decisions, including departure, name changes and silent continuations.
  function decision(c){
    const val=c.provider==="valhalla"||c.source==="Valhalla";
    const type=val?({7:"new name",8:"continue",9:"turn",10:"turn",11:"turn",12:"uturn",13:"uturn",
      14:"turn",15:"turn",16:"turn",17:"on ramp",18:"on ramp",19:"on ramp",20:"off ramp",21:"off ramp",
      22:"fork",23:"fork",24:"fork",25:"merge",26:"roundabout",27:"exit roundabout",28:"ferry",29:"exit ferry",
      37:"merge",38:"merge",39:"elevator",40:"steps",41:"escalator"})[c.type]:c.type;
    const side=val?([9,10,11,18,20,23,37].includes(c.type)?"right":
      [14,15,16,19,21,24,38].includes(c.type)?"left":null):/(left|right)$/.exec(c.modifier)?.[1];
    const direction=side||(["left","right"].includes(c.kind)?c.kind:null);
    const word=direction==="left"?"Links":direction==="right"?"Rechts":"";
    if(["depart","arrive","new name","notification"].includes(type))return;
    if(type==="uturn"||c.modifier==="uturn")return {kind:"uturn",text:"Wenden"};
    if(type==="continue"&&!c.choice||val&&c.type!=null&&!type)return;
    const text={
      "fork":word?word+" halten":"An der Gabelung geradeaus",
      "merge":word?word+" einfädeln":"Einfädeln",
      "on ramp":word?word+" auffahren":"Auffahrt nehmen",
      "off ramp":word?word+" abfahren":"Ausfahrt nehmen",
      "ramp":"Rampe nehmen","use lane":"Fahrspur beachten",
      "roundabout":c.exit?"Im Kreisverkehr "+c.exit+". Ausfahrt nehmen":"In den Kreisverkehr einfahren",
      "roundabout turn":word?"Im Kreisverkehr "+word.toLowerCase()+" abbiegen":"Kreisverkehr durchfahren",
      "rotary":c.exit?"Im Kreisverkehr "+c.exit+". Ausfahrt nehmen":"In den Kreisverkehr einfahren","exit roundabout":"Kreisverkehr verlassen",
      "exit rotary":"Kreisverkehr verlassen","ferry":"Fähre nehmen","exit ferry":"Fähre verlassen",
      "steps":"Treppe nehmen","escalator":"Rolltreppe nehmen","elevator":"Aufzug nehmen"
    };
    if(Object.hasOwn(text,type)){
      const circle=["roundabout","rotary","roundabout turn","exit roundabout","exit rotary"].includes(type);
      return {kind:circle?"circle":direction||"decision",text:text[type]};
    }
    if(direction&&(!type||["turn","continue","end of road"].includes(type)))
      return {kind:direction,text:word+" abbiegen"};
  }
  function distinct(prev,item){
    if(!prev||prev.quality!=="provider")return true;
    if(prev.kind==="circle"&&item.kind==="circle"&&prev.exit&&
      ["exit roundabout","exit rotary",27].includes(item.type))return false;
    return item.along-prev.along>1||item.kind!==prev.kind;
  }
  function migrate(data,state){
    if(data.cueVersion===2)return data;
    const stages=data.stages.map(stage=>({...stage,chains:stage.chains.map(chain=>{
      if(!chain.cues.some(c=>c.quality==="provider"))return chain;
      const cues=[],segments=[],indices=[];
      for(const c of chain.cues){
        let item=c;
        if(c.quality==="provider"){
          segments.push({along:c.along,street:c.street||""});
          const normalized=decision(c);
          if(!normalized){indices.push(null);continue;}
          item={...c,...normalized};
          if(!distinct(cues.at(-1),item)){indices.push(null);continue;}
        }
        indices.push(cues.length);cues.push(item);
      }
      if(state&&chain.index===state.chain){
        const next=state.next;
        state.next=indices.slice(next).find(i=>i!=null)??cues.length-1;
        state.seen=indices.slice(0,state.seen+1).filter(i=>i!=null).at(-1)??-1;
        if(state.approach){
          const index=indices[state.approach.index];
          state.approach=index===state.next?{...state.approach,index}:null;
        }
      }
      return {...chain,cues,segments};
    })}));
    // Retained cues keep their original IDs for already delivered events.
    return {...data,stages,cueVersion:2};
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
      if(m<chain.length)chain.segments.push({along:m,street:c.street||""});
      if(["depart","arrive"].includes(c.kind)||m>=chain.length||s.ferry&&m===at)continue;
      const item=decision(c);
      if(!item||!distinct(chain.cues.at(-1),{...c,...item,along:m}))continue;
      cue(chain,m,item.kind,item.text,c.provider==="osrm"?"OSRM":"Valhalla",{
        street:c.street,quality:"provider",type:c.type,exit:c.exit,modifier:c.modifier||null});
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
    return freeze({version:1,cueVersion:2,coordinates:"WGS84 lat,lng",units:"m,s",stages:[stage],warnings:[...warnings]});
  }
  function areas(plan){
    return plan.stages.map(stage=>({kind:"corridor",radiusMeters:profiles[stage.mode].radius,
      chains:stage.chains.map(c=>c.points)}));
  }
  function remainingTime(chain,m){
    if(!chain.times.length||chain.times.some(t=>t.seconds==null))return null;
    return chain.times.reduce((s,t)=>s+t.seconds*geo.clamp((t.end-m)/(t.end-t.start),0,1),0);
  }
  const api={journey,migrate,decision,areas,remainingTime,freeze,profiles:freeze(profiles)};
  root.Pin2MapNavigationPlan=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(globalThis);
