"use strict";
// Manual, bounded provider pilot only. Never run this loop as a CI batch.
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL;
const folder=process.env.OFM02_PILOT_ARTIFACTS;
// WebKit's inspector "offline" setting rejects navigation before dispatch to
// the worker. Cut the test browser's connections to the configured proxy
// instead. All HTTPS traffic still goes through the inherited Cloud proxy.
async function circuit(){
  const net=require("node:net");
  const upstream=new URL(process.env.HTTPS_PROXY);
  const clients=new Set();
  let disconnected=false;
  const server=net.createServer(client=>{
    if(disconnected){client.destroy();return;}
    const target=net.connect(+upstream.port||80,upstream.hostname);
    clients.add(client);
    client.on("close",()=>{clients.delete(client);target.destroy();});
    target.on("close",()=>client.destroy());
    target.on("error",()=>client.destroy());
    client.on("error",()=>target.destroy());
    client.pipe(target).pipe(client);
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  return {server:"http://127.0.0.1:"+server.address().port,cut(){
    disconnected=true;
    for(const client of clients)client.destroy();
  },close(){server.close();}};
}
async function pilot(engine){
  const chromiumRun=engine===chromium;
  const connection=!chromiumRun&&process.env.HTTPS_PROXY?await circuit():null;
  const proxy=process.env.HTTPS_PROXY?{server:connection?.server||process.env.HTTPS_PROXY,bypass:"127.0.0.1,localhost"}:undefined;
  const browser=await engine.launch({proxy,args:chromiumRun?["--enable-unsafe-swiftshader","--proxy-bypass-list=127.0.0.1;localhost"]:[]});
  const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1});
  const page=await context.newPage();
  const shot=async label=>{if(folder)await page.screenshot({path:folder+"/"+engine.name()+"-"+label+".png"});};
  try{
    await context.addInitScript(()=>{
      Object.defineProperty(window,"Pin2MapLeafletAdapter",{configurable:true,set(Type){
        Object.defineProperty(window,"Pin2MapLeafletAdapter",{value:class extends Type{
          static mount(...args){return window.testAdapter=super.mount(...args);}
        }});
      }});
    });
    let requests=0;
    context.on("request",r=>{if(r.url().includes("tiles.openfreemap.org"))requests++;});
    page.on("pageerror",error=>console.error(error.message));
    const ready=()=>page.waitForFunction(()=>window.testAdapter&&navigator.serviceWorker.controller&&
      document.documentElement.dataset.pin2mapReady==="true",null,{timeout:90000});
    const rendered=async()=>{
      await page.waitForFunction(()=>{
        const map=testAdapter.openFreeMap?.current?.layer?.getMaplibreMap();
        return map?.loaded()&&map.getStyle().sources.openmaptiles.tiles[0].startsWith("p2mofm://")&&
          map.queryRenderedFeatures().some(f=>f.layer.type==="symbol")&&map.listImages().length>0;
      },null,{timeout:90000});
      return page.evaluate(()=>{
        const map=testAdapter.openFreeMap.current.layer.getMaplibreMap();
        return {labels:map.queryRenderedFeatures().filter(f=>f.layer.type==="symbol").length,sprites:map.listImages().length,zoom:map.getZoom()};
      });
    };
    await page.goto(base);await ready();
    await page.evaluate(()=>testAdapter.setView({center:{lat:48.777,lng:9.179},zoom:17},{animate:false}));
    await page.locator("#settingsButton").click();await page.locator("#settingsOfflineMaps").click();
    const library=page.locator("#offlineMapLibrary");
    await library.getByText("Kartenbereich herunterladen").click();
    const dialog=page.locator(".offline-preparation");
    await dialog.locator(".offline-start:enabled").waitFor();
    await dialog.getByLabel("Zoom von").selectOption("13");
    await dialog.getByLabel("Paketname").fill("Stuttgart");
    await dialog.getByRole("checkbox").check();
    console.log(engine.name(),await dialog.locator(".offline-map-totals").innerText());
    const tiles=Number((await dialog.locator(".offline-map-totals").innerText()).match(/(\d+) Kacheln/)[1]);
    assert.ok(tiles>0&&tiles<=10,"Only the Stuttgart pilot area may be downloaded");
    for(const [width,height] of [[320,568],[375,844],[390,844],[1024,768],[1280,800]]){
      await page.setViewportSize({width,height});
      const result=await dialog.evaluate(el=>{
        const box=el.getBoundingClientRect(),start=el.querySelector(".offline-start"),r=start.getBoundingClientRect();
        const fields=[...el.querySelectorAll("input:not([type=checkbox]),select,button")].filter(e=>e.offsetWidth);
        return {width:box.width,height:box.height,hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===start,
          color:getComputedStyle(start).color,background:getComputedStyle(start).backgroundColor,
          fits:box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight&&
          fields.every(e=>e.getBoundingClientRect().height>=42&&e.getBoundingClientRect().right<=box.right+1)};
      });
      console.log(width,result);
      assert.ok(result.fits&&result.hit);
      await shot("plan-"+width);
    }
    await page.setViewportSize({width:390,height:844});
    await dialog.getByText("Auf Karte prüfen").click();
    await shot("coverage");
    await page.locator(".offline-back").click();
    await dialog.locator(".offline-start").click();
    await page.waitForFunction(()=>!document.querySelector(".offline-preparation[open]")||
      !!document.querySelector(".offline-preparation .offline-start:not([hidden])"),null,{timeout:120000});
    if(await dialog.isVisible())throw new Error(await dialog.innerText());
    await library.getByRole("checkbox").check();
    assert.ok(await library.getByText(/Export gesperrt/).isVisible());
    assert.ok(await library.getByRole("button",{name:"Ausgewählte Karten exportieren"}).isDisabled());
    await shot("saved");
    const result=await page.evaluate(async()=>{
      const store=await Pin2MapOfflineMapLibrary.open();const [m]=await store.list();
      await store.verify(m);store.close();
      return {bytes:m.bytes,revision:m.revision,resources:m.resources.length,fonts:m.fonts,ranges:m.ranges,tiles:m.detail,cache:await caches.keys()};
    });
    assert.ok(result.bytes<50000000);
    console.log(result,requests);
    await library.getByRole("button",{name:"Stuttgart auf Karte anzeigen"}).click();
    await library.waitFor({state:"hidden"});
    await page.evaluate(()=>testAdapter.setView({center:{lat:48.777,lng:9.179},zoom:17},{animate:false}));
    console.log("online",await rendered());
    let before=requests;
    if(connection){
      connection.cut();
      if(base.startsWith("http://127.0.0.1:")){
        assert.ok(process.env.OFM02_CUTOFF,"Local pilot requires a controllable test server");
        await fetch(process.env.OFM02_CUTOFF);
      }
      assert.equal(await page.evaluate(()=>fetch("https://tiles.openfreemap.org/planet",{cache:"no-store"})
        .then(()=>true,()=>false)),false,"Provider still reachable");
    }else await context.setOffline(true);
    before=requests;await page.reload();await ready();
    console.log("offline",await rendered());
    await shot("offline-17");
    await page.evaluate(()=>testAdapter.setView({center:{lat:48.778,lng:9.178},zoom:16},{animate:false}));
    console.log("pan",await rendered());
    await shot("offline-16");
    assert.equal(requests,before);
  }catch(error){
    console.error(await page.evaluate(()=>{
      const m=window.testAdapter?.openFreeMap?.current?.layer?.getMaplibreMap();
      return {viewport:window.testAdapter?.getViewport(),loaded:m?.loaded(),features:m?.queryRenderedFeatures().length,
        sprites:m?.listImages().length,zoom:m?.getZoom(),url:m?.getStyle()?.sources?.openmaptiles?.tiles};
    }));
    console.error((await page.locator("dialog[open]").allInnerTexts()).join(" ").slice(-800));await shot("failure");throw error;}
  finally{await browser.close();connection?.close();}
}
(async()=>{
  if(process.env.OFM02_REAL!=="Stuttgart"||!base)throw new Error("Explicit OFM02_REAL=Stuttgart and PIN2MAP_TEST_URL required.");
  if(folder)await fs.mkdir(folder,{recursive:true});
  for(const type of [chromium,webkit])if(!process.env.OFM02_ENGINE||process.env.OFM02_ENGINE===type.name())await pilot(type);
})().catch(error=>{console.error(error);process.exitCode=1;});
