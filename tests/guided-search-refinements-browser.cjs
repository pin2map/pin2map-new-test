"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {chromium,webkit}=require("playwright");
const fixture=require("./fixtures/guided-search/Suchfaelle.json");
const base=process.env.PIN2MAP_TEST_URL;
const baseline=process.env.PIN2MAP_GUIDED_BASELINE==="1";
const output=process.env.PIN2MAP_GUIDED_ARTIFACTS||"guided-refinement-artifacts";
fs.mkdirSync(output,{recursive:true});
async function seed(page){
 await page.evaluate(async data=>{
  const state=Pin2MapProjectModel.defaultProject();
  state.layers=[...state.layers,...data.layers];
  state.viewport={lat:48.78,lng:9.18,zoom:12};
  state.allowGeocode=true;
  const ring=(lng,lat)=>[[lng,lat],[lng+.012,lat],[lng+.012,lat+.009],[lng,lat+.009],[lng,lat]];
  state.pins=data.pins.map((item,i)=>({...item,lat:48.79+i*.007,lng:9.14+i*.009}));
  state.areas=data.areas.map((item,i)=>({...item,geometry:{type:"Polygon",coordinates:[ring(9.16+i*.032,48.77+i*.008)]}}));
  state.rivers=data.rivers.map((item,i)=>({...item,chains:[[[48.75+i*.009,9.17],[48.76+i*.009,9.19]]]}));
  state.tags=data.tags;
  const gpx=Pin2MapProjectTransfer.gpxRead(
   '<gpx><trk><name>GPX-Probe</name><trkseg><trkpt lat="48.82" lon="9.17"/><trkpt lat="48.83" lon="9.18"/></trkseg></trk></gpx>',
   DOMParser,{filename:"GPX-Probe.gpx"}).project.rivers[0];
  const route=Pin2MapGpxAttachmentExport.prepareLine({
   mode:"car",legs:[{geometry:{type:"LineString",coordinates:[[9.17,48.82],[9.18,48.83]]}}]
  },state.rivers,"a");
  const gps=new Pin2MapLiveGpsTrack.LiveGpsTrack();
  gps.fix({lat:48.82,lng:9.17,accuracy:4},1000);
  gps.fix({lat:48.821,lng:9.171,accuracy:4},10000);
  for(const track of [gpx,{...route,id:"route-probe"},{...gps.snapshot(),name:"GPS-Probe",id:"gps-probe"}])
   Pin2MapProjectFeatures.createTrack(state,track,"a");
  const store=await Pin2MapIndexedDBProjectStore.open();
  try{await store.saveProject(state);}finally{store.close();}
 },fixture);
}
(async()=>{
 for(const engine of [chromium,webkit]){
  const browser=await engine.launch({executablePath:engine===chromium?process.env.PIN2MAP_CHROMIUM_EXECUTABLE:undefined});
  try{
   const views=process.env.PIN2MAP_GUIDED_LIVE==="1"?[[320,568],[1280,800]]:
    [[320,568],[390,844],[768,1024],[1180,820],[1280,800]];
   for(const [width,height] of views){
    const context=await browser.newContext({viewport:{width,height},hasTouch:width<1200,isMobile:width<500,
     ignoreHTTPSErrors:true,serviceWorkers:"block"});
    try{
     let providerCalls=0;
     await context.route(/nominatim\.openstreetmap\.org\/search/,route=>{
      providerCalls++;return route.fulfill({json:[]});
     });
     const page=await context.newPage();
     const ready=()=>page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
     await page.goto(base,{waitUntil:"domcontentloaded"});await ready();
     await seed(page);await page.reload({waitUntil:"domcontentloaded"});await ready();
     const panel=page.getByRole("region",{name:"Geführte Suche"}),input=page.locator("#searchInput");
     const category=label=>panel.locator(".guided-category").filter({has:page.getByText(label,{exact:true})});
     const count=async(label,n)=>assert.equal((await category(label).locator(".guided-count").textContent()).trim(),String(n));
     const shot=label=>page.screenshot({path:output+"/"+engine.name()+"-"+width+"-"+label+".png"});
     const color=page.locator('.p2m-area-name-wrap[aria-label="Stuttgart Gebiet"] .p2m-area-pin');
     await color.waitFor({state:"attached"});
     assert.equal((await color.evaluate(el=>el.style.getPropertyValue("--p2m-feature-layer-color"))).toUpperCase(),
      baseline?"#ED3434":"#0869C9");
     if(!baseline){
      for(const [name,owner] of [["Gebiet","area"],["See","area"],["Fluss","river"]]){
       const marker=page.locator('.p2m-'+owner+'-name-wrap[aria-label="Stuttgart '+name+'"]');
       const color=await marker.evaluate(el=>{
        const handle=el.querySelector(".p2m-area-pin");
        const label=el.querySelector(".p2m-area-name-label,.p2m-river-name-label");
        return {handle:getComputedStyle(handle).backgroundColor,strip:label&&getComputedStyle(label,"::before").backgroundColor};
       });
       if(color.strip)assert.equal(color.handle,color.strip);
      }
     }
     await shot("farben");
     const enter=()=>width<1200?input.tap():input.click();
     await enter();
     assert.equal(await input.evaluate(el=>el===document.activeElement),!baseline);
     await shot("06-tags");
     if(baseline)await enter();
     await page.keyboard.type("Stuttgart");
     assert.equal(await input.inputValue(),"Stuttgart");
     for(const [name,n] of [["Pins",2],["Flächen",1],["Seen",1],["Flüsse",1],["Tracks",3],["Notizen",3],["Alle Treffer",10]])await count(name,n);
     await shot("01-bestand");
     if(baseline){
      await category("Tracks").click();
      assert.equal(await panel.locator(".guided-title strong").textContent(),"Tracks (3)");
      await shot("04-tracks");
      continue;
     }
     if(width===1280){
      for(const query of ["GPX-Probe","Route - Auto","GPS-Probe"]){
       await input.fill(query);
       await count("Tracks",1);
       assert.equal(await category("Flüsse").count(),0);
      }
      await input.fill("Stuttgart");
     }
     const scope=panel.getByRole("checkbox",{name:"inkl. unsichtbare"});
     await scope.uncheck();
     await count("Tracks",2);await count("Alle Treffer",9);
     await shot("02-sichtbar");
     await page.reload({waitUntil:"domcontentloaded"});await ready();
     await input.fill("Stuttgart West");
     assert.equal(await scope.isChecked(),false);
     assert.equal(await category("Tracks").count(),0);
     await panel.locator(".guided-scope label").click();
     await count("Tracks",1);
     await input.fill("Feierabendrunde");await count("Tracks",1);
     await input.fill("Start in Stuttgart");await count("Notizen",1);
     assert.equal(await category("Tracks").count(),0);
     await input.fill("Stuttgart");
     const action=panel.getByRole("button",{name:"Neu suchen"});
     const bounds=await action.boundingBox();
     await input.fill("70173");
     assert.equal(await panel.getByRole("button",{name:"Fluss",exact:true}).count(),0);
     assert.deepEqual(await action.boundingBox(),bounds);
     await shot("03-postleitzahl");
     await input.fill("48.77, 9.18");
     assert.equal(await panel.getByRole("button",{name:"Fluss",exact:true}).count(),0);
     await input.fill("Stuttgart");
     const list=panel.locator(".guided-body");
     if(width===320){
      await page.evaluate(()=>{
       Object.defineProperty(window,"visualViewport",{configurable:true,value:{offsetLeft:0,offsetTop:0,width:innerWidth,height:236}});
       window.dispatchEvent(new Event("resize"));
      });
      const last=category("Alle Treffer");
      await last.scrollIntoViewIfNeeded();
      assert.equal(await last.evaluate(el=>{
       const r=el.getBoundingClientRect();
       return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      }),true);
      assert.ok(await list.evaluate(el=>el.scrollTop)>0);
      await page.evaluate(()=>{delete window.visualViewport;window.dispatchEvent(new Event("resize"));});
     }
     await category("Tracks").click();
     assert.equal(await panel.locator(".guided-title strong").textContent(),"Tracks (3)");
     await shot("04-tracks");
     await panel.getByRole("button",{name:"Kategorie schließen"}).click();
     assert.equal(await input.inputValue(),"Stuttgart");
     await panel.getByRole("button",{name:"Tracks auf Karte zeigen"}).click();
     await shot("05-karte");
     await page.getByRole("button",{name:"Suche abbrechen",exact:true}).click();
     assert.equal(await input.inputValue(),"");
     assert.equal(await input.evaluate(el=>el===document.activeElement),false);
     assert.equal(await panel.isHidden(),true);
     if(width===1280){
      await page.evaluate(async()=>{
       const store=await Pin2MapIndexedDBProjectStore.open();
       try{
        const data=await store.loadProject();
        data.layers.find(layer=>layer.id==="b").visible=true;
        for(const item of [...data.areas,data.rivers.find(item=>item.id==="f1")])item.layerId="b";
        await store.saveProject(data);
       }finally{store.close();}
      });
      await page.reload({waitUntil:"domcontentloaded"});await ready();
      for(const [name,owner] of [["Gebiet","area"],["See","area"],["Fluss","river"]]){
       const marker=page.locator('.p2m-'+owner+'-name-wrap[aria-label="Stuttgart '+name+'"] .p2m-area-pin');
       assert.equal((await marker.evaluate(el=>el.style.getPropertyValue("--p2m-feature-layer-color"))).toUpperCase(),"#289D54");
      }
      assert.equal(await page.locator('#map path[stroke="#ED3434"]').count()>0,true);
      await input.fill("Stuttgart");
      assert.equal(await panel.getByText("Vorhandene Objekte",{exact:true}).isVisible(),true);
      assert.equal(await scope.count(),0);
     }
     assert.equal(providerCalls,0);
     console.log(engine.name(),width,height,"guided refinements passed");
    }finally{await context.close();}
   }
  }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
