"use strict";
(function(root){
  const geo=root.Pin2MapNavigationGeometry||require("./navigation-geometry.js");
  const plan=root.Pin2MapNavigationPlan||require("./navigation-plan.js");
  const validSeconds=n=>Number.isInteger(n)&&n>=15&&n<=180&&n%15===0;
  const fraction=(meters,range)=>meters<=0?1:range>0?geo.clamp(1-meters/range,0,1):0;
  function scale(speed,seconds){
    const m=speed*seconds,step=m<150?5:m<500?25:m<1000?50:100;
    return Math.max(step,Math.round(m/step)*step);
  }
  // A given distance always covers the same pixels for this profile and setting.
  const extent=(stage,seconds)=>scale(plan.profiles[stage.mode].speed,seconds);
  function initial(stage,entry={chain:0,along:0},seconds=60){
    const c=stage.chains[entry.chain],m=entry.along;
    if(!c||!Number.isFinite(m)||m<0||m>=c.length||!validSeconds(seconds))throw Error("Ungültiger Einstieg.");
    const speed=plan.profiles[stage.mode].speed;
    return {state:"locating",chain:c.index,along:m,seconds,range:scale(speed,seconds),speed,
      next:c.cues.findIndex(t=>t.along>=m),lastTime:null,entry:m,started:false,seen:-1,near:0,away:0};
  }
  function suspend(s,state="uncertain",reason="GPS unterbrochen"){
    return {...s,state,reason,choices:null,near:0,away:0,passing:null,passed:null,
      deviation:null,previous:null,recover:s.started};
  }
  function accept(s,choice){
    return {...suspend(s,"locating","Standort bestätigen"),jump:false,confirmed:choice.along};
  }
  const reliable=(f,now,p)=>f&&geo.valid([f.lat,f.lng])&&Number.isFinite(f.accuracy)&&
    f.accuracy>0&&f.accuracy<=p.accuracy&&Number.isFinite(f.time)&&f.time<=now+1000&&now-f.time<=15000;
  function measured(s,f,profile,point,dt){
    if(Number.isFinite(f.speed)&&f.speed>=0&&f.speed<=profile.max){
      return f.speed===0||s.measured==null?f.speed:s.measured*.5+f.speed*.5;
    }
    if(!s.previous||dt<.5||dt>15)return null;
    const d=geo.distance(s.previous,point);
    return d>Math.max(3,f.accuracy+(s.accuracy||f.accuracy))&&d/dt<=profile.max?d/dt:null;
  }
  function movement(s,fix,profile){
    const speed=fix.measured>.4?fix.measured:s.speed;
    const target=s.speed*.78+.22*geo.clamp(speed,s.speed*.5,s.speed*2);
    const proposed=scale(target,s.seconds);
    return {speed:target,range:Math.abs(proposed-s.range)>s.range*.14?proposed:s.range};
  }
  function fix(stage,s,f,now){
    if(["paused","arrived","gap","ended","resume"].includes(s.state)||s.choices?.length)return s;
    const profile=plan.profiles[stage.mode],chain=stage.chains[s.chain];
    if(!reliable(f,now,profile))return suspend(s);
    if(f.time<=s.sampleTime)return s;
    const point=[f.lat,f.lng];
    if(s.previous&&f.time-s.sampleTime>15000)s=suspend(s);
    const dt=(f.time-(s.sampleTime??f.time))/1000;
    const allowed=profile.max*dt+2*f.accuracy+8;
    if(s.previous&&geo.distance(s.previous,point)>allowed)
      return {...suspend(s,"uncertain","Standortsprung"),jump:true,sampleTime:f.time};
    const acquiring=!s.started||s.recover;
    const anchor=s.confirmed??(!s.started?s.entry:s.along);
    const limit=Math.max(profile.off,1.35*f.accuracy);
    const radius=s.confirmed!=null||!s.started?limit:s.recover?Infinity:Math.max(limit,allowed);
    const candidates=geo.matches(chain,point,{...f,anchor,window:radius});
    const best=candidates[0];
    const sample={...s,sampleTime:f.time,previous:point,passed:null};
    // A discontinuity in a live stream is not a deliberate restart. Repeated
    // measurements at the remote end cannot silently advance the journey.
    if(s.jump&&s.started&&best&&best.cross<=limit&&Math.abs(best.along-s.along)>limit){
      return {...suspend(sample,"uncertain","Standortsprung prüfen"),choices:[
        ...candidates,{along:s.along,point:geo.pointAt(chain,s.along),wait:true}]};
    }
    if(!s.started&&geo.distance(point,geo.pointAt(chain,s.entry))>limit)
      return {...sample,state:"locating",near:0,reason:"Einstieg noch nicht erreicht"};
    if(!best||best.cross>limit){
      const closest=best||geo.matches(chain,point,f)[0];
      if(!closest||closest.cross<=limit){
        return {...suspend(sample,"uncertain","Zuordnung prüfen"),choices:geo.matches(chain,point,f)};
      }
      const away=s.away+1;
      return {...sample,near:0,away,passing:null,state:away>=2?"off":"uncertain",
        reason:away>=2?"Abweichung":"Position prüfen",deviation:away>=2?{point,to:closest.point,meters:closest.cross}:null};
    }
    if(candidates.length>1&&s.confirmed==null&&s.started){
      return {...suspend(sample,"uncertain","Mehrere mögliche Positionen"),choices:candidates};
    }
    if((acquiring||s.away||s.state==="uncertain"||s.state==="off")&&s.near<1){
      return {...sample,state:"uncertain",reason:"Standort bestätigen",near:1,away:0,passing:null};
    }
    const backward=best.along<s.along-Math.max(f.accuracy,7);
    if(backward&&!acquiring){
      return {...sample,state:"uncertain",reason:"Entgegen der Richtung",near:0,passing:null,
        choices:[best,{along:s.along,point:geo.pointAt(chain,s.along),wait:true}]};
    }
    const along=acquiring?best.along:Math.max(s.along,best.along);
    let next=s.next,passed=null,passing=null;
    if(acquiring&&s.started){
      next=chain.cues.findIndex(t=>t.along>=along);
      if(next<0)next=chain.cues.length-1;
    }
    const cue=chain.cues[next],end=next===chain.cues.length-1;
    let state="active",seen=s.seen;
    const tolerance=Math.min(10,(chain.length-s.entry)/3,Math.max(3,f.accuracy));
    const atEnd=end&&along>=chain.length-tolerance&&geo.distance(point,chain.points.at(-1))<=tolerance;
    if(end?atEnd:along>=cue.along){
      if(s.passing===next&&!acquiring){
        if(next>seen){passed=next;seen=next;}
        if(end)state=cue.kind==="gap"?"gap":"arrived";
        else next++;
      }else if(!end||s.started&&s.along>s.entry&&s.approached)passing=next;
    }
    const value=measured(s,f,profile,point,dt);
    if(s.pendingSeconds&&s.approach?.index!==(passed??next)){
      s={...s,seconds:s.pendingSeconds,pendingSeconds:null,range:scale(s.speed,s.pendingSeconds)};
    }
    // Only the camera needs the same filtered observation for both
    // sources. Preserve the replay ruler's existing speed input.
    const replay=f.simulated&&Number.isFinite(f.speed)&&f.speed>=0&&f.speed<=profile.max;
    const motion=movement(s,{measured:replay?f.speed:value},profile);
    // The time horizon only arms the bar. Anchor it to the first distance
    // actually shown, including after a one-fix passage of the previous cue.
    const index=passed??next;
    const distance=Math.max(0,chain.cues[index].along-along);
    let approach=s.approach?.index===index?s.approach:null;
    if(approach&&distance>approach.meters+.001)approach=null;
    if(!approach&&distance>0&&distance<=motion.range+.001)approach={index,meters:distance};
    // Speech may start beyond the visible ruler. Only credit distance since
    // the first observation on that ruler, including after a missed sample.
    const axis=extent(stage,s.seconds);
    if(approach&&approach.meters>axis+.001){
      if(approach.visible!=null&&distance>approach.visible+.001)approach={index,meters:approach.meters};
      if(approach.visible==null&&distance>0&&distance<=axis+.001)approach={...approach,visible:Math.min(distance,axis)};
    }
    return {...sample,...motion,measured:value,approach,along,state,next,passed,passing,seen,near:2,away:0,
      started:true,jump:false,recover:false,confirmed:null,reason:null,deviation:null,lastTime:f.time,
      approached:s.approached||chain.length-along>2*tolerance};
  }
  function display(stage,s){
    const chain=stage.chains[s.chain],cue=chain.cues[s.passed??s.next];
    const meters=s.passed!=null||s.state==="arrived"||s.state==="gap"?0:Math.max(0,cue.along-s.along);
    const remaining=chain.length-s.along;
    const seconds=plan.remainingTime(chain,s.along);
    const axis=extent(stage,s.seconds);
    const anchor=s.approach?.index===(s.passed??s.next)?s.approach:null;
    const start=anchor?.meters<=axis+.001?Math.min(axis,anchor.meters):anchor?.visible;
    const range=start??(s.started&&meters>0?meters:null);
    const street=chain.segments?.findLast(part=>part.along<=s.along)?.street||"";
    const expanded=!!anchor||["arrived","gap"].includes(s.state)||s.passed!=null||s.passing!=null;
    return {cue,street,expanded,meters,axis,active:start??0,range,fraction:fraction(meters,range),remaining,
      seconds,eta:seconds!=null&&s.lastTime&&s.state==="active"?s.lastTime+seconds*1000:null};
  }
  const api={validSeconds,initial,fix,display,suspend,accept,fraction,scale,reliable};
  root.Pin2MapNavigationProgress=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(globalThis);
