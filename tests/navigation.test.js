"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const geo=require("../domain/navigation-geometry.js");
const plan=require("../domain/navigation-plan.js");
const progress=require("../domain/navigation-progress.js");
const Session=require("../application/navigation-session.js");
const {CarRoutingProvider,valhallaTrip}=require("../adapters/routing/car-routing-provider.js");
const {joinFlagLegs,splitFerryLegs}=require("../domain/active-car-route.js");
const {LiveGps}=require("../ui/live-gps.js");
const unit=180/Math.PI/6371000;
const xy=(x,y=0)=>[y*unit,x*unit];
const path=(points,mode="bicycle")=>plan.journey({chains:[points]},{mode}).stages[0];
const close=(a,b,t=.01)=>assert.ok(Math.abs(a-b)<t,a+" expected "+b);
function drive(stage,entry){
  let s=progress.initial(stage,entry),time=0;
  return {get s(){return s;},set s(value){s=value;},
    move(x,y=0,extra={}){
      time+=1000;
      const [lat,lng]=xy(x,y);
      return s=progress.fix(stage,s,{lat,lng,accuracy:3,time,speed:5,...extra},time);
    }};
}
test("N01 OSRM steps use exact selected geometry after guide joins",async()=>{
  const coords=[[9,48],[9.001,48],[9.001,47.999]];
  const steps=["depart","turn","arrive"].map((type,i)=>({name:"Weg",duration:20,distance:80,
    geometry:{coordinates:coords.slice(i,i+2)},maneuver:{type,modifier:"right",location:coords[i]}}));
  const provider=new CarRoutingProvider({fetchImpl:async()=>({ok:true,json:async()=>({routes:[{
    geometry:{type:"LineString",coordinates:coords},legs:[{steps}],duration:40,distance:160}]})})});
  const result=await provider.calculate({waypoints:[{lat:48,lng:9},{lat:47.999,lng:9.001}]});
  const source={mode:"car",selectedVariant:2,legs:joinFlagLegs([{geometry:{coordinates:[[8.99,48],coords[0]]},
    durationSeconds:60,distanceMeters:800,toFlag:true,toId:"guide"},{...result,fromFlag:true,toId:"via"}]),waypointIds:["via"]};
  const before=JSON.stringify(source),stage=plan.journey(source).stages[0],chain=stage.chains[0];
  assert.equal(stage.variant,2);
  assert.deepEqual(chain.cues.map(t=>t.kind),["right","waypoint","goal"]);
  assert.deepEqual(chain.cues[0].position,[48,9.001]);
  assert.equal(chain.cues[0].street,"Weg");
  assert.equal(chain.cues[0].along,chain.offsets[2]);
  assert.equal(JSON.stringify(source),before);
  assert.equal(plan.remainingTime(chain,0),100);
  steps[1].maneuver.location=[4,5];
  const invalid=await provider.calculate({waypoints:[{lat:48,lng:9},{lat:47.999,lng:9.001}]});
  assert.equal(invalid.timeSections[1].cue,undefined);
});
test("N01 Valhalla ferry split, silent unknown, all modes and legacy",()=>{
  // Three equal eastbound segments at the equator, encoded at precision six.
  const trip={summary:{length:.3,time:70},legs:[{shape:"???o}@?o}@?o}@",
    maneuvers:[28,29,312].map((type,i)=>({type,time:20,length:.1,begin_shape_index:i,end_shape_index:i+1,
      street_names:["Fähre"],instruction:i===2?"Falsche Anweisung":"Weiter"}))}]};
  for(const mode of ["car","bicycle","pedestrian"]){
    const raw=valhallaTrip(trip,{mode,profile:"normal"});
    const legs=splitFerryLegs([raw]);
    assert.equal(legs.length,2);
    const c=plan.journey({mode,legs}).stages[0].chains[0];
    assert.deepEqual(c.cues.map(t=>t.kind),["ferry","decision","goal"]);
    assert.equal(c.cues[1].text,"Fähre verlassen");
    assert.ok(!c.cues.some(t=>t.text==="Route folgen"||t.text==="Falsche Anweisung"));
    assert.equal(c.segments.at(-1).along,c.offsets[2]);
    assert.ok(plan.journey({mode,legs:[{geometry:raw.geometry}]}).warnings.length);
  }
  assert.throws(()=>plan.journey({mode:"transit",legs:[]}));
});
test("N02 original preserved, gaps excluded, reverse cues, entry, noise",()=>{
  const track={id:"t",chains:[[xy(0),xy(100),xy(100,80)],[xy(100,80),xy(800)],[xy(800),xy(900)]],trackGaps:[1]};
  const before=JSON.stringify(track);
  const a=plan.journey(track),b=plan.journey(track,{reverse:true});
  assert.equal(JSON.stringify(track),before);
  assert.equal(a.stages[0].chains[0].cues[0].kind,"left");
  assert.equal(b.stages[0].chains[1].cues[0].kind,"right");
  close(a.stages[0].length,280);
  assert.equal(a.stages[0].chains[0].cues.at(-1).kind,"gap");
  assert.throws(()=>a.stages[0].chains[0].points[0][0]=42);
  assert.equal(progress.initial(a.stages[0],{chain:0,along:120}).next,1);
  assert.equal(path(Array.from({length:1100},(_,i)=>xy(i,i%2))).chains[0].cues.length,1);
});
test("N03 geodesic projections, date line, long track, parallel return, crossing",()=>{
  const c=path([[0,179],[0,179],[0,-179]]).chains[0];
  const hit=geo.matches(c,[1,180])[0];close(hit.cross,111194.93);close(hit.along,c.length/2);
  assert.equal(c.points.length,2);
  assert.equal(geo.matches(c,[NaN,0]).length,0);
  const turn=path([xy(0),xy(300),xy(300,8),xy(0,8)]).chains[0];
  assert.equal(geo.matches(turn,xy(40,4)).length,2);
  assert.equal(geo.matches(turn,xy(40,4),{heading:90,speed:5}).length,1);
  close(geo.matches(turn,xy(40,7),{anchor:40,window:50})[0].along,40);
  const cross=path([xy(0),xy(300,300),xy(0,300),xy(300)]).chains[0];
  assert.equal(geo.matches(cross,xy(150,150)).length,2);
  const large=path(Array.from({length:30000},(_,i)=>xy(i))).chains[0];
  close(geo.matches(large,xy(15000,3))[0].along,15000);
});
test("N04 invalid, stale, abrupt or reverse observations cannot advance",()=>{
  const d=drive(path([xy(0),xy(600)]));
  d.move(0);d.move(0);d.move(16);
  const before=d.s.along;
  assert.equal(d.move(3).state,"uncertain");
  assert.ok(d.s.choices.length);
  d.s=progress.accept(d.s,d.s.choices[1]);
  d.move(16);d.move(16);
  for(const f of [{accuracy:100},{time:-50000},{lat:NaN}]){
    assert.equal(d.move(600,0,f).state,"uncertain");close(d.s.along,before);
  }
  d.move(16);d.move(16);assert.equal(d.move(600).state,"uncertain");close(d.s.along,before);
});
test("N04 sustained GPS jump requires explicit relocation, a short stage can finish",()=>{
  const d=drive(path([xy(0),xy(600)]));
  for(const x of [0,0,10,599,600,600,600])d.move(x);
  assert.equal(d.s.state,"uncertain");close(d.s.along,10);
  assert.ok(d.s.choices?.some(c=>c.wait));
  const short=drive(path([xy(0),xy(6)],"pedestrian"));
  for(const x of [0,0,0,2,4,6,6])short.move(x);
  assert.equal(short.s.state,"arrived");
});
test("N05 range, passage and loop goal need confirmed forward movement",()=>{
  assert.deepEqual([300,150,0].map(m=>progress.fraction(m,300)),[0,.5,1]);
  const stage=path([xy(0),xy(100),xy(100,100),xy(0,100),xy(0)]);
  const d=drive(stage);
  for(let i=0;i<8;i++)d.move(0);
  assert.equal(d.s.state,"active");assert.equal(d.s.next,0);
  const events=[];
  for(let m=5;m<=410;m+=5){
    const [y,x]=geo.pointAt(stage.chains[0],m);
    const s=d.move(x/unit,y/unit);
    if(s.passed!=null&&s.state!=="arrived")events.push(s.passed);
    if(m===100)assert.equal(progress.display(stage,s).fraction,1);
  }
  assert.deepEqual(events,[0,1,2]);assert.equal(d.s.state,"arrived");
});
test("N05 approach starts empty at the first measured distance and keeps that scale",()=>{
  for(const length of [50,150,300]){
    const stage=path([xy(0),xy(length)]),d=drive(stage);
    const show=()=>progress.display(stage,d.s);
    d.move(0);d.move(0);
    close(show().range,length);assert.equal(show().fraction,0);
    for(let i=1;i<=10;i++)d.move(length*i/20,0,{speed:12});
    close(show().range,length);close(show().fraction,.5);
    d.s=progress.suspend(JSON.parse(JSON.stringify(d.s)),"paused");
    close(show().fraction,.5);
    d.s=progress.suspend(d.s,"locating");
    d.move(length/2);d.move(length/2);
    close(show().range,length);close(show().fraction,.5);
    for(let i=11;i<=20;i++)d.move(length*i/20);
    d.move(length);close(show().range,length);assert.equal(show().fraction,1);
  }
});
test("N05 the next visible turn starts at its own distance after confirmed passage",()=>{
  const stage=path([xy(0),xy(100),xy(100,58)]),d=drive(stage);
  for(let m=0;m<=100;m+=5){if(!m)d.move(0);d.move(m);}
  d.move(100,3);
  assert.equal(d.s.passed,0);assert.equal(progress.display(stage,d.s).fraction,1);
  const next=progress.display(stage,d.move(100,8));
  close(next.meters,50);close(next.range,50);assert.equal(next.fraction,0);
  d.move(100,18);close(progress.display(stage,d.move(100,33)).fraction,.5);
});
test("N06 speed controls activation, a fix inside the window never credits untravelled metres",()=>{
  const stage=path([xy(0),xy(350)]),d=drive(stage);
  d.move(0);d.move(0);d.move(20);d.move(40);
  assert.equal(progress.display(stage,d.s).fraction,0);
  d.move(60);
  const start=progress.display(stage,d.s);
  close(start.range,290);assert.equal(start.fraction,0);
  for(let i=1;i<=10;i++)d.move(60+i*14.5,0,{speed:1});
  close(progress.display(stage,d.s).fraction,.5);
  delete d.s.approach; // v553 checkpoint
  d.s=progress.suspend(d.s,"locating");
  d.move(205);d.move(205);
  const restored=progress.display(stage,d.s);
  close(restored.range,145);assert.equal(restored.fraction,0);
  assert.ok(d.s.range<restored.meters);
  const resumed=progress.display(stage,d.move(220));
  close(resumed.range,130);assert.equal(resumed.fraction,0);
  assert.ok(d.s.approach);
  close(progress.display(stage,d.move(233)).fraction,.1);
});
test("N06 units, profile fallback, bounds and smoothing",()=>{
  for(const value of [-1,0,14,16,181,NaN])assert.equal(progress.validSeconds(value),false);
  for(const [mode,range] of [["car",1200],["pedestrian",85],["bicycle",300]]){
    const stage=path([xy(0),xy(800)],mode);
    const d=drive(stage);assert.equal(d.s.range,range);
    for(const speed of [0,null,undefined,1234])assert.equal(d.move(0,0,{speed}).range,range);
    assert.ok(d.move(0,0,{speed:14}).range<=range*1.25);
  }
  assert.equal(progress.initial(path([xy(0),xy(800)]),undefined,90).range,450);
});
test("N07 two matches to leave and return, freeze scale and distance",()=>{
  const stage=path([xy(0),xy(600)]),d=drive(stage);
  d.move(0);d.move(0);d.move(5);d.move(5,20);
  assert.equal(d.move(5,32).state,"uncertain");
  assert.equal(d.move(10,40).state,"off");close(d.s.deviation.meters,40);
  close(d.s.along,5);assert.equal(d.s.range,300);
  d.move(10,20);assert.equal(d.move(15).state,"active");
  d.s=progress.suspend(d.s,"paused");
  close(d.move(25).along,15);
});
test("N10 corridor follows only true chains with per-mode radius",()=>{
  for(const [mode,r] of [["car",5000],["pedestrian",2000],["bicycle",3000]]){
    const [area]=plan.areas(plan.journey({chains:[[xy(0),xy(200)],[xy(30000),xy(30100)]]},{mode}));
    assert.equal(area.radiusMeters,r);assert.equal(area.chains.length,2);
  }
});
test("N12 start failure releases ownership, never sets running",async()=>{
  let locks=0,reserve;
  const service={store:{navigation:async()=>null},coverage:async(...args)=>{reserve=args[4];throw Error("Quota");}};
  const session=new Session({service:async()=>service,runtime:{claim(){locks++;return ()=>locks--;},id:()=>"nav:x",shell:()=>true}});
  await assert.rejects(session.start({journey:plan.journey({chains:[[xy(0),xy(50)]]}),style:"bright"}),/Quota/);
  assert.equal(reserve.id,"nav:x");assert.equal(locks,0);assert.ok(!session.record);
});
test("N10/12 GPS start and resume on a standard basemap persist without a map reservation",async()=>{
  let saved=null;
  const store={navigation:async()=>saved,reserve(request,packages){
    assert.deepEqual(packages,[]);
    saved={...request.navigation,progress:request.progress,packages,reserved:false};
  }};
  const create=()=>new Session({service:async()=>({store}),runtime:{claim:()=>()=>{},id:()=>"nav:x",shell:()=>true}});
  const a=create(),b=create();
  const journey=plan.journey({chains:[[xy(0),xy(50)]]});
  await a.start({journey,style:null,seconds:75});
  assert.equal(a.record.offlineReady,false);
  assert.equal(a.state.state,"locating");
  assert.equal(saved.progress.seconds,75);
  await b.start({saved});
  assert.equal(b.record.id,"nav:x");assert.equal(b.record.offlineReady,false);
  assert.equal(b.state.seconds,75);
});
test("N14 after interruption explicit re-match without event catch-up",()=>{
  const stage=path([xy(0),xy(100),xy(100,200),xy(0,200)]),d=drive(stage);
  d.move(0);d.move(0);d.move(10);
  d.s=progress.suspend(d.s);
  d.move(100,50);d.move(100,51);
  assert.equal(d.s.next,1);assert.equal(d.s.passed,null);
});
test("N16 navigation and free camera share a watch without automatic zoom",()=>{
  let count=0,read,error,latest;
  const gps=new LiveGps({geolocation:{watchPosition(fn,err){read=fn;error=err;return ++count;},clearWatch(){count--;}},
    onMode(){},onError(){},onPosition(){},onFollow:(p,z)=>assert.equal(z,undefined),onNavigationFix:f=>latest=f});
  gps.navigate(true);gps.pause();gps.toggle();
  read({coords:{latitude:0,longitude:10,accuracy:4,speed:3,heading:80},timestamp:1234});
  assert.equal(count,1);assert.equal(latest.speed,3);assert.equal(latest.heading,80);
  gps.foreground(false);assert.equal(count,0);assert.equal(latest,null);
  gps.foreground(true);error({code:1});assert.equal(count,0);gps.navigate(false);
});
test("N01 preserved variant and guide discontinuity keep their real shape and time factor",()=>{
  const {CarRouteSession}=require("../application/car-route-session.js");
  const {ActiveCarRoute}=require("../domain/active-car-route.js");
  const route=new ActiveCarRoute(),noop=()=>{};
  route.setEndpoint("start","s");route.setEndpoint("target","t");
  const s=new CarRouteSession({plan:route,getPin:noop,calculate:noop,onChange:noop,onError:noop});
  const leg={durationSeconds:120,distanceMeters:300,geometry:{coordinates:[[0,0],[.003,0]]}};
  s.variants=[{legs:[leg]},{legs:[{...leg,toFlag:true},{...leg,fromFlag:true,geometry:{coordinates:[[.0035,0],[.007,0]]}}]}];
  s.selectedVariant=1;s.timeProfile="slow";
  const stage=plan.journey(s.navigationSnapshot()).stages[0];
  assert.equal(stage.chains.length,2);
  assert.equal(stage.chains[0].cues.at(-1).kind,"gap");
  assert.equal(plan.remainingTime(stage.chains[0],0),156);
  assert.equal(s.snapshot().legs.length,1);
});

