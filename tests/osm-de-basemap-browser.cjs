"use strict";

const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
const tileHost="https://tile.openstreetmap.de/";
const fixture='<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">'+
  '<rect width="256" height="256" fill="green"/></svg>';

async function verify(engine){
  const browser=await engine.launch();
  try{
    const page=await browser.newPage({serviceWorkers:"block"});
    await page.route(tileHost+"**",route=>route.fulfill({contentType:"image/svg+xml",body:fixture}));
    await page.goto(base,{waitUntil:"domcontentloaded"});
    await page.locator("#basemapButton").click();
    const german=page.locator('[data-basemap="osm-de"]');
    assert.equal(await german.innerText(),"OSM Deutsch");
    const choices=await page.locator("#basemapMenu [data-basemap]").evaluateAll(
      items=>items.map(item=>item.dataset.basemap));
    assert.deepEqual(choices,["street","osm-de","international","humanitarian","topo","satellite"]);
    await german.click();
    await page.waitForFunction(host=>[...document.images].some(
      img=>img.src.startsWith(host)&&img.naturalWidth===256),tileHost);
    const attribution=page.locator(".leaflet-control-attribution");
    assert.match(await attribution.innerText(),/OSM Deutsch.*FOSSGIS/);
    assert.equal(await attribution.getByRole("link",{name:"Fehler melden"}).getAttribute("href"),
      "https://www.openstreetmap.org/fixthemap");
    await page.evaluate(async()=>{
      const store=await window.Pin2MapIndexedDBProjectStore.open();
      const deadline=performance.now()+5000;
      do{
        if((await store.loadProject())?.basemap==="osm-de")return;
        await new Promise(resolve=>setTimeout(resolve,25));
      }while(performance.now()<deadline);
      throw new Error("OSM Deutsch preference was not saved");
    });
    await page.reload({waitUntil:"domcontentloaded"});
    await page.waitForFunction(host=>[...document.images].some(
      img=>img.src.startsWith(host)&&img.naturalWidth===256),tileHost);
    assert.equal(await german.getAttribute("aria-pressed"),"true");
    assert.equal(await page.locator('#settingsServicesContent a[href^="mailto:"]').count(),1);
    let installedTileRequests=0;
    await page.route(tileHost+"**",route=>{installedTileRequests++;return route.abort();});
    await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
    await page.reload({waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>[...document.images].some(
      img=>img.src.startsWith("https://tile.openstreetmap.org/")));
    await page.locator("#basemapButton").click();
    assert.equal(await german.isHidden(),true);
    assert.equal(installedTileRequests,0);

  }finally{await browser.close();}
}
(async()=>{
  for(const [name,engine] of Object.entries({chromium,webkit})){
    await verify(engine);
    console.log(name+": OSM Deutsch selection, attribution and persistence");
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
