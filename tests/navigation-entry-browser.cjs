"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {setup,seed,ready,anchorY}=require("./navigation-storage-browser.cjs");
async function entry(browser,name,base,folder){
  const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});
  const page=await ctx.newPage(),errors=[];
  const prep=page.locator(".nav-prep"),panel=page.locator(".nav-pilot");
  const button=(name,scope=page)=>scope.getByRole("button",{name,exact:true});
  const capture=async tag=>{
    if(folder)await page.screenshot({path:path.join(folder,name+"-"+tag+".png")});
  };
  page.setDefaultTimeout(14000);
  try{
    await ctx.route("https://**/*",r=>r.abort());
    page.on("pageerror",error=>{errors.push(error.message);console.error(error.message);});
    await setup(page);
    await page.addInitScript(()=>{
      window.watches=0;
      Object.defineProperty(navigator,"geolocation",{value:{
        watchPosition(ok){window.receive=ok;return ++watches;},clearWatch(){watches--;}
      }});
      Object.defineProperty(window,"Pin2MapNavigationPilot",{configurable:true,set(Type){
        Object.defineProperty(window,"Pin2MapNavigationPilot",{value:class extends Type{
          constructor(...args){super(...args);window.pilot=this;}
        }});
      }});
    });
    await page.goto(base,{waitUntil:"domcontentloaded"});await ready(page);
    await page.locator("#settingsButton").click();
    await page.locator("#settingsRoutingTab").click();
    const seconds=page.locator("#navigationSeconds");
    assert.equal(await seconds.inputValue(),"60");
    await seconds.selectOption("75");
    await capture("seconds");
    await page.evaluate(async xml=>{
      const store=await Pin2MapIndexedDBProjectStore.open(),project=Pin2MapProjectModel.defaultProject();
      const track=Pin2MapProjectTransfer.gpxRead(xml).project.rivers[0];
      track.chains=[[[48.777,9.179],[48.778,9.179],[48.778,9.181]]];
      track.waypoints=[];track.trackSamples=[];track.trackGaps=[];
      project.rivers.push(track);project.viewport={lat:48.777,lng:9.179,zoom:16};
      try{await store.saveProject(project);}finally{store.close();}
    },fs.readFileSync(path.join(__dirname,"fixtures/tracks01/01-einzel.gpx"),"utf8"));
    const open=async()=>{
      await page.reload({waitUntil:"domcontentloaded"});await ready(page);
      await page.locator(".project-track-endpoint.is-start").click();
      await button("Navigation vorbereiten").click();await prep.waitFor();
    };
    const close=async()=>{
      await button("Navigation beenden").click();await button("Beenden").click();
      await panel.waitFor({state:"detached"});
      assert.deepEqual(await page.evaluate(async()=>[watches,await pilot.session.saved()]),[0,null]);
    };
    await open();
    assert.equal(await seconds.inputValue(),"75");
    await prep.getByLabel("Modus").selectOption("bicycle");
    await prep.getByLabel("Richtung").selectOption("reverse");
    await prep.locator("input").fill("30");
    await prep.locator("select").last().selectOption("bright");
    await prep.getByText(/Kacheln fehlen/).waitFor();
    assert.ok(await prep.locator(".nav-start").isEnabled());
    assert.match(await prep.innerText(),/GPS-Start möglich/);
    await capture("prepare");
    await button("Offline-Karten verwalten",prep).click();
    await button("Offline-Karten schließen").click();
    assert.equal(await prep.locator("input").inputValue(),"30");
    assert.equal(await page.evaluate(()=>!!manager.queue.active),false);
    // A real start on an empty library needs no additional confirmation.
    await button("Mit GPS starten",prep).click();
    await panel.locator(".nav-bottom").waitFor();
    assert.match(await panel.locator(".nav-notice").innerText(),/Kartenlücken/);
    assert.deepEqual(await page.evaluate(async()=>{
      const saved=await pilot.session.saved();
      return [saved.packages,saved.reserved,watches,!!manager.queue.active];
    }),[[],false,1,false]);
    const anchor=await page.evaluate(async()=>{
      const s=pilot.session,c=s.stage.chains[0],now=Date.now();
      for(const i of [0,1]){
        const [latitude,longitude]=Pin2MapNavigationGeometry.pointAt(c,30+i);
        receive({timestamp:now-1100+i*1000,coords:{latitude,longitude,accuracy:3}});
      }
      await s.writes;
      const b=pilot.map.livePoint.getElement().getBoundingClientRect();
      return [s.state.state,(await s.saved()).progress.state,s.failure,b.y+b.height/2];
    });
    assert.deepEqual(anchor.slice(0,3),["active","active",null]);
    assert.ok(Math.abs(anchor[3]-(await anchorY(page)))<2);
    const firstDistance=await panel.locator(".nav-distance").innerText();
    assert.equal(await panel.locator(".nav-scale").innerText(),"375 m");
    assert.equal(await panel.locator(".nav-distance").innerText(),firstDistance);
    assert.ok((await panel.locator(".nav-meter").getAttribute("aria-valuetext")).endsWith("Beginn bei "+firstDistance));
    assert.equal(await panel.locator(".nav-meter").getAttribute("aria-valuenow"),"0");
    await capture("without-coverage");
    await page.reload({waitUntil:"domcontentloaded"});await ready(page);
    await prep.getByText(/Kacheln fehlen/).waitFor();
    await button("Fortsetzen",prep).click();
    await panel.locator(".nav-bottom").waitFor();
    assert.match(await panel.locator(".nav-notice").innerText(),/Kartenlücken/);
    assert.equal(await panel.locator(".nav-scale").innerText(),"375 m");
    assert.equal(await panel.locator(".nav-distance").innerText(),firstDistance);
    assert.ok((await panel.locator(".nav-meter").getAttribute("aria-valuetext")).endsWith("Beginn bei "+firstDistance));
    assert.equal(await panel.locator(".nav-meter").getAttribute("aria-valuenow"),"0");
    await close();
    await open();
    await prep.getByLabel("Modus").selectOption("bicycle");
    await prep.getByLabel("Richtung").selectOption("reverse");
    await prep.locator("input").fill("30");
    await button("Simulation ohne GPS",prep).click();
    await panel.locator(".nav-bottom").waitFor();
    assert.deepEqual(await page.evaluate(()=>[pilot.session.stage.mode,pilot.session.stage.reverse,pilot.session.state.entry,watches]),
      ["bicycle",true,30,0]);
    assert.match(await panel.locator(".nav-label").innerText(),/Simulation/);
    await close();
    await open();
    await seed(page);
    await button("Offline-Karten verwalten",prep).click();
    await button("Offline-Karten schließen").click();
    await prep.getByText(/vollständig geprüft/).waitFor();
    await capture("ready");
    await button("Mit GPS starten",prep).click();
    await panel.locator(".nav-bottom").waitFor();
    const fix=async m=>page.evaluate(async m=>{
      const now=Date.now();
      for(const i of [0,1])receive({timestamp:now-1100+i*1000,
        coords:{latitude:48.777+(m+i)/111195,longitude:9.179,accuracy:3}});
      const s=pilot.session;
      await s.writes;
      const b=pilot.map.livePoint.getElement().getBoundingClientRect();
      return [watches,s.state.state,Math.round(b.x+b.width/2),Math.round(b.y+b.height/2)];
    },m);
    const [count,state,x,y]=await fix(0);
    assert.deepEqual([count,state],[1,"active"]);
    assert.ok(Math.abs(x-195)<2&&Math.abs(y-(await anchorY(page)))<2,[x,y]);
    await button("Streckenübersicht").click();
    assert.equal(await page.evaluate(()=>pilot.gps.mode),"free");
    await page.locator("#liveGpsButton").click();
    await button("Pausieren").click();
    await page.evaluate(()=>pilot.session.writes);
    await page.reload({waitUntil:"domcontentloaded"});await ready(page);
    await prep.waitFor();assert.match(await prep.innerText(),/Pausiert/);
    assert.equal(await page.evaluate(()=>watches),0);
    await capture("resume");
    await button("Fortsetzen",prep).click();await panel.locator(".nav-bottom").waitFor();
    assert.deepEqual(await page.evaluate(()=>[pilot.session.state.state,pilot.session.state.seconds]),["locating",75]);
    assert.deepEqual((await fix(25)).slice(0,2),[1,"active"]);
    await close();
    assert.deepEqual(errors,[]);
    console.log(name,"PASS N08/09/11/13/16/17 track, reverse, GPS with and without offline maps, simulation, GPS, lower third, resume and end");
  }catch(error){
    console.error((await prep.allInnerTexts()).join("").slice(0,600));await capture("failure");throw error;
  }finally{await ctx.close();}
}
module.exports={entry};
if(require.main===module)(async()=>{
  for(const name of ["chromium","webkit"]){
    const browser=await require("playwright")[name].launch();
    try{await entry(browser,name,process.env.PIN2MAP_TEST_URL,process.env.PIN2MAP_NAV_ARTIFACTS);}
    finally{await browser.close();}
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
