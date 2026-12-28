"use strict";
const assert=require("node:assert/strict");
const {chromium,webkit,devices}=require("playwright");
(async()=>{
 for(const engine of (process.env.CHROMIUM_ONLY?[chromium]:[chromium,webkit])){
  const browser=await engine.launch({executablePath:engine===chromium?process.env.PIN2MAP_CHROMIUM_EXECUTABLE:undefined});
  try{
   const page=await browser.newPage({...devices["iPhone 13"],ignoreHTTPSErrors:true,serviceWorkers:"block"});
   await page.addInitScript(()=>{
    Object.defineProperty(window,"Pin2MapLeafletAdapter",{configurable:true,set(Adapter){
     Object.defineProperty(window,"Pin2MapLeafletAdapter",{value:Adapter,writable:true});
     const mount=Adapter.mount;
     Adapter.mount=(...args)=>window.areaPinTestMap=mount.apply(Adapter,args);
    }});
   });
   const base=process.env.PIN2MAP_TEST_URL;
   await page.goto(base,{waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
   const before=await page.evaluate(async()=>{
    const store=await Pin2MapIndexedDBProjectStore.open();
    const p=Pin2MapProjectModel.defaultProject();
    p.viewport={lat:49,lng:8,zoom:11};
    p.labelsVisible=false;
    p.layers[0].color="#0869c9";
    const ring=(x,y,n)=>[[x,y],[x+n,y],[x+n,y+n],[x,y+n],[x,y]];
    p.areas=[
     {id:"a",name:"Testgebiet",kind:"area",layerId:"private",color:"#bc1234",
      geometry:{type:"Polygon",coordinates:[ring(7.94,48.95,.05),ring(7.953,48.963,.024)]}},
     {id:"b",name:"Testsee",kind:"lake",layerId:"layer-1",
      geometry:{type:"MultiPolygon",coordinates:[[ring(8.02,48.99,.034)],[ring(8.06,49.045,.008)]]}}
    ];
    p.pins=[{id:"p",name:"Ort",layerId:"private",lat:49.045,lng:7.96}];
    p.rivers=[{id:"r",name:"Fluss",layerId:"private",chains:[[[48.95,8.06],[49.02,8.065]]]}];
    await store.saveProject(p);store.close();
    return {areas:p.areas,pins:p.pins,rivers:p.rivers};
   });
   await page.reload({waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
   const symbols=page.locator("#map .p2m-area-pin");
   assert.equal(await symbols.count(),3,"Area and lake must have a marker with name labels disabled");
   assert.equal(await page.locator("#map .pin-icon").count(),1);
   assert.equal(await page.locator("#map .p2m-river-name-label").count(),0);
   const area=page.locator('.p2m-area-name-wrap[aria-label="Testgebiet"] .p2m-area-pin');
   assert.equal(await area.evaluate(el=>el.style.getPropertyValue("--p2m-feature-layer-color")),"#0869c9");
   const dimensions=async()=>{const {width,height}=await area.boundingBox();return {width,height};};
   const positions=()=>page.evaluate(()=>Object.fromEntries(
    window.areaPinTestMap.getAreaLabelTargets().map(({id,position})=>[id,position])));
   const stable=await positions();
   assert.equal(await page.evaluate(({areas,stable})=>areas.every(({id,geometry})=>{
    const {lat,lng}=stable[id];
    return Pin2MapAreaGeometry.containsPoint(geometry,lng,lat);
   }),{areas:before.areas,stable}),true,"Pins must lie inside the original geometry");
   const size=await dimensions();
   await page.getByRole("button",{name:"Vergrößern",exact:true}).tap();
   await page.getByLabel("Zoomstufe 12",{exact:true}).waitFor();
   assert.deepEqual(await dimensions(),size);
   assert.deepEqual(await positions(),stable);
   await page.evaluate(()=>window.areaPinTestMap.panBy({x:8,y:5},{animate:false}));
   assert.deepEqual(await positions(),stable);
   await area.tap();
   await page.locator("#geometryEditor").waitFor();
   assert.equal(await page.locator("#geometryName").inputValue(),"Testgebiet");
   const after=await page.evaluate(async()=>{
    const store=await Pin2MapIndexedDBProjectStore.open();
    const {areas,pins,rivers}=await store.loadProject();
    store.close();
    return {areas,pins,rivers};
   });
   assert.deepEqual(after.areas,before.areas);
   assert.deepEqual(after.pins.map(({id,name,lat,lng,layerId})=>({id,name,lat,lng,layerId})),before.pins);
   assert.deepEqual(after.rivers,before.rivers);
   await page.locator("#geometryEditor .geometry-color").tap();
   await page.locator(".geometry-native-color").fill("#102938");
   await page.locator("#geometryEditor .geometry-ok").tap();
   await page.waitForFunction(()=>[...document.querySelectorAll("#map path")].some(path=>path.getAttribute("fill")==="#102938"));
   assert.equal(await area.evaluate(el=>el.style.getPropertyValue("--p2m-feature-layer-color")),"#0869c9");
   const labelToggle=page.locator("#labelsToggle");
   await labelToggle.tap(); // Global labels on.
   await labelToggle.click({button:"right"}); // Open the per-type menu without toggling.
   await page.locator('[data-name-label="areas"]').check();
   await page.locator('[data-name-label="lakes"]').check();
   await page.locator('[data-name-label="rivers"]').check();
   assert.equal(await page.locator("#map .p2m-area-name-label:visible").count(),2);
   assert.equal(await page.locator("#map .p2m-river-name-label").count(),1);
   assert.equal(await symbols.count(),3,"Labels supplement the existing status handles");
   await page.locator('[data-name-label="areas"]').uncheck();
   await page.locator('[data-name-label="lakes"]').uncheck();
   await labelToggle.tap();
   assert.deepEqual(await positions(),stable,"Label toggles reuse geographic symbol positions");
   await page.locator("#layersButton").tap();
   const layer=page.locator('#layersList .layer-eye').nth(1);
   await layer.tap();
   assert.equal(await symbols.count(),2);
   await layer.tap();
   assert.equal(await symbols.count(),3);
   await page.locator("#layersClose").tap();
   await area.tap();
   await page.locator("#geometryEditor .geometry-remove").tap();
   await page.locator("#geometryDeleteDialog button[value=confirm]").tap();
   await area.waitFor({state:"detached"});
   assert.equal(await symbols.count(),2);
   // Put a normal pin exactly at the lake symbol and exercise mixed overlap zoom.
   const beforeOverlap=await page.evaluate(()=>window.areaPinTestMap.getViewport().zoom);
   await page.evaluate(async lake=>{
    const store=await Pin2MapIndexedDBProjectStore.open();
    const p=await store.loadProject();
    p.pins[0]={...p.pins[0],...lake};
    p.viewport={...lake,zoom:12};
    await store.saveProject(p);store.close();
   },stable.b);
   await page.reload({waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
   const lake=page.locator('.p2m-area-name-wrap[aria-label="Testsee"] .p2m-area-pin');
   // The ordinary marker may sit above the symbol. Click whichever hit
   // target is topmost at the shared coordinate.
   const box=await lake.boundingBox();
   await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);
   await page.waitForFunction(initial=>window.areaPinTestMap.getViewport().zoom>initial,beforeOverlap);
   assert.equal(await page.locator("#geometryEditor").isHidden(),true);
   console.log(engine.name(),"area and lake symbols, actual area dialog, fixed zoom size, preserved records");
  }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
