"use strict";
const assert=require("node:assert/strict");
const pw=require("playwright");
const {setup,seed,ready}=require("./navigation-storage-browser.cjs");
async function run(browser,engine,base,folder){
  const ctx=await browser.newContext({hasTouch:true,viewport:{width:390,height:844}});
  const p=await ctx.newPage(),errors=[];
  p.on("pageerror",error=>errors.push(error.message));
  const shot=async label=>{if(folder)await p.screenshot({path:folder+"/"+engine+"-revision-"+label+".png"});};
  const action=name=>p.getByRole("button",{name,exact:true}).click();
  try{
    await setup(p);
    await ctx.route("https://**/*",route=>new URL(route.request().url()).origin===new URL(base).origin?
      route.continue():route.abort());
    await p.addInitScript(()=>{
      window.audio=[];window.requests=[];window.clock=Date.now();
      Object.defineProperty(navigator,"geolocation",{value:{watchPosition(fn){window.receive=fn;return 1;},clearWatch(){}}});
      Object.defineProperty(window,"speechSynthesis",{value:{
        getVoices:()=>[{lang:"de-DE",localService:false},{lang:"de-DE",localService:true,name:"Test lokal"}],
        speak(u){if(!u.voice.localService)throw Error("Non-local");audio.push(u.text);u.onstart();u.onend();},cancel(){}
      }});
      Object.defineProperty(window,"SpeechSynthesisUtterance",{value:class{constructor(text){this.text=text;}}});
      Object.defineProperty(window,"Pin2MapNavigationPilot",{configurable:true,set(Type){
        Object.defineProperty(window,"Pin2MapNavigationPilot",{value:class extends Type{
          constructor(options){super(options);window.pilot=this;window.s=this.session;s.now=()=>clock;}
        }});
      }});
      window.send=(m,e=0,heading=90)=>{
        clock+=1000;
        receive({timestamp:clock,coords:{latitude:48.777+m/111195,longitude:9.179+e/73200,speed:2,accuracy:3,heading}});
      };
      window.route=({waypoints:[a,b],activeProfile,mode,profile,avoidTolls})=>{
        const coords=[[a.lng,a.lat],[(a.lng+b.lng)/2,(a.lat+b.lat)/2],[b.lng,b.lat]];
        const distanceMeters=Pin2MapNavigationGeometry.distance([a.lat,a.lng],[b.lat,b.lng]);
        return {mode,profile:activeProfile||profile,avoidTolls,geometry:{coordinates:coords,type:"LineString"},
          distanceMeters,durationSeconds:30,timeSections:coords.slice(0,2).map((location,i)=>({
            seconds:15,distanceMeters:distanceMeters/2,coordinates:coords.slice(i,i+2),
            cue:{location,provider:"valhalla",kind:i?"right":"depart"}}))};
      };
      window.leave=()=>{
        send(0);send(0);
        for(let i=4;i<=40;i+=4)send(i);
        for(let i=4;i<=32;i+=4)send(40,i);
      };
    });
    await p.goto(base,{waitUntil:"domcontentloaded"});await ready(p);
    await p.locator("#settingsButton").click();await p.locator("#settingsRoutingTab").click();
    await p.locator("#navigationVoiceTest").click();
    assert.deepEqual(await p.evaluate(()=>audio),["Die Sprachführung ist aktiviert."]);
    await p.locator('[data-nav-option="course"]').check();
    await p.reload({waitUntil:"domcontentloaded"});await ready(p);
    assert.equal(await p.evaluate(()=>s.options.course),true);
    const path=await seed(p);
    await p.locator("#basemapButton").click();await p.locator('[data-basemap="openfreemap-bright"]').click();
    await p.evaluate(async path=>{
      window.path=path;
      s.calculate=r=>{requests.push(r.mode);return route(r);};
      pilot.map.setView({center:{lat:48.777,lng:9.179},zoom:16},{animate:false});
      await s.start({journey:path,entry:{chain:0,along:0},style:"bright"});
      pilot.show();leave();
    },path);
    await p.waitForTimeout(500);
    assert.deepEqual(await p.evaluate(()=>requests),[]);
    for(const [width,height] of [[320,568],[1180,820],[390,844]]){
      // WebKit can expose the new DOM width before dispatching resize.
      // Require the native event for this viewport, never poll the result under test.
      await p.evaluate(({width,height})=>{
        window.viewportResized=false;
        function observe(){
          if(innerWidth!==width||innerHeight!==height)return;
          window.viewportResized=true;
          window.removeEventListener("resize",observe);
        }
        window.addEventListener("resize",observe);
      },{width,height});
      await p.setViewportSize({width,height});await p.waitForTimeout(450);
      await p.waitForFunction(()=>window.viewportResized,null,{timeout:5000});
      const measured=await p.evaluate(()=>{
        const at=pilot.map.project(pilot.gps.position);
        const point=pilot.map.livePoint.getElement().getBoundingClientRect();
        const controls=[...document.querySelectorAll(".nav-compass,.nav-voice,.nav-overview,.nav-resolve:not([hidden])")];
        return [pilot.angle,at.x,at.y,point.x+point.width/2,point.y+point.height/2,
          controls.every(el=>{
            const b=el.getBoundingClientRect();
            return Math.min(b.width,b.height)>=44&&el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
          })];
      });
      console.log(engine,width,measured);assert.equal(measured[0],90);
      assert.ok(measured[5]&&[1,3].every(i=>Math.abs(measured[i]-width/2)<2&&Math.abs(measured[i+1]-height*2/3)<2));
      await shot("off-"+width);
    }
    const checkActions=async name=>{
      const dialog=p.getByRole("dialog",{name,exact:true});
      await dialog.waitFor();
      const targets=await dialog.getByRole("button").evaluateAll(buttons=>buttons.map(button=>{
        const {x,y,width,height}=button.getBoundingClientRect();
        return [button.textContent,width,height,button.contains(document.elementFromPoint(x+width/2,y+height/2))];
      }));
      assert.ok(targets.length>=2&&targets.every(([,w,h,hit])=>w>=44&&h>=44&&hit),JSON.stringify(targets));
      console.log(engine,name,targets);
    };
    await action("Zum Pfad zurück");await checkActions("Zum Pfad zurück");
    await p.getByRole("button",{name:/Letzter bestätigter Punkt/}).click();
    await checkActions("Wiedereinstieg bestätigen");
    await p.waitForTimeout(300);
    await shot("decision");
    assert.ok(await p.evaluate(()=>{
      const dot=document.querySelector(".nav-replay-dot").getBoundingClientRect();
      return dot.bottom<document.querySelector(".nav-confirm").getBoundingClientRect().top&&dot.top>document.querySelector(".nav-head").getBoundingClientRect().bottom;
    }));
    assert.deepEqual(await p.evaluate(()=>requests),[]);
    await action("Rückroute berechnen");
    await p.waitForFunction(()=>s.record.revision===1);
    await p.evaluate(()=>{send(40,32);send(40,32);send(40,30);});
    await p.waitForTimeout(350);await shot("return");
    assert.equal(await p.locator(".nav-return").count(),1);
    assert.equal(await p.locator(".nav-original").count(),1);
    const before=await p.evaluate(async()=>{
      await s.writes;const saved=await s.saved();
      return [saved.revision,saved.reserved,saved.returnTo.target.chain,saved.progress.approach.meters,requests,audio];
    });
    console.log(engine,"saved",before);assert.deepEqual(before.slice(0,3),[1,true,0]);
    assert.deepEqual(before[4],["pedestrian"]);assert.ok(before[5].includes("Vom Pfad abgewichen"));
    // Inject an invalidation after both records and the new hold have
    // been written, immediately before IndexedDB can commit.
    const rollback=await p.evaluate(async()=>{
      const store=(await manager.controller.service()).store;
      const saved=await store.navigation();
      let count=0;
      try{
        await store.reserve({id:saved.id,expectedId:saved.id,expectedRevision:1,navigation:{...saved,revision:2},
          progress:{state:"invalid"},valid:()=>++count<2},[]);
      }catch{
        const prior=await store.navigation();
        await store.navigationCheckpoint(prior.id,{state:"stale"},0);
        return [count,prior.revision,prior.reserved,(await store.navigation()).progress.state];
      }
    });
    assert.deepEqual(rollback,[2,1,true,"active"]);
    await p.reload({waitUntil:"domcontentloaded"});await ready(p);
    await p.locator(".nav-prep .nav-start").click();
    await p.waitForFunction(()=>s.record?.revision===1);
    assert.deepEqual(await p.evaluate(()=>[s.record.returnTo.target.chain,s.state.approach.meters,requests,audio]),[0,before[3],[],[]]);
    await p.locator("#basemapButton").click();await p.locator("#basemapOffline").click();
    await p.locator(".offline-grid").waitFor({state:"attached"});
    await p.locator(".offline-grid-head").waitFor();
    assert.equal(await p.locator(".nav-head").isVisible(),false);
    await action("Offline-Karten schließen");
    await action("Rückroute abbrechen");
    await p.waitForFunction(()=>s.record?.revision===2);
    assert.deepEqual(await p.evaluate(()=>s.record.journey),path);
    await action("Navigation beenden");await action("Beenden");
    await p.locator(".nav-pilot").waitFor({state:"detached"});
    await p.evaluate(async()=>{
      const plan=new Pin2MapActiveCarRoute.ActiveCarRoute();
      const pins={a:{lat:48.777,lng:9.179},b:{lat:48.780,lng:9.179}};
      plan.setEndpoint("start","a");plan.setEndpoint("target","b");
      const source=new Pin2MapCarRouteSession.CarRouteSession({plan,getPin:id=>pins[id],calculate:route,onChange(){},onError:e=>{throw Error(e);}});
      source.mode="pedestrian";await source.recalculate();
      const journey=Pin2MapNavigationPlan.journey(source.navigationSnapshot());
      await s.start({journey,entry:{chain:0,along:0},style:"bright"});
      s.calculate=r=>new Promise(resolve=>{requests.push(r.mode);window.finish=()=>resolve(route(r));});
      pilot.show();leave();
    });
    await p.locator('[data-status="pending"] .nav-notice').waitFor();await shot("pending");
    await p.evaluate(()=>finish());
    await p.locator('[data-status="success"] .nav-notice').waitFor();await shot("success");
    assert.deepEqual(await p.evaluate(async()=>{
      const saved=await s.saved();return [saved.source,saved.revision,saved.reserved,saved.progress.along,requests];
    }),["reroute",1,true,0,["pedestrian"]]);
    await p.locator(".nav-voice").click();
    assert.equal(await p.evaluate(()=>s.options.speech),false);
    await action("Navigation beenden");await action("Beenden");
    await p.locator(".nav-pilot").waitFor({state:"detached"});
    assert.equal(await p.evaluate(()=>pilot.map.bearing.angle),0);
    assert.deepEqual(errors,[]);
  }finally{await ctx.close();}
}
module.exports=run;
if(require.main===module)(async()=>{
  for(const name of ["chromium","webkit"]){
    const browser=await pw[name].launch({args:name==="chromium"?["--enable-unsafe-swiftshader"]:[]});
    try{await run(browser,name,process.env.PIN2MAP_TEST_URL,process.env.PIN2MAP_NAV_ARTIFACTS);}
    finally{await browser.close();}
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
