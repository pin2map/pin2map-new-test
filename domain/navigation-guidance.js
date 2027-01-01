"use strict";
(function(root){
  const geo=root.Pin2MapNavigationGeometry||require("./navigation-geometry.js");
  const plan=root.Pin2MapNavigationPlan||require("./navigation-plan.js");
  const tuning={
    car:{context:14,detail:17,enter:330,near:55},
    bicycle:{context:15,detail:18,enter:150,near:22},
    pedestrian:{context:16,detail:19,enter:75,near:10}
  };
  function deviation(stage,s,now){
    if(s.state!=="off"||!s.started||s.away<2||s.jump||s.recover&&stage.sourceKind!=="path"||!s.previous||
      s.choices?.length||!s.deviation||now-s.sampleTime>15000)return false;
    const hits=geo.matches(stage.chains[s.chain],s.previous,{accuracy:s.accuracy});
    // A track may offer an explicit choice at a loop. A calculated
    // route needs a unique match even to arm automatic replanning.
    return (hits.length===1||stage.sourceKind==="path"&&hits.length>1)&&hits[0].cross>Math.max(plan.profiles[stage.mode].off,1.35*s.accuracy);
  }
  function reentries(stage,s){
    const chain=stage.chains[s.chain],last=s.along;
    const at=along=>{
      const point=geo.pointAt(chain,along),ahead=geo.pointAt(chain,Math.min(chain.length,along+10));
      return {point,along,chain:s.chain,heading:(geo.bearing(point,ahead)+360)%360,skip:along-last};
    };
    return [at(last),...geo.matches(chain,s.previous,{accuracy:s.accuracy})
      .filter(h=>h.along>last+3&&h.along<chain.length-3).map(h=>at(h.along))];
  }
  function announcement(stage,s,revision,returning){
    const prefix=revision+":"+s.chain+":";
    if(s.state==="arrived")return returning?null:{id:prefix+"end",text:"Ziel erreicht",priority:3};
    if(s.state==="off")return {id:prefix+"off:"+s.incident,priority:3,
      text:stage.sourceKind==="path"?"Vom Pfad abgewichen":"Von der Route abgewichen"};
    if(s.state!=="active"||s.passed!=null||s.approach?.index!==s.next)return null;
    const cue=stage.chains[s.chain].cues[s.next],m=cue.along-s.along;
    if(m<=0)return null;
    const limit=tuning[stage.mode].near;
    const id=prefix+cue.id;
    const instruction=returning&&cue.kind==="goal"?"Wiedereinstieg":cue.text;
    if(m<=limit)return {id:id+":near",text:instruction,priority:2};
    if(m<limit+Math.max(3,s.speed*5))return null;
    const amount=m>=1000?(m/1000).toLocaleString("de-DE",{maximumFractionDigits:1})+" Kilometern":Math.round(m)+" Metern";
    return {id:id+":early",text:"In "+amount+". "+instruction,priority:1};
  }
  function camera(stage,s,fix,old={},options={}){
    if(!["active","off"].includes(s.state)||s.jump||s.recover||!s.previous||!fix||s.sampleTime!==fix.time)return old;
    const point=s.previous,t=tuning[stage.mode],chain=stage.chains[s.chain];
    const distance=old.point?geo.distance(old.point,point):Infinity;
    const moving=fix.speed==null?distance>Math.max(3,fix.accuracy):fix.speed>.5&&fix.speed<=plan.profiles[stage.mode].max;
    if(old.point&&(!moving||distance<.8)&&!options.force)return old;
    let angle=options.course?old.angle||0:0;
    if(options.course&&moving&&old.time!==fix.time){
      const course=Number.isFinite(fix.heading)&&fix.heading>=0&&fix.heading<360?fix.heading:
        old.directionPoint&&geo.distance(old.directionPoint,point)>Math.max(5,fix.accuracy*1.5)?
          geo.bearing(old.directionPoint,point):null;
      if(course!=null){
        const delta=geo.wrap(course-angle);
        if(Math.abs(delta)>3)angle+=old.oriented?geo.clamp(delta*.45,-40,40):delta;
        old={...old,directionPoint:point,oriented:true};
      }
    }
    const cue=chain.cues[s.next],meters=cue.along-s.along;
    const lead=t.enter+Math.min(t.enter,s.speed*4);
    const close=s.state==="active"&&meters<lead*(old.close?1.35:1);
    // Fit forward geometry, allowing for the left rail and the lower GPS anchor.
    let target=t.context;
    if(close){
      const span=Math.max(25,meters+Math.min(t.enter,(chain.cues[s.next+1]?.along??cue.along)-cue.along));
      const z=Math.log2(156543*Math.cos(point[0]*Math.PI/180)*Math.max(45,options.pixels||100)/span);
      target=geo.clamp(Math.floor(z),t.context,t.detail);
    }
    let zoom=old.zoom,changed=old.changed;
    if(options.autoZoom){
      // Resizing is not a new movement sample. Never zoom further in on
      // the same fix. A shrinking viewport may need immediate context.
      if(old.time===fix.time&&zoom!=null){
        if(target<zoom&&options.force){zoom=target;changed=fix.time;}
      }else if(zoom==null||target!==zoom&&fix.time-changed>=4500){
        zoom=zoom==null?target:zoom+geo.clamp(target-zoom,-1,1);
        changed=fix.time;
      }
    }else zoom=undefined;
    return {time:fix.time,point,angle,oriented:old.oriented,zoom,changed,close,directionPoint:old.directionPoint||point};
  }
  const api={camera,announcement,deviation,reentries};
  root.Pin2MapNavigationGuidance=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(globalThis);
