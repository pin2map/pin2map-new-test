"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const plan=require("../domain/navigation-plan.js");
const progress=require("../domain/navigation-progress.js");
const guide=require("../domain/navigation-guidance.js");
const Session=require("../application/navigation-session.js");
const geo=require("../domain/navigation-geometry.js");
const xy=(x,y=0)=>[x/111195,y/111195];
function route(type="continue",modifier="straight",m=10){
 const provider=typeof type==="number"?"valhalla":"osrm";
 const coordinates=[xy(0),xy(m),xy(m+1700),xy(m+1700,-200)];
 const timeSections=coordinates.slice(0,3).map((location,i)=>({
  coordinates:coordinates.slice(i,i+2),seconds:20,distanceMeters:100,
  cue:{provider,location,street:["Am Markt","Neue Straße","Zielweg"][i],
   type:[provider==="osrm"?"depart":1,type,provider==="osrm"?"turn":10][i],
   kind:["depart","neutral","right"][i],modifier:i===1?modifier:"right"}}));
 return plan.journey({mode:provider==="osrm"?"car":"bicycle",legs:[{geometry:{coordinates},timeSections,durationSeconds:120}]});
}
for(const [type,m] of [["continue",10],[8,37],["new name",10],["notification",30],[7,37],[312,37]]){
 test("K01 K02 no countdown for "+type+" at "+m+" m",()=>{
  const stage=route(type,"straight",m).stages[0],chain=stage.chains[0];
  let s=progress.initial(stage);
  for(const time of [1,1001])s=progress.fix(stage,s,{lat:0,lng:0,accuracy:2,time},time);
  const d=progress.display(stage,s);
  assert.deepEqual(chain.cues.map(c=>c.kind),["right","goal"]);
  assert.equal(d.street,"Am Markt");assert.equal(d.expanded,false);assert.equal(d.seconds,120);
  assert.equal(progress.display(stage,{...s,along:50}).street,"Neue Straße");
  assert.equal(guide.announcement(stage,s,0),null);
  assert.equal(guide.camera(stage,s,{time:1001,speed:s.speed},{},{pixels:500,autoZoom:true}).close,false);
 });
}
test("K24 no false speech confirmation",()=>{
 const s=new Session({onChange(){}});s.state={};s.record={simulation:true};
 s.speech={say(){return false;}};
 s.say({id:"test",priority:1,text:"Hinweis"});
 assert.ok(!s.state.spoken?.length);
});
test("K03 actionable neutral steps, unknown types and continuations",()=>{
 const osrm=(type,modifier,fields)=>plan.decision({provider:"osrm",type,modifier,kind:"neutral",...fields});
 const val=type=>plan.decision({provider:"valhalla",type,kind:"neutral"});
 assert.equal(osrm("fork","slight left").text,"Links halten");
 assert.equal(osrm("continue","right"),undefined);
 assert.equal(osrm("continue","left",{choice:true}).kind,"left");
 assert.equal(osrm("roundabout","right",{exit:3}).text,"Im Kreisverkehr 3. Ausfahrt nehmen");
 assert.equal(osrm("turn","uturn").kind,"uturn");
 assert.equal(osrm("unknown","left"),undefined);
 assert.equal(plan.decision({provider:"valhalla",type:815,kind:"right"}),undefined);
 assert.equal(plan.decision({provider:"valhalla",kind:"right"}).kind,"right");
 assert.deepEqual([9,13,16,19,20,22,23,24,26,27].map(v=>val(v).text),
  ["Rechts abbiegen","Wenden","Links abbiegen","Links auffahren","Rechts abfahren",
   "An der Gabelung geradeaus","Rechts halten","Links halten","In den Kreisverkehr einfahren","Kreisverkehr verlassen"]);
});
test("K04 gradual arc, adjacent sharp changes, reverse and real gap",()=>{
 const arc=Array.from({length:31},(_,i)=>xy(60*Math.sin(i*.05),60*Math.cos(i*.05)).reverse());
 const source={chains:[arc,[xy(0),xy(60),xy(60,20),xy(120,20)].map(p=>p.reverse())]};
 const snapshot=JSON.stringify(source);
 const list=reverse=>plan.journey(source,{reverse}).stages[0].chains.map(c=>c.cues.map(t=>t.kind));
 assert.deepEqual(list(false),[["gap"],["left","right","goal"]]);
 assert.deepEqual(list(true),[["left","right","gap"],["goal"]]);
 assert.equal(JSON.stringify(source),snapshot);
});
test("K09 K28 v561 migration preserves active and frozen scales and event IDs",async()=>{
 const data=structuredClone(route());delete data.cueVersion;
 const c=data.stages[0].chains[0],turn=c.cues[0];
 turn.id="old:real";
 c.cues.unshift({...turn,id:"old:neutral",along:10,type:"continue",modifier:"straight",kind:"neutral"});
 const saved={version:2,id:"nav:old",journey:data,original:data,revision:3,reserved:true,
  progress:{chain:0,along:1050,next:1,seen:0,seconds:75,approach:{index:1,meters:670},spoken:["old:real"]},
  returnTo:{progress:{chain:0,along:2,next:0,seen:-1,approach:{index:0,meters:8}}}};
 const session=new Session({service:()=>({store:{navigation:()=>structuredClone(saved)}})});
 const copy=await session.saved();
 assert.equal(copy.journey.stages[0].chains[0].cues[0].id,"old:real");
 assert.deepEqual(copy.progress,{...saved.progress,seen:-1,next:0,approach:{index:0,meters:670}});
 assert.deepEqual(copy.returnTo.progress,{...saved.returnTo.progress,approach:null});
 assert.deepEqual(copy.original,copy.journey);assert.equal(copy.reserved,true);
 assert.equal(plan.migrate(copy.journey,copy.progress),copy.journey);
});
const stage=route().stages[0];
function frame(kmh,meters=1500,old={},heading=90,base=stage){
 const along=base.chains[0].cues[0].along-meters,time=(old.time||0)+1000;
 const previous=geo.pointAt(base.chains[0],along);
 const s={...progress.initial(base),along,previous,state:"active",sampleTime:time,measured:kmh/3.6};
 return guide.camera(base,s,{heading,time,speed:s.measured,accuracy:3},old,{course:true,autoZoom:true,pixels:420});
}
test("K11 K12 metric forecast, acceleration, braking, heading wrap and rest",()=>{
 for(const [kmh,m] of [[5,60],[20,139],[50,347],[120,833]])
  assert.ok(Math.abs(frame(kmh).span-m)<1);
 const a=frame(5,1500,{},358),b=frame(50,1490,a,2),c=frame(20,1460,b,NaN);
 assert.ok(Math.abs(a.angle-b.angle)<5&&b.zoom<a.zoom&&c.zoom>b.zoom);
 assert.equal(frame(0,1459,c,211),c);
 let s=progress.initial(stage);
 const fix=(time,speed,accuracy=3)=>s=progress.fix(stage,s,{lat:0,lng:0,accuracy,time,speed},time);
 fix(1000,null);fix(2000,500);assert.equal(s.measured,null);
 fix(3000,0);assert.equal(s.measured,0);
 fix(4000,5,100);assert.equal(s.state,"uncertain");
 assert.equal(guide.camera(stage,s,{time:4000},c),c);
});
test("K10 K13 K14 continuous approach and complex junction context",()=>{
 for(const [mode,kmh,detail] of [["car",50,78],["bicycle",20,48],["pedestrian",5,30]]){
  const points=[228,120,70,30,8].map(m=>frame(kmh,m,{},90,{...stage,mode}));
  assert.equal(points.at(-1).span,detail);
  for(const [i,p] of points.entries())if(i)assert.ok(p.span<=points[i-1].span);
 }
 const circle=route("roundabout").stages[0];
 assert.ok(frame(120,8,{},90,circle).span>=200);
 assert.equal(frame(50,8).zoom,19);
});
test("K23 K24 K25 late voice, failed/no start, bounded attempts, confirmed end and mute",()=>{
 const Speech=require("../adapters/navigation-speech.js");
 let now=0,refresh,u;
 const voices=[{lang:"de-DE",localService:false},{lang:"en-US",localService:true}];
 const synth={getVoices:()=>voices,speak(x){u=x;},cancel(){},addEventListener(_,fn){refresh=fn;}};
 const s=new Session({now:()=>now});s.record={simulation:true};s.state={};
 s.speech=new Speech(()=>{},synth,class{});
 const event={id:"3:turn",text:"Rechts",priority:1};
 assert.equal(s.say(event),false);
 voices.push({lang:"de-AT",localService:true});refresh();
 assert.equal(s.say(event),true);assert.equal(u.voice,voices[2]);
 u.onend();assert.equal(s.speech.available,false);assert.equal(s.state.spoken,undefined);
 refresh();assert.equal(s.say(event),false);now+=2000;s.say(event);
 u.onstart();u.onend();assert.deepEqual(s.state.spoken,["3:turn"]);
 const later={...event,id:"3:near"};
 s.options.speech=false;s.say(later);s.options.speech=true;assert.equal(s.say(later),false);
 const e={...event,id:"4:turn"};
 for(let i=0;i<2;i++){assert.equal(s.say(e),true);u.onerror();refresh();now+=3000;}
 assert.equal(s.say(e),false);assert.deepEqual(s.state.spoken,["3:turn"]);
});
test("K26 K27 elapsed time, stop, manual jump, pause and restart without writes",async()=>{
 for(const [mode,kmh] of [["pedestrian",5],["bicycle",20],["car",120]]){
  let t=1000;
  const s=new Session({runtime:{claim:async()=>()=>{},id:()=>"nav:test"},now:()=>t,
   service:()=>({store:{navigation:()=>null}}),onChange(){}});
  await s.start({journey:plan.journey({chains:[[[0,0],[0,.02],[.01,.02]]]}, {mode}),entry:{chain:0,along:0},simulation:true});
  s.tick();t+=250;s.tick();s.replayVelocity(kmh);t+=750;s.tick();
  assert.ok(Math.abs(s.replayAt-kmh/3.6*.75)<.001);
  s.replayVelocity(0);const pos=s.replayAt;t+=1000;s.tick();assert.equal(s.replayAt,pos);
  s.pause();s.replayVelocity(kmh);s.beforeTurn();assert.equal(s.state.state,"paused");
  assert.ok(s.replayAt>1800&&s.replayAt<2224);
  s.pause();t+=8000;s.tick();t+=250;s.tick();
  s.seek(0,true);assert.equal(s.replayAt,0);assert.equal(s.state.along,0);
  assert.equal(s.failure,null);
 }
});
test("Course K04 K15 identical fixes have the same camera at every speed",()=>{
 for(const mode of ["car","bicycle","pedestrian"]){
  const stage=plan.journey({chains:[[[0,0],[0,.02]]]}, {mode}).stages[0];
  const run=simulated=>{
   let state=progress.initial(stage),pose={};
   return [1,1,2,3,1,0,2].map((speed,i)=>{
    const fix={lat:0,lng:i/111195,speed,heading:90,time:1000+1000*i,accuracy:3,simulated};
    state=progress.fix(stage,state,fix,fix.time);
    pose=guide.camera(stage,state,fix,pose,{course:true,autoZoom:true,pixels:200});
    return [pose.span,pose.zoom,pose.angle,pose.speed];
   });
  };
  assert.deepEqual(run(true),run(false));
 }
});
test("Course K06 K07 K16 retain the last valid direction when stationary, even through north-up",()=>{
 const a=frame(50,1500,{},92);
 const fix={time:a.time+1000,speed:0,heading:266,accuracy:3};
 const s={...progress.initial(stage),previous:a.point,measured:0,along:210,sampleTime:fix.time,state:"active"};
 const update=(old,course)=>guide.camera(stage,s,fix,old,{course,force:true,autoZoom:true});
 const north=update(a,false);
 assert.equal(north.angle,0);
 assert.equal(update(north,true).angle,a.angle);
 assert.equal(update({},true).angle,0);
});
test("Course K12 replay heading stays on the incoming segment up to the corner",()=>{
 const s=new Session({now:()=>1,onChange(){}});
 const journey=plan.journey({chains:[[[0,0],[0,.01],[.01,.01]]]}, {mode:"car"});
 s.record={journey,simulation:true};s.state=progress.initial(s.stage);
 s.replaySpeed=10;s.replayAt=s.stage.chains[0].offsets[1]-.25;
 s.replayFix(1000);
 assert.ok(Math.abs(s.fix.heading-90)<.01,"Do not look through the corner: "+s.fix.heading);
 s.replayAt+=.25;s.replayFix(1250);assert.ok(Math.abs(s.fix.heading)<.01);
});
