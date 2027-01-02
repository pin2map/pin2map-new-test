"use strict";
const assert=require("node:assert/strict");
const {ready,resizeViewport}=require("./navigation-storage-browser.cjs");
async function camera(browser,engine,base,folder){
 const p=await browser.newPage({viewport:{width:1180,height:820},hasTouch:true});
 const errors=[],issues=[];
 p.on("pageerror",error=>errors.push(error.message));
 try{
  await p.addInitScript(()=>{
   Object.defineProperty(navigator,"geolocation",{value:{watchPosition(fn){window.fix=fn;return 1;},clearWatch(){}}});
   Object.defineProperty(window,"Pin2MapNavigationPilot",{configurable:true,set(Type){
    Object.defineProperty(window,"Pin2MapNavigationPilot",{value:class extends Type{
     constructor(o){super(o);window.pilot=this;}
    }});
   }});
  });
  await p.goto(base,{waitUntil:"domcontentloaded",timeout:120000});await ready(p);
  await p.evaluate(async()=>{
   window.s=pilot.session;window.mapPort=pilot.map;
   window.clock=Date.now();s.now=()=>clock;s.options.course=true;
   const east=180/Math.PI/6371000/Math.cos(48.777*Math.PI/180);
   const coords=[[9.179,48.777],[9.179+228*east,48.777],[9.179+228*east,48.7767],[9.201,48.7767]];
   const steps=coords.slice(0,3).map((location,i)=>({coordinates:coords.slice(i,i+2),seconds:30,distanceMeters:228,
    cue:{provider:"osrm",location,type:i?"turn":"depart",kind:["depart","right","left"][i],modifier:i===2?"left":"right",
     street:i?"Kreuzung":"Teststraße"}}));
   const journey=Pin2MapNavigationPlan.journey({mode:"car",legs:[{geometry:{coordinates:coords},durationSeconds:180,timeSections:steps}]});
   await s.start({journey,entry:{chain:0,along:0},seconds:60});pilot.show();
   window.trace=[];
   window.readFrame=()=>{
    const r=mapPort.livePoint.getElement().getBoundingClientRect();
    const top=document.querySelector(".nav-head").getBoundingClientRect().bottom,bottom=document.querySelector(".nav-bottom").getBoundingClientRect().top;
    const y=top+(bottom-top)*5/6,x=innerWidth/2,zoom=mapPort.getViewport().zoom;
    return {t:Math.round(performance.now()),top,bottom,x,y,dx:r.x+r.width/2-x,dy:r.y+r.height/2-y,
     zoom,angle:pilot.angle,span:(y-top)*156543.03392*Math.cos(48.777*Math.PI/180)/2**zoom};
   };
   const follow=mapPort.followLivePosition.bind(mapPort);
   mapPort.followLivePosition=(...args)=>{follow(...args);if(mapPort.livePoint)trace.push(readFrame());};
   window.send=([m,heading=90,speed=50/3.6,south=0])=>{
    clock+=1000;
    fix({timestamp:clock,coords:{latitude:48.777-south/111195,longitude:9.179+m*east,accuracy:3,speed,heading}});
   };
   send([0]);send([0]);
  });
  const click=name=>p.getByRole("button",{name,exact:true}).click();
  const sample=async(label,screen=true)=>{
   await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
   await p.waitForFunction(()=>pilot.camera?.frame==null);
   if(screen&&folder&&["228","120","8","close-next"].includes(label)){
    await p.waitForFunction(()=>!mapPort.basemapLayer?.isLoading(),null,{timeout:60000});
    await p.waitForTimeout(300);
   }
   const sample=await p.evaluate(()=>{
    const point=mapPort.project(pilot.gps.position),a=readFrame();
    return {...a,tiles:document.querySelectorAll(".leaflet-tile-loaded").length,px:point.x-a.x,py:point.y-a.y,meters:pilot.view.distance.textContent,
     status:s.state.state,speed:document.querySelector(".nav-speed")?.innerText,
     scale:document.querySelector(".leaflet-control-scale")?.innerText,target:pilot.camera?.target?.span,
     frames:trace.splice(0).map(f=>[f.t,...[f.zoom,f.angle,f.dx,f.dy].map(v=>+v.toFixed(3))])};
   });
   console.log(engine,label,JSON.stringify(sample));
   if([sample.dx,sample.dy,sample.px,sample.py].some(d=>Math.abs(d)>=2))issues.push(label+" anchor");
   if(screen&&folder)await p.screenshot({path:folder+"/"+engine+"-gps-"+label+".png"});
   return sample;
  };
  const a=await sample("228");
  const send=args=>p.evaluate(v=>send(v),args);
  // Pace the approach like the one-second GPS observations. Burst updates
  // are separately covered by the simulation and the close second turn.
  const approach=async m=>{
   const begin=Date.now();
   await send([m]);
   await p.waitForTimeout(Math.max(0,1000-(Date.now()-begin)));
  };
  for(let m=12;m<=108;m+=12)await approach(m);
  const b=await sample("120");
  for(let m=122;m<=220;m+=14)await approach(m);
  const c=await sample("8");
  if(!(a.span<500&&a.span>b.span&&b.span>c.span&&c.span<120))issues.push("zoom");
  if(![...b.frames,...c.frames].some(([,z])=>z>a.zoom+.01&&z<b.zoom-.01))issues.push("interpolation");
  assert.deepEqual([a.meters,b.meters,c.meters],["228 m","120 m","8 m"]);
  await click("Streckenübersicht");
  const extent=await p.evaluate(()=>pilot.lines.flat().map(([lat,lng])=>mapPort.project({lat,lng})));
  console.log(engine,"overview",extent);
  if(!extent.every(pt=>pt.x>=0&&pt.x<=1180&&pt.y>a.top&&pt.y<a.bottom))issues.push("fit");
  await p.locator("#liveGpsButton").click();await sample("follow");
  await send([228,180,8,2]);await send([228,180,8,7]);await send([228,180,8,12]);
  const d=await sample("close-next");
  if(d.span>c.span*1.6)issues.push("close succession");
  for(const [w,h] of [[1180,820],[390,844]]){
   if(w===390)await resizeViewport(p,w,h,500);
   for(const [i,angle] of [0,45,90,180,270,359,0].entries()){
    await send([228,angle,2,13+i+(w===390?7:0)]);
    const f=await sample(w+"-"+angle+"-"+i,i===2);
    if(Math.abs(Math.sin((f.angle-angle)*Math.PI/360))>.04)issues.push(w+" heading "+angle);
   }
  }
  await send([228,270,0,26]);
  if(!/^0\s/.test((await sample("still")).speed))issues.push("stop");
  await p.evaluate(()=>{clock+=16000;s.tick();});
  assert.equal(await p.evaluate(()=>s.state.state),"uncertain");
  assert.equal(await p.locator(".nav-speed").innerText().then(v=>v.replace(/\s/g,"")),"—km/h");
  if(folder)await p.screenshot({path:folder+"/"+engine+"-gps-stale.png"});
  assert.deepEqual(errors,[]);assert.deepEqual(issues,[]);
 }finally{await p.close();}
}
if(require.main===module)(async()=>{
 for(const engine of ["chromium","webkit"]){
  const browser=await require("playwright")[engine].launch();
  try{await camera(browser,engine,process.env.PIN2MAP_TEST_URL,process.env.PIN2MAP_NAV_ARTIFACTS);}
  catch(e){console.error(e);process.exitCode=1;}finally{await browser.close();}
 }
})();
