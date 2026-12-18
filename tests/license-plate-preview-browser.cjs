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
      for(let i=0;i<6;i++)data.layers.push({id:"extra-"+i,name:"Testebene "+i,color:"#123456",visible:true});
      await db.saveProject(data);
    }finally{db.close();}
  });
  await page.reload();
  await page.locator(".leaflet-container").waitFor();
  const search=async()=>{
    await page.locator("#searchInput").fill("HH");
    await page.locator('[data-search-type="pin"]').click();
    await page.locator("#searchResults .result").filter({hasText:"Hamburg"}).first().click();
  };
  const names=()=>page.evaluate(async()=>{
    const db=await window.Pin2MapIndexedDBProjectStore.open();
    try{return (await db.loadProject()).areas.map(area=>area.name);}
    finally{db.close();}
  });
  const revision=()=>page.evaluate(async()=>{
    const db=await window.Pin2MapIndexedDBProjectStore.open();
    try{await db.loadProject({trackRevision:true});return db.revision;}
    finally{db.close();}
  });
  const initialRevision=await revision();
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
  const path=page.locator(".p2m-temporary-geometry-visible");
  assert.equal((await path.getAttribute("stroke")).toLowerCase(),"#ff40ff");
  assert.equal(await path.getAttribute("stroke-dasharray"),"7 5");
  assert.equal(await path.evaluate(element=>getComputedStyle(element).animationIterationCount),"3");
  const searchIcon=preview.locator('svg:has(path[d="m21 21-4.34-4.34"])');
  const iconBounds=await searchIcon.boundingBox();
  assert.ok(iconBounds&&iconBounds.width>=16&&iconBounds.height>=16,"The handle has a visible search icon with labels off");
  assert.equal(await page.locator(".p2m-plate-area-wrap .p2m-plate-label").isVisible(),false);
  await page.getByRole("button",{name:"Vergrößern",exact:true}).click();
  await preview.waitFor();
  await page.mouse.move(350,480);
  await page.mouse.down();
  await page.mouse.move(380,510,{steps:10});
  await page.mouse.up();
  await preview.waitFor({timeout:5000});
  await page.locator("#searchInput").fill("HHX");
  assert.equal(await preview.isVisible(),true);
  assert.equal(await revision(),initialRevision,"Preview and viewport movements do not change the stored project revision");
  await page.locator("#map").click({position:{x:720,y:510}});
  await preview.waitFor({state:"detached"});
  await search();
  await preview.waitFor();
  await page.locator("#layersButton").click();
  await page.locator("#layersVisibilityCycle").click();
  await preview.waitFor({state:"detached"});
  await page.locator("#layersVisibilityCycle").click();
  await page.locator("#layersClose").click();
  await search();
  await preview.waitFor();
  await page.reload();
  await page.locator(".leaflet-container").waitFor();
  assert.equal(await preview.count(),0);
  assert.deepEqual(await names(),[]);
  await search();
  await preview.click();
  await prompt.getByText("Übernehmen in Ebene:",{exact:true}).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await prompt.isHidden(),true);
  assert.equal(await preview.isVisible(),true);
  await preview.click();
  assert.equal(await prompt.getByRole("button",{name:"Entfernen"}).count(),0);
  const list=prompt.locator(".temporary-layer-list");
  assert.deepEqual(await list.evaluate(node=>{
    const bottom=node.getBoundingClientRect().bottom;
    return [node.clientHeight,[...node.children].filter(row=>row.getBoundingClientRect().bottom<=bottom).length];
  }),[208,5]);
  const height=await prompt.evaluate(node=>node.offsetHeight);
  assert.equal(await prompt.getByRole("link",{name:"Hamburg"}).getAttribute("href"),
   "https://de.wikipedia.org/w/index.php?search=Hamburg");
  const appearance=await prompt.evaluate(dialog=>{
    const title=getComputedStyle(dialog.querySelector(".temporary-object-title"));
    const name=getComputedStyle(dialog.querySelector(".temporary-layer-name"));
    const eye=getComputedStyle(dialog.querySelector(".temporary-layer-eye"));
    return {title:parseFloat(title.fontSize),name:parseFloat(name.fontSize),
      weight:name.fontWeight,color:eye.backgroundColor,border:eye.borderTopColor};
  });
  assert.ok(appearance.name<appearance.title,JSON.stringify(appearance));
  assert.equal(appearance.weight,"400");
  assert.notEqual(appearance.color,appearance.border);
  const layerSearch=prompt.getByRole("searchbox",{name:"Ebene suchen"});
  assert.equal(await layerSearch.evaluate(input=>getComputedStyle(input).fontSize),"16px");
  await layerSearch.fill("Priv");
  assert.equal(await prompt.evaluate(node=>node.offsetHeight),height);
  await prompt.getByRole("button",{name:"Privat",exact:true}).click();
  assert.equal(await page.locator("#geometryEditor").isHidden(),true);
  const savedPath=page.locator("path.p2m-new-object-blink-geometry");
  assert.equal(await savedPath.evaluate(element=>getComputedStyle(element).animationIterationCount),"3");
  await preview.waitFor({state:"detached"});
  await page.waitForFunction(async()=>{
    const db=await window.Pin2MapIndexedDBProjectStore.open();
    try{return (await db.loadProject()).areas.length===1;}
    finally{db.close();}
  });
  assert.deepEqual(await names(),["🇩🇪 HH (Hamburg)"]);
  console.log(engine.name()+": HH transient preview, map gestures, cleanup and explicit adoption passed");
 }finally{await browser.close();}
}
(async()=>{
 for(const engine of [chromium,webkit]){
   if(!process.env.PIN2MAP_TEST_ENGINE||engine.name()===process.env.PIN2MAP_TEST_ENGINE)await run(engine);
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
