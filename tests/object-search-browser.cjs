"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs");
const {setTimeout:delay}=require("node:timers/promises");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"https://pin2map.github.io/pin2map-new-test/preview/";
const artifact="search-chooser-regression-artifacts";
fs.mkdirSync(artifact,{recursive:true});
async function seed(page){
 await page.evaluate(async()=>{
  const state=window.Pin2MapProjectModel.defaultProject();
  const shown=state.layers[0].id,hidden=state.layers[1].id;
  state.layers[1].visible=false;
  state.allowGeocode=true;
  state.viewport={lat:49.01,lng:8.405,zoom:8};
  state.tags=[{id:"sample",name:"Bodenprobe"},{id:"camp",name:"Campingplatz"},
   ...Array.from({length:148},(_,index)=>({id:"test-"+index,name:"Tag "+(index+1)}))];
  state.pins=[
   {id:"near",name:"Museum Karlsruhe",lat:49.01,lng:8.405,layerId:hidden,tagIds:["sample","camp"]},
   {id:"hidden",name:"Teterow",lat:53.78,lng:12.57,layerId:hidden,tagIds:["sample"]},
   {id:"far",name:"Museum Berlin",lat:52.52,lng:13.4,layerId:shown,note:"Bodenprobe <em>im Museum</em>",tagIds:["camp"]},
   {id:"context",name:"Kontext",lat:49.02,lng:8.42,layerId:shown,tagIds:state.tags.slice(2).map(tag=>tag.id)}
  ];
  state.pins.push({...state.pins[0]});
  for(let i=0;i<37;i++)state.pins.push({id:"spread-"+i,name:"Fernprobe "+i,
   lat:45+i*.25,lng:4+i*.5,layerId:hidden});
  state.areas=[
   {id:"area",name:"Museum Park",layerId:hidden,kind:"area",geometry:{type:"Polygon",
    coordinates:[[[8.4,49],[8.41,49],[8.41,49.01],[8.4,49]]]}},
   {id:"lake",name:"Museum See",layerId:shown,kind:"lake",geometry:{type:"Polygon",
    coordinates:[[[8.7,49],[8.71,49],[8.71,49.01],[8.7,49]]]}}
  ];
  state.rivers=[
   {id:"track",kind:"track",name:"Weser Museum",layerId:hidden,chains:[[[48.99,8.35],[48.98,8.42]]],trackGaps:[]},
   {id:"river",kind:"river",name:"Weser Museum",layerId:shown,chains:[[[49.13,8.5],[49.1,8.6]]]}
  ];
  const store=await window.Pin2MapIndexedDBProjectStore.open();
  try{await store.saveProject(state);}finally{store.close();}
 });
}
(async()=>{
 const engineByName={chromium,webkit};
 const requested=process.env.PIN2MAP_GUIDED_ENGINE;
 if(requested&&!engineByName[requested])throw new Error("Unknown guided search browser: "+requested);
 const engines=requested?[engineByName[requested]]:[chromium,webkit];
 for(const engine of engines){
  const executablePath=engine===chromium?process.env.PIN2MAP_CHROMIUM_EXECUTABLE:undefined;
  const browser=await engine.launch({headless:true,executablePath});
  try{
   for(const [width,height] of [[320,568],[820,1180],[1280,800]]){
    const context=await browser.newContext({viewport:{width,height},serviceWorkers:"block"});
    try{
     await context.addInitScript(()=>{
      navigator.geolocation.watchPosition=fix=>{window.guidedGpsFix=fix;return 0;};
      navigator.geolocation.clearWatch=()=>{};
     });
     const page=await context.newPage(),errors=[],queries=[],failedAssets=[];
     page.on("pageerror",error=>errors.push(error.message));
     page.on("requestfailed",request=>{
      if(request.url().startsWith(base))failedAssets.push([request.url(),request.failure()?.errorText]);
     });
     const limits=[];
     page.on("response",response=>{
      if(!response.url().startsWith(base)||response.status()<400)return;
      failedAssets.push([response.url(),response.status()]);
      if(response.status()===429&&["script","stylesheet"].includes(response.request().resourceType()))
       limits.push(response.headers()["retry-after"]);
     });
     const provider=/nominatim\.openstreetmap\.org\/search/;
     page.on("request",request=>{
      if(provider.test(request.url()))queries.push(request.url());
     });
     const ready=()=>page.locator('html[data-pin2map-ready="true"]').waitFor({state:"attached",timeout:30000});
     const open=async()=>{
      await page.goto("about:blank");
      await page.goto(base,{waitUntil:"domcontentloaded"});
      await ready();
     };
     const navigate=async()=>{
      const limitStart=limits.length,errorStart=errors.length;
      try{await open();}
      catch(error){
       const throttled=limits.slice(limitStart);
       if(base.startsWith("https:")&&throttled.length){
        // Retry only confirmed asset throttling. Leave HTTP caching enabled;
        // routing the fixture earlier disables it for every script.
        const header=throttled.find(value=>value);
        const seconds=Number(header);
        const requested=Number.isFinite(seconds)?seconds*1000:Date.parse(header)-Date.now();
        const wait=Math.max(30000,requested||45000);
        if(wait<=60000){
         console.log("Retry after published asset HTTP 429",JSON.stringify({engine:engine.name(),width,height,wait}));
         errors.splice(errorStart);
         await delay(wait);
         try{await open();return;}
         catch(retryError){error=retryError;}
        }
       }
       const startup=await page.evaluate(()=>({
        document:document.readyState,ready:document.documentElement.dataset.pin2mapReady,
        leaflet:typeof window.L,notice:document.querySelector("#notice")?.textContent
       })).catch(()=>null);
       console.error("Guided search startup",JSON.stringify({engine:engine.name(),width,height,url:page.url(),startup,errors,failedAssets}));
       throw error;
      }
     };
     await navigate();
     await seed(page);
     await navigate();
     await page.evaluate(()=>{
      const previous=L.Map.prototype.setView;
      L.Map.prototype.setView=function(...args){
       window.guidedMap=this;return previous.apply(this,args);
      };
      const fit=L.Map.prototype.fitBounds;
      L.Map.prototype.fitBounds=function(...args){
       window.guidedMap=this;return fit.apply(this,args);
      };
     });
     const input=page.locator("#searchInput"),panel=page.locator("#searchTypeMenu");
     const category=label=>panel.locator(".guided-category").filter({has:page.getByText(label,{exact:true})});
     const button=label=>panel.getByRole("button",{name:label,exact:true});
     const shot=label=>page.screenshot({path:artifact+"/"+engine.name()+"-"+width+"-"+label+".png"});
     const count=async(label,number)=>assert.equal((await category(label).locator(".guided-count").textContent()).trim(),String(number));
     await input.click();
     assert.equal(await panel.locator(".guided-cloud button").count(),150);
     await shot("01-all-tags");
     await panel.getByRole("checkbox",{name:"inkl. unsichtbare"}).uncheck();
     assert.equal(await panel.locator(".guided-cloud button").count(),149);
     await shot("02-visible-tags");
     await panel.getByRole("checkbox",{name:"inkl. unsichtbare"}).check();
     await button("Campingplatz").click();
     await count("Pins",2);
     await shot("04-active-tag");
     await category("Weitere Tags").click();
     await shot("05-further-tags");
     await button("Bodenprobe").click();
     await count("Pins",1);
     await shot("06-and");
     await input.fill("XYZ");
     await panel.getByText("Keine eigenen Treffer",{exact:true}).waitFor();
     await shot("26-empty-intersection");
     await page.keyboard.press("Escape");
     await input.fill("Bodenprobe");
     await count("Notizen",1);
     await count("Alle Treffer",3);
     assert.equal(await category("Pins").count(),0);
     await category("Notizen").click();
     assert.deepEqual(await panel.locator("mark").allTextContents(),["Bodenprobe"]);
     assert.equal(await panel.locator(".guided-snippet em").count(),0);
     await shot("11-note");
     await button("Kategorie schließen").click();
     await category("Tags").click();
     await shot("12-tag-match");
     await button("Bodenprobe").click();
     await count("Pins",2);
     assert.equal(await input.inputValue(),"");
     await button("Bodenprobe entfernen").click();
     await input.fill("Museum");
     await count("Pins",2);
     await count("Flächen",1);
     await count("Seen",1);
     await count("Flüsse",1);
     await count("Tracks",1);
     await count("Notizen",1);
     await count("Alle Treffer",6);
     await shot("07-categories");
     await category("Pins").click();
     assert.deepEqual(await panel.locator(".guided-object-name").allTextContents(),["Museum Karlsruhe","Museum Berlin"]);
     assert.equal(await panel.locator(".guided-title strong").innerText(),"Pins (2)");
     assert.deepEqual(await panel.locator(".guided-object-name mark").allTextContents(),["Museum","Museum"]);
     assert.equal(await page.locator(".pin-marker").count(),2);
     await button("Pins auf Karte zeigen").click();
     assert.equal(await page.locator(".pin-marker").count(),3);
     await input.click();
     assert.equal(await panel.locator(".guided-title strong").innerText(),"Pins (2)");
     await shot("10-pins");
     assert.deepEqual(queries,[]);
     const marker=page.locator(".pin-marker");
     assert.equal(await marker.count(),3);
     await panel.getByRole("button",{name:"Museum Karlsruhe",exact:true}).click();
     await page.getByRole("button",{name:"Suchansicht verwerfen"}).waitFor();
     const controls=await page.locator(".guided-map-actions button").evaluateAll(buttons=>
      buttons.map(button=>[button.offsetWidth,button.offsetHeight,getComputedStyle(button).borderRadius]));
     const mapDiameter=await page.locator("#favoritesButton").evaluate(el=>el.offsetWidth);
     assert.equal(mapDiameter,42);
     assert.deepEqual(controls,Array.from({length:3},()=>[mapDiameter,mapDiameter,"50%"]));
     assert.equal(await page.getByRole("button",{name:"Treffer verschieben"}).isVisible(),true);
     assert.equal(await marker.count(),3);
     assert.equal(await page.locator("#searchClear").isVisible(),true);
     assert.equal(await page.locator("#pinPanel").isHidden(),true);
     await shot("19-one-pin");
     await input.click();
     assert.deepEqual(await panel.locator(".guided-object-name").allTextContents(),["Museum Karlsruhe","Museum Berlin"]);
     await button("Kategorie schließen").click();
     await category("Alle Treffer").click();
     await shot("18-all-hits");
     await page.getByRole("button",{name:"Suche abbrechen",exact:true}).click();
     assert.equal(await marker.count(),2);
     assert.equal(await input.inputValue(),"");
     await page.locator("#settingsButton").click();
     await page.locator("#settingsInterfaceTab").click();
     const keep=page.getByRole("checkbox",{name:"Andere Objekte bei der Suche sichtbar lassen"});
     assert.equal(await keep.isChecked(),true);
     await shot("20-keep-setting");
     await keep.uncheck();
     await shot("25-hide-setting");
     await page.locator('[data-close="settingsPanel"]').click();
     await input.fill("Museum Karlsruhe");
     await button("Pins auf Karte zeigen").click();
     assert.equal(await marker.count(),1);
     await page.getByRole("button",{name:"Kartenansicht behalten"}).click();
     assert.equal(await marker.count(),2);
     await input.fill("Weser");
     await count("Tracks",1);await count("Flüsse",1);
     await shot("13-track-and-river");
     await category("Tracks").click();
     await shot("14-track-list");
     if(width===1280){
      const gps=page.locator("#liveGpsButton");
      const fix=(lat,longitude)=>page.evaluate(([latitude,longitude])=>
       window.guidedGpsFix({coords:{latitude,longitude,accuracy:4},timestamp:Date.now()}),[lat,longitude]);
      const viewport=()=>page.evaluate(()=>{
       const map=window.guidedMap,center=map.getCenter();
       return [center.lat,center.lng,map.getZoom()];
      });
      const preview=async()=>{
       await input.fill("Fernprobe");
       await count("Pins",37);
       await button("Pins auf Karte zeigen").click();
       assert.equal(await page.evaluate(()=>[0,36].every(i=>
        window.guidedMap.getBounds().contains([45+i*.25,4+i*.5]))),true);
      };
      const cancel=()=>page.getByRole("button",{name:"Suchansicht verwerfen"}).click();
      const keepMap=()=>page.getByRole("button",{name:"Kartenansicht behalten"}).click();
      const restore=(actual,expected)=>actual.forEach((value,i)=>assert.ok(Math.abs(value-expected[i])<0.0001));
      await page.keyboard.press("Escape");
      await gps.click();await fix(48.5,9.1);
      const follow=await viewport();
      await preview();
      assert.equal(await gps.getAttribute("data-gps-mode"),"free");
      await fix(48.55,9.13);
      await cancel();
      assert.equal(await gps.getAttribute("data-gps-mode"),"follow");
      restore(await viewport(),[48.55,9.13,follow[2]]);
      await preview();
      const fitted=await viewport();
      await keepMap();
      assert.equal(await gps.getAttribute("data-gps-mode"),"free");
      restore(await viewport(),fitted);
      await preview();await cancel();
      assert.equal(await gps.getAttribute("data-gps-mode"),"free");
      restore(await viewport(),fitted);
      await preview();await keepMap();
      assert.equal(await gps.getAttribute("data-gps-mode"),"free");
      await gps.click();
      restore(await viewport(),[48.55,9.13,follow[2]]);
      await gps.click();
      assert.equal(await gps.getAttribute("data-gps-mode"),"off");
      const off=await viewport();
      await preview();await cancel();
      restore(await viewport(),off);
      await preview();
      const last=await viewport();
      await keepMap();restore(await viewport(),last);
      assert.equal(await gps.getAttribute("data-gps-mode"),"off");
     }
     if(width===820){
      await input.fill("Museum");
      await category("Pins").click();
      await panel.getByRole("button",{name:"Museum Karlsruhe",exact:true}).click();
      await page.clock.install();
      await page.clock.fastForward(61000);
      assert.equal(await page.getByRole("button",{name:"Suchansicht verwerfen"}).isVisible(),true);
      await page.getByRole("button",{name:"Suchansicht verwerfen"}).click();
      await input.fill("Museum");
      await panel.getByRole("checkbox",{name:"inkl. unsichtbare"}).uncheck();
      await count("Pins",1);
      const project=async()=>page.evaluate(async()=>{
       const store=await window.Pin2MapIndexedDBProjectStore.open();
       try{return (await store.loadProject()).layers;}finally{store.close();}
      });
      assert.equal((await project())[1].visible,false);
      await navigate();
      await input.fill("Museum");
      assert.equal(await panel.getByRole("checkbox",{name:"inkl. unsichtbare"}).isChecked(),false);
      await count("Pins",1);
     }
     await input.fill("48356");
     assert.equal(await button("Fluss").count(),0);
     assert.deepEqual(queries,[]);
     await page.route(provider,route=>route.fulfill({json:[]}));
     await button("Neu suchen").click();
     await page.locator("#searchResults").waitFor();
     assert.equal(queries.length,1);
     assert.deepEqual(errors,[]);
     console.log(engine.name(),width,height,"guided categories, tags, map and independent provider passed");
    }finally{await context.close();}
   }
  }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
