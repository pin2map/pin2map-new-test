"use strict";
// Keep the calculated route in its normal panel. A standalone journey
// cannot detect an automatic fit requested by that panel during rotation.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {ready}=require("./navigation-storage-browser.cjs");
const gap=(a,b)=>Math.abs((a-b+3600+180)%360-180);
async function run(browser,engine,base,folder,{simulation,vector=false,tablet=false,straight}){
 const legs=straight!=null?[[3800,straight],[2200,(straight+90)%360]]:[[420,180],[720,270],[180,359],[50,0],[82,45],[100,90],[148,180]];
 const points=[[48.777,9.179]];
 for(const [length,heading] of legs){
  const [lat,lng]=points.at(-1),rad=Math.PI/180;
  points.push([lat+length*Math.cos(heading*rad)/111195,lng+length*Math.sin(heading*rad)/111195/Math.cos(lat*rad)]);
 }
 const total=legs.reduce((sum,v)=>sum+v[0],0);
 const tag=[engine,simulation?"sim":"gps",vector?"ofm":"raster",tablet?"pad":"phone"].join("-")+(straight==null?"":"-straight"+straight);
 const ctx=await browser.newContext({hasTouch:true,isMobile:true,viewport:tablet?{width:1180,height:820}:{width:390,height:844}});
 const p=await ctx.newPage(),errors=[],issues=[],rows=[],frames=[];
 p.setDefaultTimeout(30000);
 const click=name=>p.getByRole("button",{name,exact:true}).tap();
 const check=(ok,msg)=>{if(!ok)issues.push(msg);};
 p.on("pageerror",e=>errors.push(e.message));
 try{
  await p.addInitScript(({points,legs,total})=>{
   window.clock=Date.now();window.watches=0;window.requests=0;
   Object.defineProperty(navigator,"geolocation",{value:{watchPosition(fn){window.receive=fn;return ++watches;},clearWatch(){}}});
   const fetch=window.fetch;
   window.fetch=function(url,...args){
    if(!String(url).startsWith("https://router.project-osrm.org/"))return fetch.call(this,url,...args);
    requests++;
    const coords=points.map(([lat,lng])=>[lng,lat]);
    const line=coordinates=>({type:"LineString",coordinates});
    const steps=legs.map(([distance],i)=>({name:i?"Abzweig":"Bodelschwingstraße",mode:"driving",duration:300*distance/total,
     distance,maneuver:{type:i===0?"depart":i===3?"continue":"turn",location:coords[i],modifier:i===3?"straight":"right"},
     geometry:line(coords.slice(i,i+2))}));
    return Promise.resolve(Response.json({code:"Ok",routes:[{distance:total,duration:300,geometry:line(coords),legs:[{steps}]}]}));
   };
   Object.defineProperty(window,"Pin2MapNavigationPreparation",{configurable:true,set(Type){
    Object.defineProperty(window,"Pin2MapNavigationPreparation",{value:class extends Type{
     constructor(o){super(o);window.pilot=this.pilot;window.session=this.session;session.now=()=>clock;}
    }});
   }});
  },{points,legs,total});
  await p.goto(base,{waitUntil:"domcontentloaded",timeout:120000});await ready(p);
  await p.evaluate(async points=>{
   const store=await Pin2MapIndexedDBProjectStore.open(),pr=Pin2MapProjectModel.defaultProject();
   pr.viewport={lat:points.at(-1)[0],lng:points.at(-1)[1],zoom:15};
   pr.pins=[points.at(-1),points[0]].map(([lat,lng],i)=>({id:"nav"+i,name:i?"Startpunkt":"Endpunkt",lat,lng,layerId:"private",note:"",url:""}));
   await store.saveProject(pr);store.close();
  },points);
  await p.reload({waitUntil:"domcontentloaded"});await ready(p);
  await p.locator("#settingsButton").tap();await p.locator("#settingsRoutingTab").tap();
  await p.locator('[data-nav-option="course"]').check();await p.locator("#settingsPanel .close").tap();
  if(vector){
   await p.locator("#basemapButton").tap();await p.locator('[data-basemap="openfreemap-bright"]').tap();
   await p.waitForFunction(()=>pilot.map.openFreeMap?.current?.layer?.getMaplibreMap()?.loaded(),null,{timeout:75000});
  }
  await p.locator(".pin-marker").first().tap();
  if(!await p.locator("#pinRoutingTools").isVisible())await p.locator("#pinRoutingToolsButton").tap();
  await p.locator("#pinRouteChooseStart").tap();
  await p.locator("#quickMapRouteTarget").getByRole("button",{name:"Startpunkt",exact:true}).tap();
  await p.locator("#routeNavigate").tap();
  await p.evaluate(()=>{
   const a=pilot.map,m=a.map,g=Pin2MapNavigationGeometry;
   let probes;
   window.events=[];window.travel=0;window.velocity=20;
   window.measure=event=>{
    const f=session.fix,c=pilot.camera,r=pilot.view.head.getBoundingClientRect(),b=pilot.view.bottom.getBoundingClientRect();
    const dot=session.record?.simulation?document.querySelector(".nav-replay-dot"):a.livePoint?.getElement();
    const path=document.querySelector("path.nav-original");
    if(!dot||!path||!c?.target)return;
    const rect=dot.getBoundingClientRect(),viewport=a.getContainer().getBoundingClientRect();
    const anchor=[viewport.x+viewport.width/2,r.bottom+(b.top-r.bottom)*(session.options.course?5/6:1/2)];
    const xy=[rect.x+rect.width/2,rect.y+rect.height/2];
    // WebKit's SVG getScreenCTM omits ancestor CSS rotations. Measure
    // actual boxes at two nearby route points and a local north reference.
    const chain=session.stage.chains[0],along=session.state.along;
    const end=chain.offsets.find(d=>d>along+.01)??chain.length;
    const layer=d=>m.latLngToLayerPoint(g.pointAt(chain,d));
    const at=layer(along);
    probes??=Array.from({length:3},()=>{
     const mark=document.createElementNS(path.namespaceURI,"circle");
     mark.setAttribute("r",1);mark.setAttribute("pointer-events","none");
     mark.setAttribute("opacity",0);path.parentNode.append(mark);return mark;
    });
    [at,layer(Math.min(end,along+40)),at.add([0,-100])].forEach((v,i)=>{
     probes[i].setAttribute("cx",v.x);probes[i].setAttribute("cy",v.y);
    });
    const [q,next,north]=probes.map(mark=>{
     const b=mark.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2};
    });
    const course=Math.atan2(q.x-north.x,q.y-north.y)*180/Math.PI;
    const forward=Math.atan2(next.x-q.x,q.y-next.y)*180/Math.PI;
    const time=Math.round(performance.now()),z=m.getZoom();
    const pose=c.current;
    let ground=null;
    if(window.straightTest&&pose){
     // Observe a real rendered layer independently of the marker.
     const gl=a.openFreeMap?.current?.layer?.getMaplibreMap();
     if(gl){
      const canvas=gl.getCanvas(),b=canvas.getBoundingClientRect();
      const at=gl.project([pose.point[1],pose.point[0]]);
      const x=at.x-canvas.clientWidth/2,y=at.y-canvas.clientHeight/2,phi=pose.angle*Math.PI/180;
      ground=[b.x+b.width/2-anchor[0]+x*Math.cos(phi)+y*Math.sin(phi),
       b.y+b.height/2-anchor[1]-x*Math.sin(phi)+y*Math.cos(phi)];
     }
     const tile=Object.values(a.basemapLayer?._tiles||{}).find(t=>t.active&&t.current);
     if(tile&&!gl){
      const {x,y,z:level}=tile.coords,scale=m.getZoomScale(z,level);
      const delta=L.point(x+.5,y+.5).multiplyBy(256*scale).subtract(m.project(pose.point,z));
      const b=tile.el.getBoundingClientRect(),phi=pose.angle*Math.PI/180;
      ground=[b.x+b.width/2-anchor[0]-delta.x*Math.cos(phi)-delta.y*Math.sin(phi),
       b.y+b.height/2-anchor[1]+delta.x*Math.sin(phi)-delta.y*Math.cos(phi)];
     }
    }
    return {event,time,f,along,ground,pose,switching:c.switching,state:session.state.state,target:c.target.angle,course,forward,
     ref:[q.x,q.y,next.x,next.y],viewport:[viewport.width,viewport.height],free:[r.bottom,b.top],anchor,xy,
     follow:pilot.follow,zoom:z,span:c.target.span,center:m.getCenter(),courseMode:session.options.course,
     deviation:Math.max(...xy.map((v,i)=>Math.abs(v-anchor[i]))),expanded:!pilot.view.head.classList.contains("nav-compact")};
   };
   const fit=a.fitBounds.bind(a);
   a.fitBounds=(...args)=>{events.push({...measure("fit"),stack:new Error().stack});return fit(...args);};
   for(const e of ["resize","zoomstart","zoomend"])m.on(e,()=>{if(!pilot.moving||e==="resize")events.push(measure(e));});
   const watch=()=>{const v=measure("frame");if(v)events.push(v);requestAnimationFrame(watch);};
   requestAnimationFrame(watch);
   window.observe=(ms,speed=velocity)=>{
    clock+=ms;
    if(session.record.simulation){session.tick();travel=session.replayAt;return;}
    if(session.state.state==="active")travel+=speed*ms/1000;
    const chain=session.stage.chains[0],[latitude,longitude]=g.pointAt(chain,travel);
    const heading=(g.bearing([latitude,longitude],g.pointAt(chain,travel+.05))+360)%360;
    receive({timestamp:clock,coords:{latitude,longitude,accuracy:3,heading,speed}});
   };
  });
  const clickStart=simulation?"Simulation ohne GPS":"Mit GPS starten";
  await click(clickStart);await p.locator(".nav-bottom").waitFor();
  await p.evaluate(()=>{
   clearInterval(pilot.timer);
   if(!session.record.simulation)observe(0);
   observe(250);
  });
  const settle=async()=>{
   await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
   await p.waitForFunction(()=>!pilot.camera.frame);
   await p.waitForTimeout(100);
  };
  const sample=async(label,{north=false,free=false,photo=false,heading}={})=>{
   await settle();
   const [v,list]=await p.evaluate(name=>[measure(name),events.splice(0).filter(Boolean)],label);
   rows.push(v);frames.push(...list,v);
   console.log(tag,label,"along",Math.round(v.along),"follow",v.follow,"d",+v.deviation.toFixed(2),"map",+v.course.toFixed(1),"forward",+v.forward.toFixed(1),"z",+v.zoom.toFixed(3));
   if(!free){
    // Leaflet rounds layer and origin pixels independently. Keep the
    // existing strict 2 CSS px bound, also for the projected route point.
    check(Math.max(Math.abs(v.ref[0]-v.xy[0]),Math.abs(v.ref[1]-v.xy[1]))<2,label+" route contact");
    check(v.follow&&v.deviation<2,label+" anchor");
    check(gap(v.course,north?0:heading??v.f.heading)<2.1,label+" bearing");
    if(!north&&heading==null)check(gap(v.forward,0)<4,label+" direction");
   }else check(!v.follow,label+" free");
   if(photo&&folder){
    await p.waitForFunction(()=>pilot.map.openFreeMap?.current?.layer?.getMaplibreMap()?.loaded()??!pilot.map.basemapLayer?.isLoading(),null,{timeout:70000});
    await p.waitForTimeout(240);
    await p.screenshot({path:folder+"/"+tag+"-"+label+".jpg",quality:84,scale:"css"});
   }
   return v;
  };
  const go=to=>p.evaluate(to=>{
   const count=Math.ceil((to-travel)/15);
   for(let i=0;i<count;i++)observe((to-travel)*1000/velocity/(count-i));
  },to);
  await sample("start");
  if(straight!=null){
   await p.evaluate(()=>window.straightTest=true);
   for(const north of [false,true]){
    if(north)await click("Nord oben");
    await settle();
    const label=north?"north":"course";
    await p.evaluate(()=>{events.length=0;});
    for(let i=0;i<16;i++){
     await p.evaluate(()=>observe(250));
     await p.waitForTimeout(250);
    }
    const row=await sample(label,{north,photo:true});
    const ui=await p.evaluate(()=>{
     const box=q=>{const r=document.querySelector(q).getBoundingClientRect();return [r.top,r.bottom];};
     return {distance:pilot.view.distance.innerText,caption:document.querySelector(".nav-caption")?.innerText,
      speed:document.querySelector(".nav-speed").innerText,street:pilot.view.street.innerText,
      compact:pilot.view.icon.hidden&&pilot.view.meter.hidden,source:box(".leaflet-control-attribution"),
      block:box(".nav-bottom"),scale:box(".leaflet-control-scale"),zoom:box(".pin-zoom-buttons")};
    });
    row.ui=ui;
    const seq=frames.slice(frames.findLastIndex(v=>v.event===(north?"course":"start"))+1)
     .filter(v=>v.event==="frame"&&v.follow);
    const xs=seq.map(v=>v.xy[0]-v.anchor[0]);
    const swing=Math.max(...xs)-Math.min(...xs);
    console.log(tag,label,"samples",seq.length,"swing",swing,JSON.stringify(ui));
    const residual=seq.filter(v=>v.ground).map(v=>v.ground[0]);
    check(residual.length>0&&Math.max(...residual)-Math.min(...residual)<1,label+" map residual");
    check(seq.length>10&&swing<1&&seq.every(v=>v.deviation<=1),label+" stability");
    check(ui.speed.replace(/\s/g,"")==="72km/h"&&ui.street==="Bodelschwingstraße"&&ui.compact&&ui.caption==="Nächstes Manöver"&&ui.distance===((3800-row.along)/1000).toLocaleString("de-DE",{maximumFractionDigits:1})+" km",label+" compact");
    check(ui.source[0]>ui.block[1]&&ui.scale[1]<=ui.block[0]&&ui.zoom[1]<=ui.block[0],label+" clearance");
   }
   assert.deepEqual(errors,[]);assert.deepEqual(issues,[]);return rows;
  }
  await go(87);await click("Pausieren");
  await sample("pause333",{photo:true});
  assert.equal(await p.locator(".nav-distance").innerText(),"333 m");
  // Safe-area change with identical outer dimensions and panel sizes.
  const inset=await p.evaluate(()=>{
   const style=document.createElement("style");
   style.id="test-safe-area";
   style.textContent=".nav-top{top:57px!important}body{--nav-bottom:63px!important}";
   document.head.append(style);
   window.dispatchEvent(new Event("resize"));
   return measure("insets");
  });
  const before=rows.at(-1);
  check(inset.free[0]>before.free[0]+35&&inset.free[1]<before.free[1]-25,"insets applied");
  await sample("insets");
  await p.evaluate(()=>{
   document.getElementById("test-safe-area").remove();
   window.dispatchEvent(new Event("resize"));
  });
  const restored=await sample("restored");
  assert.deepEqual(restored.free,before.free);
  await click("Fortsetzen");await p.evaluate(()=>{observe(0);observe(250);});
  await go(300);const far=await sample("120");
  await go(412);const near=await sample("8");
  check(near.zoom>far.zoom,"approach");
  await go(465);await sample("west",{photo:true});
  await click("Streckenübersicht");await sample("overview",{free:true});
  const extent=await p.evaluate(()=>pilot.lines.flat().map(([lat,lng])=>pilot.map.project({lat,lng})));
  const last=rows.at(-1);
  check(extent.every(({x,y})=>x>=0&&x<last.viewport[0]&&y>last.free[0]&&y<last.free[1]),"overview extent");
  await p.locator("#liveGpsButton").tap();await sample("return");
  await click("Pausieren");await click("Streckenübersicht");await sample("paused-overview",{free:true});
  await p.locator("#liveGpsButton").tap();await sample("paused-return");
  await click("Nord oben");await sample("north",{north:true});
  await click("Bewegungsrichtung oben");await sample("course");
  await click("Fortsetzen");await p.evaluate(()=>{observe(0);observe(250);});
  for(const [d,name] of [[1200,"359"],[1325,"0"],[1395,"45"],[1470,"90"],[1580,"180"]]){
   await go(d);await sample(name);
  }
  await click("Nord oben");await go(1588);await sample("moving-north",{north:true});
  await click("Bewegungsrichtung oben");await go(1596);await sample("moving-course");
  const x=tablet?520:180,y=tablet?430:410;
  await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+92,y-64,{steps:10});await p.mouse.up();
  await p.waitForTimeout(500);
  await sample("pan",{free:true});
  await p.locator("#liveGpsButton").tap();await sample("after-pan");
  await click("Pausieren");
  if(simulation){
   const replay=async(command,position)=>{
    await click("Simulation steuern");
    if(position!=null)await p.getByLabel("Position im Abschnitt").fill(String(position));
    await click(command);
   };
   await replay("Zur Position springen",475);await sample("seek");
   await replay("Vor das nächste Manöver");await sample("before-turn");
   await click("Kartenoptionen");await p.locator("#settingsButton").tap();
   await p.locator("#settingsRoutingTab").tap();await p.locator("#navigationSeconds").selectOption("15");
   await p.locator("#settingsPanel .close").tap();
   await replay("Neu starten");
   await click("Fortsetzen");await p.evaluate(()=>{observe(0);observe(250);travel=session.replayAt;});
   const compact=await sample("restart");
   check(!compact.expanded&&compact.along<2,"compact after restart");
   const speed=async kmh=>{
    await click("Simulation steuern");await p.getByLabel("Tempo",{exact:true}).fill(String(kmh));await click("Schließen");
    await p.evaluate(kmh=>{velocity=kmh/3.6;observe(500);},kmh);
   };
   await speed(0);const stopped=await sample("stopped");
   await click("Nord oben");await sample("still-north",{north:true});
   await click("Bewegungsrichtung oben");await sample("still-course");
   await replay("Zur Position springen",475);await sample("still-seek");
   await replay("Neu starten");await sample("still-restart");
   await speed(36);await go(270);const moving=await sample("slow");
   await speed(72);await go(350);const approaching=await sample("expanded");
   check(stopped.along===compact.along&&moving.along>stopped.along&&approaching.expanded,"speed / header");
   check(await p.evaluate(async()=>!watches&&requests===1&&!await session.saved()),"simulation isolation");
  }else{
   await p.evaluate(()=>clock+=16000);
   await click("Streckenübersicht");await settle();
   await p.locator("#liveGpsButton").tap();await sample("long-pause");
   await click("Fortsetzen");await p.evaluate(()=>{observe(0);observe(250);});
   await sample("resume");
   const prior=await p.evaluate(()=>pilot.camera.current);
   const invalid=await p.evaluate(()=>{
    clock+=500;
    receive({timestamp:clock,coords:{latitude:57,longitude:10,accuracy:3,speed:30,heading:80}});
    const jumped=session.state.state;
    clock+=16001;session.tick();
    return [jumped,session.state.state,pilot.camera.current,measure("uncertain")];
   });
   // The warning may resize the panel. Keep the same point,
   // zoom and bearing at the new physical anchor.
   assert.deepEqual(invalid.slice(0,3),["uncertain","uncertain",prior]);
   check(invalid[3].deviation<2,"uncertain anchor");
  }
  const movingFrames=frames.filter(f=>f.follow&&f.event==="frame");
  check(movingFrames.length>10&&movingFrames.every(f=>f.xy[0]>0&&f.xy[0]<f.viewport[0]&&
   (f.switching?Math.abs(f.xy[0]-f.anchor[0])<2&&f.xy[1]>=(f.free[0]+f.free[1])/2-2&&
    f.xy[1]<=f.free[0]+(f.free[1]-f.free[0])*5/6+2:f.deviation<2)&&f.xy[1]>f.free[0]&&f.xy[1]<f.free[1]),"frame visibility");
  check(movingFrames.some(f=>f.switching&&f.xy[1]>f.free[0]+(f.free[1]-f.free[0])*.52&&
   f.xy[1]<f.free[0]+(f.free[1]-f.free[0])*.81),"anchor interpolation");
  check(movingFrames.some(f=>f.along>=430&&f.along<500&&f.course<-95&&f.course>-175),"turn interpolation");
  check(movingFrames.filter(f=>f.along>=1324&&f.along<1350).every(f=>gap(f.course,0)<4),"shortest angle");
  check(!frames.some(f=>f.event==="fit"&&f.follow),"unrequested fit");
  assert.deepEqual(errors,[]);assert.deepEqual(issues,[]);
  return rows;
 }finally{
  if(folder)fs.writeFileSync(folder+"/"+tag+".json",JSON.stringify({rows,frames,issues,errors}));
  await ctx.close();
 }
}
function compare(sim,gps){
 for(const a of sim.slice(0,sim.findIndex(v=>v.event==="after-pan")+1)){
  const b=gps.find(row=>row.event===a.event);
  assert.equal(a.follow,b.follow);
  if(!a.follow)continue;
  // GPS can add an offline notice. Compare actual anchors relative to
  // those panels, exact metric targets and the resulting zoom.
  assert.ok(a.deviation<2&&b.deviation<2&&gap(a.course,b.course)<.1,a.event);
  if(a.event==="moving-north"){
   // Here the goal is 112 m behind the marker. In north-up mode
   // independently verify the rear clearance in each actual viewport.
   for(const v of [a,b]){
    const h=v.free[1]-v.free[0];
    assert.ok(v.span*(h/2-15)/(h/2-12)>=112-.01,v.event);
   }
  }else assert.ok(Math.abs(a.span-b.span)<.1,a.event);
  assert.ok(Math.abs(a.zoom-b.zoom)<.08,a.event);
 }
}
module.exports={run,compare};
if(require.main===module)(async()=>{
 for(const engine of ["chromium","webkit"]){
  const browser=await require("playwright")[engine].launch({args:engine==="chromium"?["--enable-unsafe-swiftshader"]:[]});
  const pair=[];
  try{for(const simulation of [true,false]){
   try{pair.push(await run(browser,engine,process.env.PIN2MAP_TEST_URL,process.env.PIN2MAP_NAV_ARTIFACTS,{simulation}));}
   catch(e){console.error(e);process.exitCode=1;}
  }if(pair.length===2)compare(...pair);
   await run(browser,engine,process.env.PIN2MAP_TEST_URL,process.env.PIN2MAP_NAV_ARTIFACTS,
    {simulation:true,straight:135,tablet:engine==="webkit"});
  }finally{await browser.close();}
 }
})();