test("Fixed bicycle ruler gives equal pixels per metre for short and full approaches",()=>{
  for(const length of [50,150,300]){
    const stage=path([xy(0),xy(length)]),d=drive(stage);
    d.move(0);d.move(0);
    for(let i=0;i<=length;i+=10){
      const v=progress.display(stage,d.move(i,0,{speed:i<30?3:12}));
      assert.equal(v.axis,300);close(v.active,length);
      close(v.active*v.fraction,i);close(v.active*(1-v.fraction),length-i);
    }
  }
});
test("A fast approach announces first and enters the fixed scale without credit for missed metres",()=>{
  const stage=path([xy(0),xy(500)]),d=drive(stage);
  for(let m=0;m<=190;m+=10)d.move(m,0,{speed:12});
  assert.ok(d.s.approach.meters>300);
  const show=()=>progress.display(stage,d.s);
  assert.equal(show().axis,300);assert.equal(show().active,0);
  d.move(210,0,{speed:12});
  const first=show();close(first.active,290);assert.equal(first.fraction,0);
  d.move(230);close(show().active*show().fraction,20);
  d.s=progress.suspend(JSON.parse(JSON.stringify(d.s)),"paused");
  close(show().active,290);close(show().active*show().fraction,20);
  d.s=progress.suspend(d.s,"locating");
  d.move(230);d.move(230);close(show().active*show().fraction,20);
});
test("Confirmed re-entry outside the ruler discards the old visible start",()=>{
  const stage=path([xy(0),xy(500)]),d=drive(stage);
  for(let m=0;m<=230;m+=10)d.move(m,0,{speed:12});
  close(progress.display(stage,d.s).active,300);
  d.s=progress.accept(d.s,{along:185});
  d.move(185);d.move(185);
  assert.equal(progress.display(stage,d.s).active,0);
  d.move(205);
  const v=progress.display(stage,d.s);
  close(v.active,295);assert.equal(v.fraction,0);
});
