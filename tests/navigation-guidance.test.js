"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const plan=require("../domain/navigation-plan.js");
const progress=require("../domain/navigation-progress.js");
const geo=require("../domain/navigation-geometry.js");
const guide=require("../domain/navigation-guidance.js");
const Session=require("../application/navigation-session.js");
const Speech=require("../adapters/navigation-speech.js");
const routing=require("../application/navigation-reroute.js");
const {CarRouteSession}=require("../application/car-route-session.js");
const {ActiveCarRoute}=require("../domain/active-car-route.js");
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const xy=(x,y=0)=>[y/111195,x/111195],pin=(id,x,y)=>({id,lat:y/111195,lng:x/111195});
function provider({waypoints:[a,b],activeProfile,mode,profile,avoidTolls}){
  const coords=[[a.lng,a.lat],[(a.lng+b.lng)/2,(a.lat+b.lat)/2],[b.lng,b.lat]];
  const distanceMeters=geo.distance([a.lat,a.lng],[b.lat,b.lng]);
  return {mode,profile:activeProfile||profile,avoidTolls,geometry:{coordinates:coords,type:"LineString"},
    distanceMeters,durationSeconds:30,timeSections:coords.slice(0,2).map((location,i)=>({
      seconds:15,distanceMeters:distanceMeters/2,coordinates:coords.slice(i,i+2),
      cue:{location,provider:mode==="car"?"osrm":"valhalla",kind:i?"right":"depart"}}))};
}
async function route(mode="car",guides=[]){
  const pins=[pin("s",0,0),pin("via",400,0),pin("end",800,0)];
  const p=new ActiveCarRoute();
  p.setEndpoint("start","s");p.setEndpoint("target","end");p.addWaypoint("via");
  p.setOptions({profile:"country",avoidTolls:true});
  const session=new CarRouteSession({plan:p,getPin:id=>pins.find(a=>a.id===id),getGuides:()=>guides,
    calculate:provider,onChange(){},onError:e=>assert.fail(e)});
  session.mode=mode;session.timeProfile="slow";session.activeProfiles.bicycle="gravel";
  await session.recalculate();
  return plan.journey(session.navigationSnapshot());
}
async function setup(journey,calculate=provider){
  const env={now:20000,calls:[],spoken:[],online:true};
  const store={
    async navigation(){return structuredClone(env.saved);},
    async reserve(request,packages){
      if(env.quota)throw Error("Quota");
      if(request.valid&&!request.valid())throw Error("Stale");
      env.saved=structuredClone({...request.navigation,progress:request.progress,packages});
    },
    async navigationCheckpoint(id,s,revision){if(env.saved.revision===revision)env.saved.progress=structuredClone(s);}
  };
  const runtime={online:()=>env.online,shell:()=>true,id:()=>"nav:test",claim:()=>()=>{}};
  const session=env.session=new Session({runtime,now:()=>env.now,service:()=>({store,release(){}}),
    onChange(){},calculate:r=>{env.calls.push(r);return calculate(r);}});
  session.speech={cancel(){},say:e=>{env.spoken.push(e);e.finish(true);return true;}};
  env.send=(x,y=0,extra={})=>{
    env.now+=1000;
    session.position({...pin(null,x,y),time:env.now,accuracy:3,...extra});
  };
  env.leave=()=>{
    env.send(0);env.send(0);env.send(5);
    for(let i=8;i<=64;i+=8)env.send(5,i);
  };
  await session.start({journey,entry:{chain:0,along:0}});
  return env;
}
for(const mode of ["car","pedestrian","bicycle"]){
  test("B01 B06 B08 "+mode+" reuses the active profile and ordered stops, then commits once",async()=>{
    const journey=await route(mode),before=JSON.stringify(journey);
    const e=await setup(journey),s=e.session;
    e.leave();e.send(5,65);await tick();await s.writes;
    assert.equal(s.record.revision,1);assert.equal(s.revisions.status.kind,"success");
    assert.equal(e.calls.length,2);
    assert.deepEqual(e.calls.map(c=>c.waypoints[1].id),["via","end"]);
    assert.equal(e.calls[0].activeProfile||e.calls[0].profile,journey.stages[0].profile);
    assert.equal(e.calls[0].avoidTolls,true);
    assert.equal(e.saved.offlineReady,false);assert.equal(s.state.along,0);
    assert.equal(s.stage.chains[0].times[0].seconds,mode==="car"?39:30);
    assert.equal(s.stage.chains[0].cues[0].quality,"provider");
    assert.equal(JSON.stringify(e.saved.original),before);assert.equal(e.saved.revision,1);
    assert.equal(e.spoken.filter(a=>a.text==="Neue Route übernommen").length,1);
  });
  test("B19 "+mode+" camera responds to context and holds zoom through close passages",()=>{
    const stage=plan.journey({chains:[[xy(0),xy(1200),xy(1200,45),xy(1400,45),xy(1400,1500)]]},{mode}).stages[0];
    const s={state:"active",speed:plan.profiles[mode].speed,next:0,chain:0};
    const step=(along,time,old,next=0)=>guide.camera(stage,{...s,sampleTime:time,along,next,previous:geo.pointAt(stage.chains[0],along)},
      {speed:s.speed,accuracy:3,time},old,{autoZoom:true,pixels:200});
    const far=step(0,0),near=step(1180,8000,far),passed=step(1201,9000,near,1);
    assert.ok(near.span<far.span);
    assert.ok(near.zoom>far.zoom||near.zoom===19&&far.zoom===19);
    assert.ok(passed.zoom>=near.zoom-.12,"keep the nearby second junction in view");
    assert.ok(passed.span<=near.span*1.12||passed.zoom===19);
    assert.equal(step(1430,20000,passed,stage.chains[0].cues.length-1).span,far.span);
  });
}
test("B02 B03 B04 B05 manual, GPS loss, abort and late result",async()=>{
  let finish;
  const e=await setup(await route(),r=>new Promise(resolve=>{finish=()=>resolve(provider(r));}));
  const s=e.session;
  s.options.automatic=false;e.leave();e.send(5,65);assert.equal(e.calls.length,0);
  const old=s.state.approach;
  const job=s.revisions.start();
  for(let i=0;i<5;i++){e.send(5,65);void s.revisions.start();}
  assert.equal(e.calls.length,1);assert.equal(s.revisions.status.kind,"pending");
  s.pause();assert.ok(e.calls[0].signal.aborted);
  finish();await job;assert.equal(s.record.revision,0);assert.equal(s.state.approach,old);
  s.pause();e.send(5,65);e.send(5,66);assert.equal(s.revisions.eligible,false);
  e.now+=15100;s.tick();assert.equal(s.state.state,"uncertain");
});
test("B02 B04 B07 B14 B16 off, reconnect, failed provider, rate limit and failed commit",async()=>{
  for(const kind of ["quota","profile","cue","backoff"]){
    const e=await setup(await route(),r=>{
      if(kind==="backoff")throw Object.assign(Error(),{status:429,retryMs:95000});
      const a=provider(r);
      if(kind==="profile")a.profile="fast";
      if(kind==="cue")a.timeSections[0].cue.location=[5,6];
      return a;
    });
    e.quota=kind==="quota";e.online=false;e.leave();e.send(5,65);
    const old=e.session.state.approach;
    assert.equal(e.calls.length,0);
    e.online=true;e.send(5,64);e.send(5,65);e.send(5,65);await tick();
    assert.ok(e.calls.length>0);
    if(kind==="backoff")assert.ok(e.session.revisions.retryAt>=e.now+95000);
    assert.equal(e.saved.revision,0);assert.equal(e.session.state.approach,old);
    assert.equal(e.session.revisions.status.kind,"warning");
    const count=e.calls.length;e.send(5,66);await tick();assert.equal(e.calls.length,count);
  }
});
test("B06 confirmed stop omitted, precise guide stays a flag, no v554 guessing",async()=>{
  const journey=await route("bicycle",[{...pin("flag",600,0),precise:true}]);
  const stage=journey.stages[0];
  const state={previous:xy(450,60),chain:0,along:450,visited:["via"]};
  const next=await routing.calculate(stage,state,null,provider,new AbortController().signal);
  assert.deepEqual(next.stages[0].routing.stops.map(s=>s.id),["end"]);
  assert.ok(next.stages[0].routing.guides[0].precise);
  assert.ok(!next.stages[0].chains[0].cues.some(c=>c.kind==="waypoint"));
  assert.throws(()=>routing.parameters({...stage,routing:null},state),/Pflichtziele/);
});
test("B09 B10 B11 B12 B17 reentry on same chain only, original unchanged until confirmed arrival",async()=>{
  const path=plan.journey({chains:[[xy(650),xy(600)],[xy(500),xy(0)]]},{reverse:true});
  const e=await setup(path),s=e.session;e.leave();
  for(let x=10;x<=40;x+=5)e.send(x,64);
  assert.equal(e.calls.length,0);
  const options=s.revisions.options();
  assert.equal(options.length,2);assert.equal(options[0].skip,0);assert.ok(options[1].skip>30);
  const frozen=s.state.along;
  await s.revisions.start(options[1]);
  assert.equal(s.record.returnTo.progress.along,frozen);
  assert.equal(e.saved.revision,1);assert.equal(e.saved.original.stages[0].reverse,true);
  for(let y=64;y>=0;y-=4)e.send(40,y);
  e.send(40);e.send(40);await tick();
  assert.equal(s.record.revision,2);assert.equal(s.stage.sourceKind,"path");
  assert.equal(s.state.chain,0);assert.ok(s.record.reentries[0].skip>30);
  assert.equal(s.state.state,"locating");assert.equal(e.calls.length,1);
});
test("B21 bearing wraps, stationary and ambiguous fixes hold",async()=>{
  const stage=(await route()).stages[0];
  const move=(x,heading,speed,old,state="active")=>guide.camera(stage,
    {state,sampleTime:x,previous:xy(x),chain:0,next:0,along:x,speed:5},
    {time:x,heading,speed,accuracy:3},old,{course:true,autoZoom:true});
  const a=move(0,355,10),b=move(5,4,10,a);
  assert.ok(Math.abs(a.angle-b.angle)<6);
  assert.equal(move(10,45,0,b),b);assert.equal(move(10,90,10,b,"uncertain"),b);
});
test("B23 B24 B25 only explicit local German voice, late loading, preemption, errors",()=>{
  let changed,voices=[{lang:"de-DE",localService:false}],cancels=0;
  const utterances=[];
  const speech=new Speech(()=>{},{getVoices:()=>voices,addEventListener:(name,f)=>changed=f,
    speak:u=>{utterances.push(u);u.onstart();},cancel:()=>cancels++},class{constructor(text){this.text=text;}});
  assert.equal(speech.test(),false);assert.equal(utterances.length,0);
  voices.push({lang:"de-DE",localService:true,name:"Lokal"});changed();
  speech.say({text:"Erste",priority:1});speech.say({text:"Zweite",priority:1});
  speech.say({text:"Achtung",priority:3});utterances[0].onend();
  assert.deepEqual(utterances.map(u=>u.text),["Erste","Achtung"]);assert.equal(cancels,1);
  assert.equal(utterances[1].voice,voices[1]);utterances[1].onerror();assert.equal(speech.available,false);
});
test("B13 B24 short maneuver has one near event and stable real scale",()=>{
  const stage=plan.journey({chains:[[xy(0),xy(50),xy(50,90)]]}).stages[0];
  let s=progress.initial(stage);const ids=new Set();
  for(let t=0;t<14;t++){
    const x=Math.max(0,t-1)*4;
    s=progress.fix(stage,s,{...pin(null,x,0),time:t*1000,speed:1.4,accuracy:3},t*1000);
    const a=guide.announcement(stage,s,1,false);
    if(a)ids.add(a.id);
    if(s.started)assert.ok(Math.abs(s.approach.meters-50)<.1);
  }
  assert.equal(ids.size,2);
});
test("B02 B05 reject a response after a new observation back on route, a large drift or end",async()=>{
  for(const action of ["resume","drift","end","stale"]){
    let finish;
    const e=await setup(await route(),r=>new Promise(resolve=>{finish=()=>resolve(provider(r));}));
    const s=e.session;
    s.options.automatic=false;e.leave();
    const pending=s.revisions.start();
    if(action==="resume"){e.send(5,0);e.send(5,0);}
    if(action==="drift")e.send(60,64);
    if(action==="end")await s.end();
    if(action==="stale"){e.now+=15100;s.tick();}
    finish();
    if(action==="drift"){
      // A second required leg can finish before positional validation.
      await tick();finish();
    }
    await pending;assert.equal(e.saved.revision,0);
    if(action!=="drift")assert.ok(e.calls[0].signal.aborted);
  }
});
test("B09 B11 explicit cancellation returns to original chain, provider never follows automatically",async()=>{
  const journey=plan.journey({chains:[[xy(0),xy(500)]]});
  const e=await setup(journey),s=e.session;e.leave();
  const original=s.state;
  await s.revisions.start(s.revisions.options()[0]);
  assert.equal(s.record.revision,1);
  e.send(5,64);e.send(5,64);
  for(let x=10;x<100;x+=4)e.send(x,64);
  assert.equal(e.calls.length,1);
  await s.revisions.restore();
  assert.equal(s.state.along,original.along);
  assert.deepEqual(s.state.approach,original.approach);
  assert.equal(s.record.journey,journey);
});
test("B02 B09 lifecycle and parallel ambiguity cannot trigger route calculation",()=>{
  const path=plan.journey({chains:[[xy(0),xy(500),xy(500,100),xy(0,100)]]});
  const s={state:"off",started:true,away:4,previous:xy(100,50),deviation:{},sampleTime:10,accuracy:3,chain:0,along:20};
  assert.equal(guide.deviation({...path.stages[0],sourceKind:"route"},s,10),false);
  assert.equal(guide.reentries(path.stages[0],s).length,3);
  assert.equal(guide.deviation(path.stages[0],{...s,jump:true},10),false);
});
test("B16 B18 v554 resume preserves real scale and cannot fabricate parameters",async()=>{
  const e=await setup(await route()),s=e.session;
  e.leave();await s.writes;
  const scale=e.saved.progress.approach;
  await s.end();
  e.saved.version=1;delete e.saved.original;delete e.saved.revision;delete e.saved.journey.stages[0].routing;
  const saved=await s.saved();
  assert.equal(saved.version,2);assert.equal(saved.revision,0);
  assert.deepEqual(saved.original,saved.journey);
  await s.start({saved});
  assert.equal(s.state.state,"locating");assert.deepEqual(s.state.approach,scale);
  assert.throws(()=>routing.parameters(s.stage,s.state),/Routingparameter/);
  assert.equal(e.calls.length,0);
});

