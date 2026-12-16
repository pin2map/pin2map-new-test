"use strict";
const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
const polygon={type:"Polygon",coordinates:[[[9.8,53.4],[10.3,53.4],[10.3,53.7],[9.8,53.7],[9.8,53.4]]]};

async function run(engine){
 const browser=await engine.launch();
 try{
  const page=await browser.newPage({viewport:{width:980,height:850},ignoreHTTPSErrors:true,serviceWorkers:"block"});
  await page.route(/nominatim\.openstreetmap\.org\/search/,route=>route.fulfill({json:[{
   osm_type:"relation",osm_id:62782,name:"Hamburg",display_name:"Hamburg, Deutschland",
   addresstype:"city",type:"administrative",class:"boundary",address:{country_code:"de"},geojson:polygon
  }]}));
  await page.goto(base);
  await page.locator(".leaflet-container").waitFor();
  await page.evaluate(async()=>{
    const db=await window.Pin2MapIndexedDBProjectStore.open();
    try{
      const data=window.Pin2MapProjectModel.defaultProject();
      data.allowGeocode=true;data.labelsVisible=false;
      await db.saveProject(data);
    }finally{db.close();}
  });
  await page.reload();
  await page.locator(".leaflet-container").waitFor();
  const search=async()=>{
    await page.locator("#searchInput").fill("HH");
    await page.locator('[data-search-type="plate"]').click();
    await page.locator("#searchResults .result").filter({hasText:"Hamburg"}).first().click();
  };
  const names=()=>page.evaluate(async()=>{
    const db=await window.Pin2MapIndexedDBProjectStore.open();
    try{return (await db.loadProject()).areas.map(area=>area.name);}
    finally{db.close();}
  });
  const preview=page.locator(".p2m-plate-area-handle");
  const prompt=page.locator("#plateAreaConfirm");
  await search();
  await page.waitForFunction(async()=>{
    if(document.querySelector(".p2m-plate-area-handle"))return true;
    const db=await window.Pin2MapIndexedDBProjectStore.open();
    try{return (await db.loadProject()).areas.length>0;}
    finally{db.close();}
  },null,{timeout:12000});
  assert.deepEqual(await names(),[],"HH must remain outside project storage until adoption");
  await preview.waitFor();
  const path=page.locator(".p2m-temporary-plate-geometry");
  assert.equal(await path.getAttribute("stroke"),"#e64294");
  assert.equal(await path.getAttribute("stroke-dasharray"),"7 5");
  assert.equal(await page.locator(".p2m-plate-area-wrap .p2m-plate-label").isVisible(),false);
  await preview.click();
  await prompt.getByText("Temporäres Suchobjekt").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await prompt.isHidden(),true);
  assert.equal(await preview.isVisible(),true);
  await preview.click();
  await prompt.getByRole("button",{name:"Entfernen"}).click();
  await preview.waitFor({state:"detached"});
  assert.deepEqual(await names(),[]);
  await search();
  await preview.click();
  await prompt.getByRole("button",{name:"Übernehmen"}).click();
  await page.locator("#geometryEditor").waitFor();
  await preview.waitFor({state:"detached"});
  await page.waitForFunction(async()=>{
    const db=await window.Pin2MapIndexedDBProjectStore.open();
    try{return (await db.loadProject()).areas.length===1;}
    finally{db.close();}
  });
  assert.deepEqual(await names(),["🇩🇪 HH (Hamburg)"]);
  console.log(engine.name()+": HH transient preview, removal and explicit adoption passed");
 }finally{await browser.close();}
}
(async()=>{
 for(const engine of [chromium,webkit]){
   if(!process.env.PIN2MAP_TEST_ENGINE||engine.name()===process.env.PIN2MAP_TEST_ENGINE)await run(engine);
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
