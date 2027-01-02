"use strict";
(function(root){
  const geo=root.Pin2MapNavigationGeometry||require("./navigation-geometry.js");
  const plan=root.Pin2MapNavigationPlan||require("./navigation-plan.js");
  const tuning={
    car:{minimum:60,detail:78,lead:14,near:55},
    bicycle:{minimum:60,detail:48,lead:15,near:22},
    pedestrian:{minimum:55,detail:30,lead:22,near:10}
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
  // Distances are real metres ahead of the marker, never scale-bar lengths.
  function framing(stage,s,speed,old,angle,options){
    const t=tuning[stage.mode],chain=stage.chains[s.chain],cue=chain.cues[s.next];
    const meters=Math.max(0,cue.along-s.along);
    const base=Math.max(t.minimum,speed*25);
    const complex=cue.kind==="circle"||cue.kind==="uturn"||["off ramp",20,21].includes(cue.type);
    const detail=Math.min(base,Math.max(t.detail,speed*(complex?6:3.5)));
    const lead=Math.max(detail*1.25,speed*t.lead);
    const close=s.state==="active"&&meters<lead;
    const pixels=Math.max(40,options.pixels||200);
    let span=base;
    if(close){
      const u=geo.clamp((meters-detail*.3)/(lead-detail*.3),0,1);
      span=Math.min(base,Math.max(meters+detail*.27,detail+(base-detail)*u*u*(3-2*u)));
      // At a bend or in north-up mode the road may run to the side or
      // backwards. Fit the decision through the usable screen edges.
      if(options.width&&options.rear){
        for(const portion of [.33,.67,1]){
          const target=geo.pointAt(chain,s.along+meters*portion);
          const origin=s.previous,rad=(geo.bearing(origin,target)-angle)*Math.PI/180;
          const d=geo.distance(origin,target);
          const east=d*Math.sin(rad),ahead=d*Math.cos(rad);
          const side=Math.max(36,options.width/2-(east<0?98:67));
          span=Math.max(span,Math.abs(east)*pixels/side,ahead<0?-ahead*pixels/Math.max(28,options.rear-15):ahead+5);
        }
      }
    }
    // Avoid a zoom-out pulse at a closely spaced following decision.
    const chained=old.close&&old.index!==s.next&&meters<=Math.max(detail*1.5,speed*6);
    const hold=chained?old.span:old.index===s.next?old.hold:null;
    if(hold&&close)span=Math.min(span,Math.max(hold,detail,meters+detail*.27));
    return {span,close,hold,index:s.next,pixels};
  }
  function camera(stage,s,fix,old={},options={}){
    if(!["active","off"].includes(s.state)||s.jump||s.recover||!s.previous||!fix||s.sampleTime!==fix.time)return old;
    const point=s.previous,profile=plan.profiles[stage.mode];
    const distance=old.point?geo.distance(old.point,point):Infinity;
    const measured=s.measured??fix.speed;
    const moving=measured==null?distance>Math.max(3,fix.accuracy):measured>.4&&measured<=profile.max;
    if(old.point&&(!moving||distance<.5)&&!options.force)return old;
    // Keep the last reliable course independent of the display mode.
    // Reflow and compass toggles must not filter the same fix twice.
    let direction=old.direction??old.angle??0;
    if(moving&&old.time!==fix.time){
      const course=Number.isFinite(fix.heading)&&fix.heading>=0&&fix.heading<360?fix.heading:
        old.directionPoint&&geo.distance(old.directionPoint,point)>Math.max(5,fix.accuracy*1.5)?
          geo.bearing(old.directionPoint,point):null;
      if(course!=null){
        const delta=geo.wrap((course-direction)%360);
        if(Math.abs(delta)>2)direction+=old.oriented&&Math.abs(delta)<20?delta*.55:delta;
        old={...old,directionPoint:point,oriented:true};
      }
    }
    const angle=options.course?direction:0;
    const speed=moving&&measured>0?measured:old.speed||s.speed||profile.speed;
    const frame=framing(stage,s,speed,old,angle,options);
    const mpp=156543.03392*Math.cos(point[0]*Math.PI/180);
    let zoom=options.autoZoom?geo.clamp(Math.log2(mpp*frame.pixels/frame.span),1,19):undefined;
    if(old.zoom!=null&&Math.abs(zoom-old.zoom)<.035&&!options.force)zoom=old.zoom;
    return {...frame,speed,time:fix.time,point,angle,direction,oriented:old.oriented,zoom,directionPoint:old.directionPoint||point};
  }
  const api={camera,announcement,deviation,reentries};
  root.Pin2MapNavigationGuidance=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(globalThis);
