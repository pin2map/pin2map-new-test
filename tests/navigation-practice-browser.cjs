"use strict";
const assert=require("node:assert/strict");
const {ready,resizeViewport}=require("./navigation-storage-browser.cjs");
async function practice(browser,engine,base,folder){
 const ctx=await browser.newContext({hasTouch:true,viewport:{width:390,height:844}});
 const p=await ctx.newPage(),errors=[],issues=[];
 const shot=async label=>{if(folder)await p.screenshot({path:folder+"/"+engine+"-practice-"+label+".png"});};
 p.on("pageerror",err=>errors.push(err.message));
 p.setDefaultTimeout(16000);
 try{
  await p.addInitScript(()=>{
   window.watches=0;window.requests=0;window.audio=[];window.clock=Date.now();
   Object.defineProperty(navigator,"geolocation",{value:{watchPosition(){return ++watches;}}});
   const voice={lang:"de-DE",localService:true,name:"Lokal"};
   Object.defineProperty(window,"speechSynthesis",{value:{
     getVoices:()=>[voice],speak(u){audio.push([u.text,!!window.gesture]);u.onstart();u.onend();},cancel(){}
   }});
   document.addEventListener("click",()=>{window.gesture=true;setTimeout(()=>window.gesture=false,0);},true);
   document.addEventListener("click",()=>window.gesture=false);
   Object.defineProperty(window,"SpeechSynthesisUtterance",{value:class{constructor(text){this.text=text;}}});
   Object.defineProperty(window,"Pin2MapNavigationPreparation",{configurable:true,set(Type){
    Object.defineProperty(window,"Pin2MapNavigationPreparation",{value:class extends Type{
     constructor(o){super(o);window.prep=this;window.pilot=this.pilot;window.s=this.session;
      s.calculate=()=>{requests++;throw Error("Provider");};s.now=()=>clock;}
    }});
   }});
  });
  await p.goto(base,{waitUntil:"domcontentloaded",timeout:120000});await ready(p);
  await p.evaluate(()=>{
   s.options.course=true;
   const east=180/Math.PI/6371000/Math.cos(48.777*Math.PI/180);
   const coords=[[9.179,48.777],[9.179+228*east,48.777],[9.179+228*east,48.751]];
   const steps=coords.slice(0,2).map((location,i)=>({coordinates:coords.slice(i,i+2),seconds:30,distanceMeters:228,
    cue:{provider:"osrm",location,type:i?"turn":"depart",kind:i?"right":"depart",modifier:"right",street:i?"Zielweg":"Teststraße"}}));
   window.drive=metres=>{
    while(metres>0){const d=Math.min(metres,20);clock+=1000*d/20;s.tick();metres-=d;}
   };
   return prep.open(()=>({mode:"car",legs:[{geometry:{coordinates:coords},durationSeconds:180,timeSections:steps}]}));
  });
  const click=name=>p.getByRole("button",{name,exact:true}).click();
  await click("Simulation ohne GPS");await p.locator(".nav-bottom").waitFor();
  await p.evaluate(()=>{clearInterval(pilot.timer);clock+=1000;s.tick();});
  const sample=async name=>{
   await p.waitForFunction(()=>pilot.camera?.frame==null);
   if(folder)await p.waitForFunction(()=>!pilot.map.basemapLayer?.isLoading(),null,{timeout:60000});
   await p.waitForTimeout(300);
   const m=await p.evaluate(()=>{
    const rect=n=>document.querySelector(n).getBoundingClientRect();
    const top=rect(".nav-head").bottom,bottom=rect(".nav-bottom").top;
    const r=rect(".nav-replay-dot"),at=pilot.map.project(s.fix);
    const y=top+(bottom-top)*(document.querySelector(".nav-compass").getAttribute("aria-pressed")==="true"?5/6:1/2),x=innerWidth/2;
    const zoom=pilot.map.getViewport().zoom;
    return {top,bottom,y,x,dx:r.x+r.width/2-x,dy:r.y+r.height/2-y,px:at.x-x,py:at.y-y,
      z:zoom,angle:pilot.angle,scale:document.querySelector(".leaflet-control-scale")?.innerText,
      span:(y-top)*156543.03392*Math.cos(s.fix.lat*Math.PI/180)/2**zoom,
      meters:pilot.view.distance.textContent,speed:document.querySelector(".nav-speed")?.innerText,
      cue:pilot.view.cue.innerText,spoken:audio,options:!!document.querySelector(".nav-options")};
   });
   console.log(engine,name,JSON.stringify(m));
   if([m.dx,m.dy,m.px,m.py].some(d=>Math.abs(d)>=2))issues.push(name+" anchor");
   await shot(name);return m;
  };
  const initial=await sample("390-start");
  if(!initial.speed||!initial.options||!initial.spoken.some(a=>a[1]))issues.push("speed, options or voice activation");
  await resizeViewport(p,1180,820,450);
  const a=await sample("228");
  await p.evaluate(()=>drive(108));const b=await sample("120");
  await p.evaluate(()=>drive(112));const c=await sample("8");
  if(!(a.span<600&&a.span>b.span&&b.span>c.span&&c.span<160))issues.push("detail zoom");
  await click("Pausieren");await click("Streckenübersicht");await shot("overview");
  await click("Simulierte Position zentrieren");await sample("recenter");
  await resizeViewport(p,320,568,450);await sample("320-paused");
  // K20/K21: operate the actual app panels with the pilot paused and following.
  const options=async id=>{
   await p.locator(".nav-options").click();
   await p.locator(id).waitFor();
   const targets=await p.evaluate(()=>["#labelsToggle","#layersButton","#settingsButton"].map(id=>{
    const button=document.querySelector(id),r=button.getBoundingClientRect();
    return [r.x,r.y,r.width,r.height,button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))];
   }));
   console.log(engine,"options",JSON.stringify(targets));await shot("options");
   assert.ok(targets.every(([x,y,w,h,hit])=>x>=0&&y>=0&&w>=44&&h>=44&&hit));
  };
  const labels=p.locator("#labelsToggle"),original=await labels.getAttribute("aria-pressed");
  await options("#labelsToggle");await labels.click();
  assert.notEqual(await labels.getAttribute("aria-pressed"),original);
  await options("#labelsToggle");await labels.click({button:"right"});
  await p.locator("#nameLabelMenu").waitFor();
  await shot("labels");
  const check=p.locator('[data-name-label="pins"]'),checked=await check.isChecked();
  await check.click();assert.equal(await check.isChecked(),!checked);await p.keyboard.press("Escape");
  await options("#layersButton");await p.locator("#layersButton").click();await p.locator("#layersPanel").waitFor();
  await p.locator("#layersVisibilityCycle").click();await shot("layers");
  await p.locator("#layersClose").click();
  await options("#settingsButton");await p.locator("#settingsButton").click();
  await p.locator("#settingsRoutingTab").click();await shot("settings");
  const auto=p.locator('[data-nav-option="autoZoom"]');
  await auto.uncheck();assert.equal(await p.evaluate(()=>s.options.autoZoom),false);await auto.check();
  await p.locator("#navigationSeconds").selectOption("90");
  await p.locator("#settingsPanel .close").click();
  assert.deepEqual(await p.evaluate(()=>[pilot.follow,s.state.state,s.state.seconds,s.state.pendingSeconds,
    !!document.querySelector(".nav-original"),s.options.course]),[true,"paused",60,90,true,true]);
  await click("Simulation steuern");await shot("controls");
  await p.getByLabel("Tempo",{exact:true}).fill("0");await click("Schließen");
  assert.equal(await p.evaluate(()=>s.replaySpeed),0);
  await click("Simulation steuern");await p.getByLabel("Tempo",{exact:true}).fill("72");await click("Schließen");
  await click("Nord oben");await sample("north");
  await click("Fortsetzen");await p.evaluate(()=>{clock+=1000;s.tick();drive(100);});
  const finalLeg=await sample("compact");
  assert.equal(await p.locator(".nav-caption").innerText(),"Ziel");
  assert.match(finalLeg.meters,/^2,8 km$/);
  assert.equal(await p.locator(".nav-symbol").isVisible(),false);
  if(await p.locator(".nav-meter").isVisible())issues.push("compact");
  await options("#layersButton");await p.locator("#layersButton").click();await p.locator("#layersClose").click();
  await options("#settingsButton");await p.locator("#settingsButton").click();
  await p.locator("#settingsPanel .close").click();
  await options("#labelsToggle");await labels.click();
  assert.deepEqual(await p.evaluate(()=>[pilot.follow,s.state.state]),[true,"active"]);
  await click("Simulation steuern");await click("Neu starten");
  assert.deepEqual(await p.evaluate(()=>[s.state.along,s.state.seconds]),[0,90]);
  await click("Simulation steuern");await p.getByLabel("Position im Abschnitt").fill("199");await click("Zur Position springen");
  assert.ok(Math.abs(await p.evaluate(()=>s.state.along)-199)<.1);
  assert.deepEqual(await p.evaluate(()=>[watches,requests]),[0,0]);
  assert.deepEqual(errors,[]);assert.deepEqual(issues,[]);
 }finally{await ctx.close();}
}
module.exports=practice;
if(require.main===module)(async()=>{
 for(const name of ["chromium","webkit"]){
  const browser=await require("playwright")[name].launch({proxy:process.env.PIN2MAP_TEST_URL.startsWith("https:")?{server:process.env.HTTPS_PROXY}:undefined});
  try{await practice(browser,name,process.env.PIN2MAP_TEST_URL,process.env.PIN2MAP_NAV_ARTIFACTS);}
  catch(e){console.error(e);process.exitCode=1;}finally{await browser.close();}
 }
})();