for(const mode of ["car","pedestrian","bicycle"]){
  test("Simulation "+mode+" uses route guidance without GPS, rerouting or durable writes",async()=>{
    const journey=await route(mode);
    let time=1000;
    const spoken=[],forbidden=()=>assert.fail("Unexpected provider or storage call");
    const s=new Session({runtime:{id:()=>"nav:test",claim:()=>()=>{}},now:()=>time,
      service:()=>({store:{navigation:()=>null,reserve:forbidden,navigationCheckpoint:forbidden},release:forbidden}),
      calculate:forbidden,onChange(){}});
    s.speech={cancel(){},say:event=>{spoken.push(event);event.finish(true);return true;}};
    await s.start({journey,entry:{chain:0,along:0},simulation:true});
    const step=()=>{time+=1000;s.tick();};
    step();step();
    const fix=s.fix;
    assert.equal(fix.speed,plan.profiles[mode].speed);
    assert.ok(Math.abs(fix.heading-90)<.01);
    s.position({time:time+10,lat:50,lng:8,accuracy:2});
    assert.equal(s.fix,fix);
    assert.equal(s.revisions.eligible,false);
    s.pause();step();assert.equal(s.fix,fix);
    s.pause();
    for(let i=0;i<650&&s.state.state!=="arrived";i++)step();
    assert.equal(s.state.state,"arrived");
    assert.ok(spoken.some(e=>e.text.includes("Rechts abbiegen")));
    assert.equal(spoken.at(-1).text,"Ziel erreicht");
    assert.equal(new Set(spoken.map(e=>e.id)).size,spoken.length);
    await s.end();
    assert.equal(s.fix,null);
  });
}
