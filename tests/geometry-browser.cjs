"use strict";
/* Isolated Chromium regression for geometry features, both local and
 * actually published Pages Preview. Provider requests are deterministically
 * mocked; no OSM infrastructure is scraped by CI.
 */
const assert=require("node:assert/strict");
const {chromium}=require("playwright");
const fs=require("node:fs");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
async function fitSelectedArea(page,geometry){
 const action=page.getByRole("button",{name:"Objekt als Ganzes zeigen"});
 await action.waitFor({state:"visible"});
 await page.evaluate(geometry=>{
  const original=L.Map.prototype.fitBounds;
  L.Map.prototype.fitBounds=function(bounds,options){
   L.Map.prototype.fitBounds=original;
   const center=this.getCenter(),zoom=this.getZoom();
   const expected=L.geoJSON(geometry).getBounds();
   const fitFrom=start=>{
    this.setView(expected.getCenter(),start,{animate:false});
    original.call(this,bounds,options);
    return {zoom:this.getZoom(),visible:this.getBounds().contains(expected)};
   };
   const low=fitFrom(3),high=fitFrom(this.getMaxZoom());
   window.areaFitCheck={
    correctBounds:bounds.equals(expected),
    completelyVisible:low.visible&&high.visible,
    zoomedIn:low.zoom>3,
    zoomedOut:high.zoom<this.getMaxZoom(),
    sameZoom:low.zoom===high.zoom
   };
   this.setView(center,zoom,{animate:false});
   return this;
  };
 },geometry);
 await action.click();
 assert.deepEqual(await page.evaluate(()=>window.areaFitCheck),
  {correctBounds:true,completelyVisible:true,zoomedIn:true,zoomedOut:true,sameZoom:true});
 await page.locator("#geometryFitArea").waitFor({state:"hidden",timeout:3000});
 assert.ok(await page.locator("#geometryEditor").isHidden());
}
const poly={type:"Polygon",coordinates:[[
  [9.13,48.74],[9.23,48.74],[9.23,48.82],[9.13,48.82],[9.13,48.74]
]]};
const modes=[
  ["pin","map-pin"],
  ["gps","locate-fixed"],
  ["river","river.svg"]
];
const viewports=[
  {name:"desktop",width:1100,height:780,mobile:false},
  {name:"iphone",width:375,height:667,mobile:true}
];
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PIN2MAP_CHROMIUM_EXECUTABLE?
  {executablePath:process.env.PIN2MAP_CHROMIUM_EXECUTABLE}:{})});
 fs.mkdirSync("geometry-browser-artifacts",{recursive:true});
 try{
  for(const view of viewports){
   const context=await browser.newContext({viewport:{width:view.width,height:view.height},
     isMobile:view.mobile,hasTouch:view.mobile,serviceWorkers:"allow"});
   const page=await context.newPage(),errors=[];
   page.on("pageerror",e=>errors.push(e.message));
   await page.route(/nominatim\.openstreetmap\.org\/search/,async route=>{
     const url=new URL(route.request().url());
     const name=url.searchParams.get("q")||"";
     const result={osm_type:"relation",osm_id:123,lat:48.78,lon:9.18,addresstype:name.toLowerCase().includes("see")?"lake":"state",name:name||"Testfläche",
       display_name:name+", Baden-Württemberg, Deutschland",
       class:name.toLowerCase().includes("see")?"natural":"boundary",
       category:name.toLowerCase().includes("see")?"natural":"boundary",
       type:name.toLowerCase().includes("see")?"water":"administrative",
       geojson:poly};
     await route.fulfill({status:200,contentType:"application/json",
       body:JSON.stringify([result])});
   });
   await page.route(/nominatim\.openstreetmap\.org\/reverse/,async route=>
     route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({
       name:"Testgebiet",type:"city",address:{city:"Testgebiet",country_code:"de"}
     })}));
   // River fixtures resemble OSM API full.json; network calls are intercepted.
   await page.route(/api\.openstreetmap\.org\/api\/0\.6\/relation\/12\.json/,async route=>
     route.fulfill({status:200,contentType:"application/json",
       body:JSON.stringify({elements:[{type:"relation",id:12,
         tags:{type:"waterway",name:"Testfluss",waterway:"river"}}]})}));
   await page.route(/api\.openstreetmap\.org\/api\/0\.6\/relation\/12\/full\.json/,async route=>
     route.fulfill({status:200,contentType:"application/json",
       body:JSON.stringify({elements:[
         {type:"node",id:1,lat:48.75,lon:9.14},
         {type:"node",id:2,lat:48.76,lon:9.17},
         {type:"node",id:3,lat:48.78,lon:9.20},
         {type:"way",id:2,nodes:[1,2]},
         {type:"way",id:3,nodes:[2,3]},
         {type:"relation",id:12,tags:{type:"waterway",name:"Testfluss"},
           members:[{type:"way",ref:2,role:"main_stream"},
             {type:"way",ref:3,role:"main_stream"}]}
       ]})}));
   await page.goto(base,{waitUntil:"domcontentloaded",timeout:30000});
   await page.waitForFunction(()=>window.Pin2MapAreaGeometry&&
     window.Pin2MapRiverGeometry&&document.querySelector(".leaflet-container"),
     null,{timeout:20000});
   // Never touch an existing user's project. Each browser context uses a unique
   // empty IndexedDB storage that is discarded after this test.
   await page.evaluate(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{
       const project=window.Pin2MapProjectModel.defaultProject();
       project.allowGeocode=true;
       await db.saveProject(project);
     }finally{db.close();}
   });
   await page.reload({waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.querySelector("#searchInput")&&
     document.querySelector(".leaflet-container"),null,{timeout:15000});
   await page.evaluate(()=>{
     window.__geometryWrites=[];
     const prototype=window.Pin2MapIndexedDBProjectStore.prototype;
     const original=prototype.saveProject;
     prototype.saveProject=function(project){
       window.__geometryWrites.push({at:Date.now(),areas:project.areas?.length,
         rivers:project.rivers?.length,trace:(new Error()).stack?.split("\\n").slice(1,4).join(" | ")});
       return original.call(this,project);
     };
   });
   // Focusing the search input opens the menu without clicking the magnifier.
   await page.locator("#searchInput").click();
   await page.locator("#searchTypeMenu").waitFor({state:"visible",timeout:5000});
   // A popup inside overflow:hidden was previously reported visible by
   // Playwright although its entire lower portion was clipped. Verify
   // actual viewport geometry AND real pointer hit testing.
   const chooserGeometry=await page.evaluate(()=>{
     const menu=document.querySelector("#searchTypeMenu");
     const trigger=document.querySelector("#searchForm").getBoundingClientRect();
     const app=document.querySelector("#app").getBoundingClientRect();
     const rect=menu.getBoundingClientRect();
     const first=menu.querySelector(".search-type-choice").getBoundingClientRect();
     const at=document.elementFromPoint(first.left+first.width/2,first.top+first.height/2);
     return {rect:{left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom},
       triggerBottom:trigger.bottom,triggerCenter:trigger.left+trigger.width/2,
       menuCenter:rect.left+rect.width/2,appRight:app.right,appBottom:app.bottom,
       hit:at?.closest?.(".search-type-choice")?.dataset.searchType||null,
       parentId:menu.parentElement?.id};
   });
   assert.equal(chooserGeometry.parentId,"app","Search chooser must escape clipped form");
   assert.ok(chooserGeometry.rect.top>=chooserGeometry.triggerBottom-1&&
     chooserGeometry.rect.right<=chooserGeometry.appRight+1&&
     chooserGeometry.rect.bottom<=chooserGeometry.appBottom+1&&
     Math.abs(chooserGeometry.triggerCenter-chooserGeometry.menuCenter)<2,
     "Search chooser must be fully visible BELOW the search field: "+JSON.stringify(chooserGeometry));
   assert.equal(chooserGeometry.hit,"pin",
     "First search option must be clickable at its visual center");
   // The cancel × must be precisely centered, even with Safari font metrics.
   await page.locator("#searchInput").fill("S");
   await page.locator("#searchClear").waitFor({state:"visible"});
   assert.equal(await page.locator("#searchClear span").evaluate(el=>{
     const b=getComputedStyle(el,"::before"),a=getComputedStyle(el,"::after");
     return b.left==="11.5px"&&b.top==="11.5px"&&
       a.left==="11.5px"&&a.top==="11.5px"&&
       getComputedStyle(el).fontSize==="0px";
   }),true,"Search clear × must use centered CSS strokes, not a font baseline");
   await page.screenshot({path:"geometry-browser-artifacts/"+view.name+"-search-menu.png"});
   assert.equal(await page.locator(".search-type-choice").count(),4,"Three geographic choices plus saved marker search");
   assert.equal(await page.locator(".search-type-choice.is-selected").count(),0,"Opening must not prehighlight Pin");
   for(let i=0;i<modes.length;i++){
     const option=page.locator(".search-type-choice").nth(i);
     assert.equal(await option.locator((i<=1)?"svg":"img").count(),1,
       "Missing icon "+modes[i][1]);
     assert.equal(await option.locator("kbd").count(),0);
     assert.equal(await option.locator("strong").innerText(),["S","L","F"][i]);
     assert.equal(await option.locator("strong").evaluate(el=>
       getComputedStyle(el).textDecorationLine.includes("underline")),true);
     if(i===1)assert.equal(await option.locator("span").first().innerText(),"GPS-Location");
   }
   assert.equal(await page.locator("#searchTypeMenu").evaluate(el=>getComputedStyle(el).backgroundColor),
     "rgb(255, 255, 255)");
   await page.keyboard.press("Tab");
   assert.equal(await page.locator(".search-type-choice.is-selected").getAttribute("data-search-type"),"pin");
   await page.keyboard.press("ArrowDown");
   assert.equal(await page.locator(".search-type-choice.is-selected").getAttribute("data-search-type"),"gps");
   await page.keyboard.press("ArrowDown");
   assert.equal(await page.locator(".search-type-choice.is-selected").getAttribute("data-search-type"),"river");
   await page.locator("#searchInput").focus();
   await page.keyboard.press("Escape");
   assert.equal(await page.locator("#searchTypeMenu").isHidden(),true);
   await page.locator("#searchInput").fill("");
   await page.keyboard.press("Enter");
   assert.equal(await page.locator("#searchTypeMenu").isHidden(),true,
     "Enter from the input launches default Pin search and closes chooser");
   // GPS permission and coordinates are controlled within this isolated context.
   await context.grantPermissions(["geolocation"],{origin:new URL(base).origin});
   await context.setGeolocation({latitude:47.6501,longitude:9.1802,accuracy:8});
   await page.locator("#searchInput").fill("bodensee");
   await page.keyboard.press("Tab");
   await page.keyboard.press("l");
   await page.locator(".p2m-temporary-pin").click();
   await page.locator("#plateAreaConfirm").getByRole("button",{name:"Sofortnavigation",exact:true}).click();
   const gpsRoute=page.getByRole("dialog",{name:"Sofortnavigation nach:"});
   await gpsRoute.waitFor();
   assert.equal(await gpsRoute.getByRole("button",{name:"Aktueller Standort",includeHidden:true}).isHidden(),true);
   await gpsRoute.getByRole("button",{name:"Sofortnavigation nach: schließen"}).click();
   await adoptTemporaryObject(".p2m-temporary-pin","pins","GPS - ");
   await page.waitForFunction(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).pins.length===1;}finally{db.close();}
   },null,{timeout:10000});
   assert.equal(await page.locator(".p2m-temporary-pin").count(),0);
   assert.equal(await page.locator("#gpsPinPrompt").isHidden(),true);
   assert.equal(await page.locator("#plateAreaConfirm").isHidden(),true);
   assert.equal(await page.locator("#temporaryLayerPicker").isHidden(),true);
   assert.equal(await page.locator("#pinPanel").isHidden(),true);
   await page.locator("#map .pin-icon").click();
   await page.locator("#pinPanel").waitFor({state:"visible"});
   assert.match(await page.locator("#pinName").inputValue(),/^GPS - \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
   // v306: copy WGS84 coordinates, show the success glyph for precisely one
   // second, and open Apple Maps from an anchored two-choice menu.
   await page.evaluate(()=>{
     window.__copiedPinCoords=null;
     Object.defineProperty(navigator,"clipboard",{configurable:true,value:{
       writeText:async text=>{window.__copiedPinCoords=text;}
     }});
   });
   await page.locator("#pinRoutingToolsButton").click();
   assert.equal(await page.locator("#pinNavCopy .pin-nav-icon").getAttribute("data-pin-icon"),"map-pin-check");
   const initialCopyStyle=await page.locator("#pinNavCopy").evaluate(el=>({
     background:getComputedStyle(el).backgroundColor,color:getComputedStyle(el).color
   }));
   assert.deepEqual(initialCopyStyle,{background:"rgb(237, 241, 245)",color:"rgb(38, 57, 76)"});
   await page.locator("#pinNavCopy").click();
   await page.waitForFunction(()=>window.__copiedPinCoords==="47.650100, 9.180200");
   await page.waitForFunction(()=>document.querySelector("#pinNavCopy")?.classList.contains("is-copied"));
   assert.equal(await page.locator("#pinNavCopy .pin-nav-icon").getAttribute("data-pin-icon"),"clipboard-check");
   // Desktop hover and iPhone touch were previously different even though
   // both were the SAME confirmed-copy state. Use real computed pixels.
   const confirmed=await page.locator("#pinNavCopy").evaluate(button=>({
     background:getComputedStyle(button).backgroundColor,
     foreground:getComputedStyle(button).color,
     label:button.getAttribute("aria-label"),
     confirmed:button.classList.contains("is-copied")
   }));
   assert.deepEqual(confirmed,{
     background:"rgb(82, 96, 109)",foreground:"rgb(255, 255, 255)",
     label:"Koordinaten kopiert",confirmed:true
   },"Desktop and touch must share the confirmed-copy appearance: "+view.name);
   await page.waitForTimeout(1150);
   assert.equal(await page.locator("#pinNavCopy .pin-nav-icon").getAttribute("data-pin-icon"),"map-pin-check");
   assert.equal(await page.locator("#pinNavCopy").evaluate(el=>el.classList.contains("is-copied")),false);
   // Regression: iPhone Safari kept the generic :hover tint after the timer,
   // even though the icon and is-copied class had reset correctly.
   // Move the mouse away only on desktop: touch must recover by itself.
   if(!view.mobile)await page.mouse.move(0,0);
   const resetCopyStyle=await page.locator("#pinNavCopy").evaluate(el=>({
     background:getComputedStyle(el).backgroundColor,
     color:getComputedStyle(el).color,
     label:el.getAttribute("aria-label")
   }));
   assert.deepEqual(resetCopyStyle,{...initialCopyStyle,label:"Pin-Koordinaten kopieren"},
     "After copy confirmation, touch and desktop MUST restore the standard button appearance: "+view.name);
   const routingTools=await page.locator("#pinRoutingTools").boundingBox();
   const notesRegion=await page.locator("#pinPanel .pin-editor-head").boundingBox();
   const pinDialog=await page.locator("#pinPanel").boundingBox();
   assert.ok(routingTools.y>=notesRegion.y+notesRegion.height&&
     routingTools.y+routingTools.height<=pinDialog.y+pinDialog.height-6,
     "Routing tools overlay the notes and end inside the Pin dialog");
   assert.equal(await page.locator("#pinRoutingTools").evaluate(menu=>
     [...menu.querySelectorAll(".pin-navigation-buttons button")].every(action=>
       action.getBoundingClientRect().bottom<=menu.getBoundingClientRect().bottom)),true,
     "Each routing action is fully visible");
   await context.route("https://maps.apple.com/**",route=>route.fulfill({status:204}));
   for(const [mode,mapType] of [["driving","m"],["satellite","k"]]){
    if(mode==="satellite")await page.locator("#pinRoutingToolsButton").click();
    const [request]=await Promise.all([
     page.waitForRequest(request=>request.isNavigationRequest()&&request.url().startsWith("https://maps.apple.com/")),
     page.locator(mode==="driving"?"#pinNavApple":"#pinNavSatellite").click()
    ]);
    const params=new URL(request.url()).searchParams;
    assert.equal(request.frame(),page.mainFrame());
    assert.equal(context.pages().length,1);
    assert.equal(params.get("ll"),"47.650100,9.180200");
    assert.equal(params.get("q"),"47.650100,9.180200");
    assert.equal(params.get("t"),mapType);
    assert.equal(params.get("z"),"21");
   }

   await page.locator("#closePin").click();
   await page.locator(".pin-icon").last().click();
   await page.locator("#pinPanel").waitFor({state:"visible"});
   const savedGpsPins=await page.evaluate(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).pins;}finally{db.close();}
   });
   assert.equal(savedGpsPins.length,1,"Valid GPS discovery saves exactly one Privat pin: "+JSON.stringify(savedGpsPins));
   assert.equal(savedGpsPins[0].layerId,"private");
   assert.ok(Math.abs(savedGpsPins[0].lat-47.6501)<0.001,
     "GPS position must match mocked coordinates: "+JSON.stringify(savedGpsPins[0]));
   await page.locator("#closePin").click();
   await page.evaluate(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{const project=await db.loadProject();project.pins=[];await db.saveProject(project);}
     finally{db.close();}
   });
   await page.reload({waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.querySelector("#searchInput")&&
     document.querySelector(".leaflet-container"),null,{timeout:15000});
   // Bodenseekreis case: two previously absent historical prefixes and
   // a shared 3-district prefix must stay geographically unambiguous.
   await page.route(/nominatim\.openstreetmap\.org\/search/,async route=>{
     const query=new URL(route.request().url()).searchParams.get("q");
     const districts=["Bodenseekreis","Landkreis Ravensburg","Landkreis Sigmaringen"];
     if(!districts.includes(query)){await route.fallback();return;}
     await route.fulfill({status:200,contentType:"application/json",
       body:JSON.stringify([{osm_type:"relation",osm_id:380+districts.indexOf(query),
         name:query,display_name:query+", Baden-Württemberg, Deutschland",
         addresstype:"county",type:"administrative",class:"boundary",
         address:{country_code:"de"},geojson:poly}])});
   });
   // Unlike waitForFunction with async DB predicates, explicitly await each
   // transaction read before accepting an individual saved-area result.
   async function adoptTemporaryObject(selector, collection, name){
     const preview=page.locator(selector);
     await preview.waitFor({state:"visible",timeout:12000});
     assert.equal(await page.evaluate(async({collection,name})=>{
       const db=await window.Pin2MapIndexedDBProjectStore.open();
       try{return (await db.loadProject())[collection].some(item=>item.name.includes(name));}
       finally{db.close();}
     },{collection,name}),false,"Kennzeichentreffer ist vor der Übernahme flüchtig");
     await preview.click();
     const prompt=page.locator("#plateAreaConfirm");
     await prompt.getByText("Übernehmen in Ebene:",{exact:true}).waitFor();
     await prompt.getByRole("button",{name:"Privat",exact:true}).click();
     await preview.waitFor({state:"detached"});
   }
   async function waitForSavedPlateArea(name){
     await adoptTemporaryObject(".p2m-plate-area-handle","areas",name);
     assert.equal(await page.locator("#geometryEditor").isHidden(),true);
     const deadline=Date.now()+12000;
     while(Date.now()<deadline){
       const present=await page.evaluate(async expected=>{
         const db=await window.Pin2MapIndexedDBProjectStore.open();
         try{return (await db.loadProject()).areas.some(a=>
           a.name===expected&&a.layerId==="private");}
         finally{db.close();}
       },name);
       if(present)return;
       await page.waitForTimeout(120);
     }
     throw Error("Missing persisted Privat area: "+name);
   }
   await page.locator("#searchInput").fill("TT");
   await page.locator('.search-type-choice[data-search-type="pin"]').click();
   await page.locator("#searchResults .result").filter({hasText:"Bodenseekreis"}).first().click();
   await waitForSavedPlateArea("🇩🇪 TT (Bodenseekreis)");
   await page.locator("#searchInput").fill("RV");
   await page.locator('.search-type-choice[data-search-type="pin"]').click();
   await page.locator("#searchResults .result").filter({hasText:"Landkreis Ravensburg"}).first().click();
   await waitForSavedPlateArea("🇩🇪 RV (Landkreis Ravensburg)");
   await page.locator("#searchInput").fill("ÜB");
   await page.locator('.search-type-choice[data-search-type="pin"]').click();
   await page.locator("#searchResults .result").filter({hasText:"ÜB"}).first().click();
   await page.locator("#searchResults .result")
     .filter({hasText:"Landkreis Sigmaringen"}).first().waitFor({state:"visible",timeout:12000});
   assert.equal(await page.locator("#searchResults .result").count(),3,
     "ÜB is shared by exactly three administrative districts");
   await page.locator("#searchResults .result")
     .filter({hasText:"Landkreis Sigmaringen"}).first().click();
   await waitForSavedPlateArea("🇩🇪 ÜB (Landkreis Sigmaringen)");
   const plateSnapshot=await page.evaluate(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).areas.map(a=>({name:a.name,id:a.id,layerId:a.layerId}));}
     finally{db.close();}
   });
   assert.deepEqual(["🇩🇪 TT (Bodenseekreis)","🇩🇪 RV (Landkreis Ravensburg)",
     "🇩🇪 ÜB (Landkreis Sigmaringen)"].filter(name=>
       !plateSnapshot.some(area=>area.name===name)),[],
     "Each individually selected and persisted jurisdiction must remain stored");
   await page.locator("#searchInput").fill("B");
   await page.locator('.search-type-choice[data-search-type="pin"]').click();
   assert.equal(await page.locator(".p2m-plate-label").count(),0);
   // Registration jurisdiction is not necessarily the namesake city.
   // KN = Landkreis Konstanz; an equally named city polygon must not win.
   await page.route(/nominatim\.openstreetmap\.org\/search/,async route=>{
     const q=new URL(route.request().url()).searchParams.get("q");
     if(q!=="Landkreis Konstanz"){await route.fallback();return;}
     const county={type:"Polygon",coordinates:[[[
       8.5,47.54],[9.5,47.54],[9.5,47.87],[8.5,47.87],[8.5,47.54]
     ]]};
     const city={type:"Polygon",coordinates:[[[
       9.10,47.65],[9.20,47.65],[9.20,47.71],[9.10,47.71],[9.10,47.65]
     ]]};
     await route.fulfill({status:200,contentType:"application/json",
       body:JSON.stringify([
         {osm_type:"relation",osm_id:111,name:"Konstanz",
           display_name:"Konstanz, Baden-Württemberg, Deutschland",
           addresstype:"city",type:"administrative",class:"boundary",
           address:{country_code:"de"},geojson:city},
         {osm_type:"relation",osm_id:222,name:"Landkreis Konstanz",
           display_name:"Landkreis Konstanz, Baden-Württemberg, Deutschland",
           addresstype:"county",type:"administrative",class:"boundary",
           address:{country_code:"de"},geojson:county}
       ])});
   });
   await page.locator("#searchInput").fill("KN");
   await page.locator('.search-type-choice[data-search-type="pin"]').click();
   const kn=page.locator("#searchResults .result")
     .filter({hasText:"Landkreis Konstanz"}).first();
   await kn.waitFor({state:"visible",timeout:12000});
   await kn.click();
   await waitForSavedPlateArea("🇩🇪 KN (Landkreis Konstanz)");
   assert.equal(await page.evaluate(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).areas.length;}
     finally{db.close();}
   }),4,"The verified KN Landkreis is stored directly in Privat");
   await page.locator("#searchInput").fill("B");
   await page.locator('.search-type-choice[data-search-type="pin"]').click();
   assert.equal(await page.locator(".p2m-plate-label").count(),0,
     "Next search removes temporary Landkreis KN polygon");
   // A single German prefix can belong to a city and a separate county.
   // Never collapse both jurisdictions into the first matching polygon.
   await page.route(/nominatim\.openstreetmap\.org\/search/,async route=>{
     const name=new URL(route.request().url()).searchParams.get("q");
     if(!["Karlsruhe","Landkreis Karlsruhe"].includes(name)){
       await route.fallback();return;
     }
     await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify([{
       osm_type:"relation",
       osm_id:name==="Karlsruhe"?421:422,name,
       display_name:name+", Baden-Württemberg, Deutschland",
       addresstype:name==="Karlsruhe"?"city":"county",
       type:"administrative",class:"boundary",address:{country_code:"de"},
       geojson:poly
     }])});
   });
   await page.locator("#searchInput").fill("KA");
   await page.locator('.search-type-choice[data-search-type="pin"]').click();
   await page.locator("#searchResults .result")
     .filter({hasText:"Stadt und Landkreis Karlsruhe"}).first().click();
   const kaChoices=page.locator("#searchResults .result");
   await kaChoices.filter({hasText:"Landkreis Karlsruhe"}).first()
     .waitFor({state:"visible",timeout:12000});
   assert.ok((await kaChoices.allInnerTexts()).some(t=>t.includes("Stadt Karlsruhe")));
   await kaChoices.filter({hasText:"Landkreis Karlsruhe"}).first().click();
   await waitForSavedPlateArea("🇩🇪 KA (Landkreis Karlsruhe)");
   await page.locator("#searchInput").fill("B");
   await page.locator('.search-type-choice[data-search-type="pin"]').click();
   assert.equal(await page.locator(".p2m-plate-label").count(),0,
     "New plate search removes selected temporary city/county preview");
   // The offline catalog yields multiple regions; a boundary must match
   // both the selected code and country.
   await page.route(/nominatim\.openstreetmap\.org\/search/,async route=>{
     const name=new URL(route.request().url()).searchParams.get("q");
     if(name!=="Berlin"){await route.fallback();return;}
     await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify([
       {osm_type:"relation",osm_id:62422,name:"Berlin",display_name:"Berlin, Deutschland",
         addresstype:"city",type:"administrative",class:"boundary",
         address:{country_code:"de"},geojson:poly}
     ])});
   });
   await page.locator("#searchInput").fill("B");
   await page.locator('.search-type-choice[data-search-type="pin"]').click();
   const candidates=page.locator("#searchResults .result");
   await candidates.first().waitFor({state:"visible"});
   assert.ok(await candidates.count()>=2);
   assert.ok((await candidates.allInnerTexts()).some(t=>t.includes("Bukarest")));
   await candidates.filter({hasText:"Berlin"}).first().click();
   await waitForSavedPlateArea("🇩🇪 B (Berlin)");
   assert.equal(await page.evaluate(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).areas.length;}finally{db.close();}
   }),6,"All six selected and verified jurisdiction areas are persisted");
   assert.equal(await page.locator("#plateAreaConfirm").isHidden(),true);
   assert.equal(await page.locator("#temporaryLayerPicker").isHidden(),true);
   assert.equal(await page.evaluate(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).areas.some(a=>
       a.layerId==="private"&&a.name==="🇩🇪 B (Berlin)"&&a.kind==="area");}
     finally{db.close();}
   }),true);
   await page.evaluate(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{const project=await db.loadProject();
       project.areas=[];await db.saveProject(project);}finally{db.close();}
   });
   await page.reload({waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.querySelector("#searchInput")&&
     document.querySelector(".leaflet-container"),null,{timeout:15000});
   await page.locator("#searchInput").fill("B");
   await page.locator('.search-type-choice[data-search-type="pin"]').click();
   await page.locator("#searchResults .result").filter({hasText:"Berlin"}).first().click();
   await waitForSavedPlateArea("🇩🇪 B (Berlin)");
   await page.locator("#searchInput").fill("Testfläche");
   await page.locator('.search-type-choice[data-search-type="pin"]').click();
   assert.equal(await page.evaluate(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).areas.some(a=>a.name==="🇩🇪 B (Berlin)");}
     finally{db.close();}
   }),true,"Starting a new search cannot delete a stored plate jurisdiction");
   // Restore an isolated empty test fixture after the plate scenario. Otherwise
   // delayed viewport writes from the previous test may restore the saved
   // confirmation area during the later two-area regression (especially iPhone).
   await page.reload({waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.querySelector(".leaflet-container"),
     null,{timeout:15000});
   await page.evaluate(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{
       const project=window.Pin2MapProjectModel.defaultProject();
       project.allowGeocode=true;
       await db.saveProject(project);
     }finally{db.close();}
   });
   await page.reload({waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.querySelector("#searchInput")&&
     document.querySelector(".leaflet-container"),null,{timeout:15000});
   await page.locator("#searchInput").fill("Testfläche");
   await page.locator('.search-type-choice[data-search-type="pin"]').click();
   await page.locator("#searchResults .result").first()
     .waitFor({state:"visible",timeout:12000});
   assert.equal(await page.locator('.result-area-symbol[src$="03-state.svg"]').count(),1);
   await page.locator("#searchResults .result").first().click();
   await adoptTemporaryObject(".p2m-plate-area-handle","areas","Testfläche");
   await page.waitForFunction(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).areas.some(a=>a.name==="Testfläche"&&a.layerId==="private");}
     finally{db.close();}
   },null,{timeout:10000});
   assert.equal(await page.locator("#geometryEditor").isHidden(),true);
   assert.equal(await page.locator("#plateAreaConfirm").isHidden(),true);
   assert.equal(await page.locator("#temporaryLayerPicker").isHidden(),true);
   const newArea=page.locator("#map .leaflet-overlay-pane path.p2m-new-object-blink-geometry");
   assert.ok(await newArea.count()>0,"Directly persisted area pulses as a map path");
   assert.equal(await newArea.first().evaluate(el=>getComputedStyle(el).animationName),
     "p2m-temporary-pin-blink");
   await page.emulateMedia({reducedMotion:"reduce"});
   assert.equal(await newArea.first().evaluate(el=>getComputedStyle(el).animationName),
     "none","Reduced motion disables the freshly saved area pulse");
   await page.emulateMedia({reducedMotion:"no-preference"});
   await page.locator('#map .p2m-area-name-wrap[aria-label="Testfläche"] .p2m-area-pin:visible').click();
   await page.locator("#geometryEditor").waitFor({state:"visible",timeout:10000});
   assert.equal(await page.locator("#geometryEditor .geometry-notes").isVisible(),true);
   assert.equal(await page.locator("#geometryEditor .geometry-actions button").count(),5);
   assert.equal(await page.locator("#geometryEditor .geometry-actions .geometry-color").count(),1);
   // Color and layer badges must have identical relative box geometry, as
   // required by the existing central UI control contract.
   const badges=await page.locator("#geometryEditor").evaluate(panel=>{
     const measure=selector=>{
       const button=panel.querySelector(selector),dot=button.querySelector("span.pin-layer-dot,span.geometry-color-dot");
       const b=button.getBoundingClientRect(),d=dot.getBoundingClientRect();
       return {right:b.right-d.right,bottom:b.bottom-d.bottom,width:d.width,height:d.height,
         visible:getComputedStyle(button).overflowX==="visible",
         color:getComputedStyle(dot).backgroundColor};
     };
     return {layer:measure(".geometry-layer"),color:measure(".geometry-color"),
       paletteDots:panel.querySelectorAll(".geometry-color svg circle").length};
   });
   assert.equal(badges.paletteDots,4,"Color button must use canonical Lucide palette");
   assert.equal(badges.color.visible,true,"Color swatch must remain unclipped");
   for(const coordinate of ["right","bottom","width","height"])
     assert.ok(Math.abs(badges.layer[coordinate]-badges.color[coordinate])<=0.5,
       "Both button indicators must share the exact same placement: "+JSON.stringify(badges));
   assert.equal(await page.locator("#geometryName").inputValue(),"Testfläche");
   await page.locator("#geometryEditor .geometry-color").click();
   await page.locator(".geometry-native-color").fill("#aabbcc");
   await page.waitForFunction(async()=>{
     const store=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await store.loadProject()).areas.some(a=>a.color==="#AABBCC");}
     finally{store.close();}
   });
   assert.equal(await page.locator("#map .leaflet-overlay-pane path.p2m-new-object-blink-geometry").first().getAttribute("stroke"),"#AABBCC");
   assert.equal(await page.locator(".geometry-color-dot").evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(170, 187, 204)");
   // Geometry paint override never changes the assigned layer color strip.
   const overrideLayerHex=(await readStoredProject()).layers.find(layer=>layer.id==="private").color;
   await assertLayerStrip(page.locator(".p2m-area-name-label").first(),overrideLayerHex);
   // v306: the color popup must offer a reset independent of the native OS
   // picker. Removing the override restores the layer color and persistence.
   await page.locator("#geometryEditor .geometry-color").click();
   await page.locator("#geometryColorMenu").waitFor({state:"visible"});
   assert.equal(await page.locator("#geometryColorMenu .geometry-no-color" ).innerText(),"Standard-Farbe");
   const originalLayerColor=await page.locator("#geometryEditor .geometry-layer>.pin-layer-dot")
     .evaluate(el=>getComputedStyle(el).backgroundColor);
   await page.locator("#geometryColorMenu .geometry-no-color").click();
   await page.waitForFunction(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).areas.some(a=>a.name==="Testfläche"&&!Object.hasOwn(a,"color"));}
     finally{db.close();}
   });
   assert.equal(await page.locator(".geometry-color-dot").evaluate(el=>getComputedStyle(el).backgroundColor),
     originalLayerColor,"Cleared color inherits the selected layer color");
   await page.locator("#geometryEditor .geometry-color").click();
   await page.locator(".geometry-native-color").fill("#aabbcc");
   await page.waitForFunction(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).areas.some(a=>a.name==="Testfläche"&&a.color==="#AABBCC");}
     finally{db.close();}
   });

   async function readStoredProject(){
     return page.evaluate(async()=>{
       const db=await window.Pin2MapIndexedDBProjectStore.open();
       try{return await db.loadProject();}finally{db.close();}
     });
   }
   async function waitForStored(predicate,label){
     const end=Date.now()+10000;
     while(Date.now()<end){
       const saved=await readStoredProject();
       if(predicate(saved))return saved;
       await page.waitForTimeout(120);
     }
     const latest=await readStoredProject();
     throw new Error("Timed out waiting for persisted "+label+": "+JSON.stringify({
       areas:latest?.areas?.length,rivers:latest?.rivers?.length
     }));
   }
   // Project writes are debounced; the open editor proves in-memory
   // creation, but persistent storage must be awaited independently.
   // Re-read the same named area and the explicitly selected color as one
   // persisted snapshot; array nonemptiness alone permits an older write.
   const savedArea=(await waitForStored(project=>
     project?.areas?.some(a=>a.name==="Testfläche"&&a.color==="#AABBCC"),
     "Testfläche with explicit color override")).areas.find(a=>a.name==="Testfläche");
   if(!savedArea){
     const diagnostic=await page.evaluate(async()=>{
       const db=await window.Pin2MapIndexedDBProjectStore.open();
       try{const project=await db.loadProject();return {
         keys:Object.keys(project||{}),areas:project?.areas,
         areaCount:project?.areas?.length,allowGeocode:project?.allowGeocode,
         projectVersion:project?.version,writes:window.__geometryWrites};}
       finally{db.close();}
     });
     throw new Error("Missing persisted area after wait: "+JSON.stringify(diagnostic));
   }
   assert.equal(savedArea.layerId,"private");
   assert.equal(savedArea.geometry.type,"Polygon");
   // At this point the native picker has explicitly re-applied #AABBCC.
   // The absence of an override was already verified above directly after
   // "Standard-Farbe"; assert both states rather than contradicting the flow.
   assert.equal(savedArea.color,"#AABBCC","Explicit area color override persists");
   // Negative/positive visual contract: check the strip's actual background
   // and its right boundary against the midpoint between icon and status.
   async function assertLayerStrip(locator,layerHex){
     const info=await locator.evaluate((label,hex)=>{
       const type=label.querySelector(".p2m-feature-label-type").getBoundingClientRect();
       const status=label.querySelector(".p2m-feature-label-name").getBoundingClientRect();
       const outer=label.getBoundingClientRect();
       const pseudo=getComputedStyle(label,"::before");
       const border=getComputedStyle(label);
       const borderY=parseFloat(border.borderTopWidth)+parseFloat(border.borderBottomWidth);
       const reference=document.createElement("span");
       reference.style.backgroundColor="color-mix(in srgb, "+hex+" 35%, white)";
       document.body.append(reference);
       const expected=getComputedStyle(reference).backgroundColor;reference.remove();
       // The rendered result must remain comfortably readable with the black
       // geometry icon, including saturated or very dark layer colors.
       const canvas=document.createElement("canvas");canvas.width=canvas.height=1;
       const context=canvas.getContext("2d");
       context.fillStyle=pseudo.backgroundColor;context.fillRect(0,0,1,1);
       const rgba=Array.from(context.getImageData(0,0,1,1).data);
       const linear=rgba.slice(0,3).map(v=>{
         const x=v/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
       });
       const luminance=linear[0]*.2126+linear[1]*.7152+linear[2]*.0722;
       const contrast=(luminance+.05)/.05;
       return {actual:pseudo.backgroundColor,expected,contrast,rgba,
         layerToken:label.style.getPropertyValue("--p2m-feature-layer-color").toUpperCase(),
         midpoint:(type.right+status.left)/2,
         stripRight:outer.left+parseFloat(pseudo.width),
         innerHeight:outer.height-borderY,stripHeight:parseFloat(pseudo.height),
         statusLeft:status.left};
     },layerHex);
     assert.equal(info.layerToken,layerHex.toUpperCase(),"Label must use layer color, not object override");
     assert.equal(info.actual,info.expected,"Label strip must centrally lighten the assigned layer color");
     assert.ok(info.contrast>=7,
       "Black type icon must remain clearly readable (>=7:1) on the tinted layer strip: "+JSON.stringify(info));
     assert.ok(Math.abs(info.midpoint-info.stripRight)<=1.1,
       "Colored area must end halfway between type icon and name: "+JSON.stringify(info));
     // CSS absolute positioning fills the padding box, not the 1px border.
     // The approved outer label border must remain visible on all sides.
     assert.ok(Math.abs(info.innerHeight-info.stripHeight)<=1.1,
       "Strip must cover the interior without painting over the label border: "+JSON.stringify(info));
     assert.ok(info.stripRight<info.statusLeft,"Status circle stays on original neutral background");
   }
   const areaLayerHex=(await readStoredProject()).layers.find(layer=>layer.id===savedArea.layerId).color;
   const areaLabel=page.locator(".p2m-area-name-label").first();
   await assertLayerStrip(areaLabel,areaLayerHex);
   assert.equal(await areaLabel.locator('img[src$="03-state.svg"]').count(),1);
   assert.equal(await areaLabel.locator("..").locator(".p2m-area-pin .p2m-object-status svg path").count(),2);
   const inlineNotes=page.locator("#geometryNotes");
   if(await inlineNotes.getAttribute("contenteditable")==="false"){
     await inlineNotes.click();
     const expanded=page.locator("#geometryMobileNoteEditor");
     await expanded.waitFor();
     const mode=expanded.locator(".pin-note-mode");
     if(await mode.textContent()==="Ändern")await mode.click();
     await expanded.locator("#geometryNoteEditorText").fill("Testkommentar");
     await expanded.locator("#geometryNoteEditorDone").click();
     assert.equal(await expanded.isHidden(),true);
   }else{
     await inlineNotes.fill("Testkommentar");
     await inlineNotes.blur();
   }
   const noteStatus=await page.locator(".p2m-area-name-wrap .p2m-area-pin .p2m-object-status path").first().getAttribute("fill");
   assert.equal(noteStatus,"#d94f55","A note colors only the left half red");
   await page.locator('.geometry-actions .geometry-ok').click();
   assert.equal(await page.locator("#geometryEditor").isHidden(),true);
   // Polygons must be completely noninteractive; ONLY the area name marker
   // opens the area dialog. Canvas/SVG path pointer-events are disabled.
   assert.equal(await page.locator("#map .leaflet-overlay-pane path").evaluateAll(nodes=>
     nodes.some(n=>!n.classList.contains("leaflet-interactive"))),true,
     "Area polygon must not have the Leaflet interactive hit-target class");
   await page.locator(".p2m-area-name-label").first().click({force:true});
   await page.locator("#geometryEditor").waitFor({state:"visible",timeout:5000});
   assert.equal(await page.locator("#geometryNotes").textContent(),"Testkommentar");
   await fitSelectedArea(page,savedArea.geometry);

   // The shared geocoder spaces successive text searches.
   await page.waitForTimeout(1100);
   await page.locator("#searchInput").fill("Testsee");
   await page.keyboard.press("Tab");
   assert.equal(await page.evaluate(()=>document.activeElement?.dataset?.searchType),"pin");
   await page.keyboard.press("p");
   await page.locator("#searchResults .result").first().waitFor({state:"visible",timeout:12000});
   assert.equal(await page.locator('.result-area-symbol[src$="38-lake.svg"]').count(),1);
   assert.deepEqual(await page.locator('.result-area-symbol').first().evaluate(el=>{
     const s=getComputedStyle(el);return [Math.round(parseFloat(s.width)),Math.round(parseFloat(s.height))];
   }),[16,16],"Canonical area asset retains the normal result-icon geometry");
   await page.locator("#searchResults .result").first().click();
   await adoptTemporaryObject(".p2m-plate-area-handle","areas","Testsee");
   await page.waitForFunction(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).areas.some(a=>a.kind==="lake"&&a.layerId==="private");}
     finally{db.close();}
   },null,{timeout:10000});
   assert.equal(await page.locator("#plateAreaConfirm").isHidden(),true);
   assert.equal(await page.locator("#temporaryLayerPicker").isHidden(),true);
   const lakePulse=page.locator("#map .leaflet-overlay-pane path.p2m-new-object-blink-geometry");
   assert.ok(await lakePulse.count()>0,"A saved lake polygon blinks immediately");
   // Overlapping area labels intentionally zoom first, then show an object
   // chooser at maximum zoom. Follow that real interaction instead of
   // assuming the first label tap must always open an editor.
   for(let attempt=0;attempt<8;attempt++){
     if(await page.locator("#geometryEditor").isVisible())break;
     const chooser=page.locator(".feature-overlap-chooser");
     if(await chooser.isVisible()){
       await chooser.getByRole("button",{name:/^See:/}).click();
       break;
     }
     await page.locator(".p2m-area-name-label").last().click();
   }
   await page.locator("#geometryEditor").waitFor({state:"visible",timeout:8000});
   const lake=(await waitForStored(project=>project?.areas?.some(a=>a.kind==="lake"),
     "lake")).areas.find(a=>a.kind==="lake");
   assert.equal(lake.layerId,"private");
   assert.equal(await page.locator('.p2m-area-name-label img[src$="38-lake.svg"]').count(),1,
     "Lake map label uses the canonical See symbol");
   const lakeLayerHex=(await readStoredProject()).layers.find(layer=>layer.id===lake.layerId).color;
   await assertLayerStrip(page.locator('.p2m-area-name-label:has(img[src$="38-lake.svg"])'),lakeLayerHex);
   await fitSelectedArea(page,lake.geometry);
   // The area/see name markers must remain legible inside a partially shown
   // polygon at different zoom levels, not fixed at the complete bounds center.
   const panelBounds=await page.locator("#map").boundingBox();
   const areaLabels=page.locator(".p2m-area-name-label");
   assert.equal(await areaLabels.count(),2);
   const inViewport=async locator=>{
     const b=await locator.boundingBox();
     return !!b&&b.x>=panelBounds.x-2&&b.y>=panelBounds.y-2&&
       b.x+b.width<=panelBounds.x+panelBounds.width+2&&
       b.y+b.height<=panelBounds.y+panelBounds.height+2;
   };
   assert.ok(await inViewport(areaLabels.nth(0)), "Area label inside current viewport");
   assert.ok(await inViewport(areaLabels.nth(1)), "Lake label inside current viewport");

   // The free map surface uses one click/tap to open the four-icon chooser.
   // If any menu is open, the FIRST map tap closes it and MUST NOT reopen.
   const contextMenu=page.locator("#mapActionChooser");
   const mapBox=await page.locator("#map").boundingBox();
   const point={x:mapBox.x+90,y:mapBox.y+160};
   const clickMap=async(at=point)=>{
     if(view.mobile)await page.touchscreen.tap(at.x,at.y);
     else await page.mouse.click(at.x,at.y);
   };
   await clickMap();
   await contextMenu.waitFor({state:"visible",timeout:5000});
   const labels=await contextMenu.locator("button").evaluateAll(buttons=>
     buttons.map(button=>button.getAttribute("aria-label")));
   assert.deepEqual(labels,["Gebiet suchen","Pin setzen","Sofortrouting","Richtungsflagge setzen"]);
   const privateColor=(await readStoredProject()).layers.find(layer=>layer.id==="private").color;
   const actionColors=await contextMenu.locator("button").evaluateAll((buttons,color)=>{
     const probe=document.createElement("span");
     const canvas=document.createElement("canvas").getContext("2d");
     document.body.append(probe);
     const normalized=css=>{
       probe.style.color=css;
       canvas.fillStyle=getComputedStyle(probe).color;
       return canvas.fillStyle;
     };
     const actual=buttons.filter(button=>button.matches(".private-area-option,.private-pin-option"))
       .map(button=>normalized(getComputedStyle(button).backgroundColor));
     const expected=[normalized("color-mix(in srgb,"+color+" 24%,white)"),normalized(color)];
     probe.remove();
     return {actual,expected};
   },privateColor);
   assert.deepEqual(actionColors.actual,actionColors.expected,"Map actions use current private layer color and area fill");
   assert.equal(await contextMenu.locator('button[aria-label="Gebiet suchen"] img[src$="region.svg"]').count(),1,
     "Map area action must reuse the central Gebiet icon");
   assert.equal(await contextMenu.locator("button span").count(),0);
   const chooserRect=await contextMenu.boundingBox();
   assert.ok(chooserRect&&chooserRect.width<=110&&chooserRect.height<=110,
     "Four touch actions must remain compact");
   await clickMap();
   assert.equal(await contextMenu.isHidden(),true,
     "First outside click closes chooser without reopening it");
   await clickMap();
   await contextMenu.waitFor({state:"visible",timeout:5000});
   await page.keyboard.press("Escape");
   assert.equal(await contextMenu.isHidden(),true);
   // Search and settings menus must obey the very same two-step rule.
   await page.locator("#settingsButton").click();
   await page.locator("#settingsPanel").waitFor({state:"visible",timeout:5000});
   // The settings panel occupies the upper-left part of the map. Pick a
   // genuinely exposed map point, rather than clicking INSIDE that panel.
   const outsideSettings=await page.evaluate(()=>{
     const map=document.getElementById("map").getBoundingClientRect();
     const panel=document.getElementById("settingsPanel").getBoundingClientRect();
     for(const [fx,fy] of [[.86,.62],[.88,.42],[.55,.88],[.40,.75],[.90,.78],[.15,.88]]){
       const x=map.left+map.width*fx,y=map.top+map.height*fy;
       if(x>=panel.left&&x<=panel.right&&y>=panel.top&&y<=panel.bottom)continue;
       const target=document.elementFromPoint(x,y);
       if(target?.closest?.("#map")&&
         !target.closest(".leaflet-control,.leaflet-marker-icon,.leaflet-interactive"))
         return {x,y};
     }
     return null;
   });
   if(!outsideSettings){
     // On narrow phones settings can fill the entire visible map. No
     // physical map surface remains tappable; close using its own button,
     // then verify the two-step behavior through a smaller search menu.
     await page.locator("#settingsButton").click();
     await page.locator("#searchInput").click();
     await page.locator("#searchTypeMenu").waitFor({state:"visible"});
     await clickMap();
     assert.equal(await page.locator("#searchTypeMenu").isHidden(),true);
     assert.equal(await contextMenu.isHidden(),true);
     await clickMap();
     await contextMenu.waitFor({state:"visible"});
     await page.keyboard.press("Escape");
   }else{
   await page.evaluate(()=>{
     window.__mapTapTrace=[];
     const snap=(event,phase)=>{
       const e=document.getElementById("settingsPanel");
       const menu=document.getElementById("mapActionChooser");
       window.__mapTapTrace.push({phase,type:event.type,
         target:String(event.target?.className?.baseVal||event.target?.className||event.target?.tagName),
         settings:e.classList.contains("hidden"),chooser:menu.classList.contains("hidden")});
     };
     window.addEventListener("pointerdown",e=>snap(e,"window-capture"),true);
     document.addEventListener("pointerdown",e=>snap(e,"document-capture"),true);
     document.getElementById("map").addEventListener("pointerdown",e=>snap(e,"map-capture"),true);
     document.addEventListener("click",e=>snap(e,"click-document-capture"),true);
   });
   await clickMap(outsideSettings);
   assert.equal(await page.locator("#settingsPanel").isHidden(),true);
   assert.equal(await contextMenu.isHidden(),true,
     "First map tap must not open chooser: "+
     JSON.stringify(await page.evaluate(()=>window.__mapTapTrace)));
   await clickMap(outsideSettings);
   await contextMenu.waitFor({state:"visible",timeout:5000});
   await page.keyboard.press("Escape");
   }
   if(!view.mobile){
     // Legacy gestures no longer open the chooser.
     await page.locator("#map").click({button:"right",
       position:{x:90,y:160},force:true});
     assert.equal(await contextMenu.isHidden(),true);
     await page.mouse.move(point.x,point.y);
     await page.mouse.down();await page.waitForTimeout(750);await page.mouse.up();
     assert.equal(await contextMenu.isHidden(),true);
     await page.locator("#map").dblclick({position:{x:90,y:160},force:true});
     assert.equal(await contextMenu.isHidden(),true,
       "Double-click must not leave the chooser open");
   }else{
     // Two sequential taps now open then CLOSE instead of being required
     // to trigger the initial context menu.
     await clickMap();await contextMenu.waitFor({state:"visible",timeout:5000});
     await clickMap();assert.equal(await contextMenu.isHidden(),true);
   }
   await page.locator("#searchInput").click();
   assert.equal(await contextMenu.isHidden(),true);
   // Clicking the search field opens creation choices. Saved marker search is the final option.
   assert.equal(await page.locator('.search-type-choice[data-search-type="objects"]').isVisible(),true);
   await page.keyboard.press("Escape");
   assert.equal(await page.locator("#searchTypeMenu").isHidden(),true);

   // Fast mock for the otherwise deliberately slow multi-stage river search.
   await page.route(/nominatim\.openstreetmap\.org\/search/,async route=>{
     const url=new URL(route.request().url());
     const name=url.searchParams.get("q")||"";
     await route.fulfill({status:200,contentType:"application/json",
       body:JSON.stringify(name.toLowerCase().includes("testfluss")?
         [{osm_type:"relation",osm_id:12,name:"Testfluss",category:"waterway",type:"river",
           display_name:"Testfluss",lat:"48.77",lon:"9.17"}]:[])});
   });
   await page.locator("#searchInput").fill("Testfluss");
   await page.keyboard.press("Tab");
   await page.keyboard.press("f");
   assert.equal(await page.locator("#searchTypeMenu").isHidden(),true,
     "F activates Fluss search only after keyboard focus enters chooser");
   await page.waitForFunction(()=>document.querySelector("#riverSearchBusy")&&
     !document.querySelector("#riverSearchBusy").classList.contains("hidden"),
     null,{timeout:5000});
   await page.evaluate(()=>{
     const fit=L.Map.prototype.fitBounds;
     window.testRiverFitCount=0;
     let riverBounds;
     L.Map.prototype.fitBounds=function(bounds,options){
       riverBounds??=bounds;
       const result=fit.call(this,bounds,options);
       if(riverBounds.equals(bounds)&&this.getBounds().contains(bounds))window.testRiverFitCount++;
       if(window.testRiverFitCount===2)L.Map.prototype.fitBounds=fit;
       return result;
     };
   });
   await page.locator("#searchResults .result-river-search button").click();
   await page.waitForFunction(()=>window.testRiverFitCount===1);
   await page.getByRole("button",{name:"Alle sichtbaren Pins anzeigen"}).click();
   await page.waitForFunction(()=>window.testRiverFitCount===2);
   await adoptTemporaryObject(".p2m-plate-area-handle","rivers","Testfluss");
   await page.waitForFunction(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).rivers.some(r=>r.name==="Testfluss"&&r.layerId==="private");}
     finally{db.close();}
   },null,{timeout:30000});
   assert.equal(await page.locator("#geometryEditor").isHidden(),true);
   assert.equal(await page.locator("#plateAreaConfirm").isHidden(),true);
   assert.equal(await page.locator("#temporaryLayerPicker").isHidden(),true);
   const savedRiverStroke=page.locator("#map .leaflet-overlay-pane path.p2m-new-object-blink-geometry");
   assert.ok(await savedRiverStroke.count()>0,"Saved river centerline must pulse");
   assert.equal(await savedRiverStroke.first().evaluate(el=>getComputedStyle(el).animationName),
     "p2m-temporary-pin-blink");
   assert.equal(await page.locator("#map .leaflet-overlay-pane path.leaflet-interactive").evaluateAll(
     els=>els.filter(el=>getComputedStyle(el).animationName!=="none").length),0,
     "Interactive river touch corridors must not pulse");
   await page.locator("#map .p2m-river-name-label:visible").filter({hasText:"Testfluss"}).click();
   await page.locator("#geometryEditor").waitFor({state:"visible",timeout:10000});
   assert.equal(await page.locator("#geometrySearchBusy").isHidden(),true);
   assert.equal(await page.locator("#geometryEditor .geometry-notes").isVisible(),true);
   assert.equal(await page.locator("#geometryEditor .geometry-link").count(),0);
   assert.equal(await page.locator("#geometryEditor .geometry-actions button:not(.hidden)").count(),5);
   const riverActionOrder=await page.locator("#geometryEditor .geometry-actions button:not(.hidden)")
     .evaluateAll(buttons=>buttons.map(b=>b.getAttribute("aria-label")));
   assert.deepEqual(riverActionOrder,["Fluss löschen","Ebene: Privat","Objektfarbe auswählen","Wikipedia","Dialog schließen"],
     "River footer contains delete, layer, individual color, Wikipedia and OK in order");
   // Geometry-specific layer popup must work even after search flows.
   await page.locator("#geometryEditor .geometry-layer").click();
   await page.locator("#geometryLayerMenu").waitFor({state:"visible"});
   const geometryLayerRows=page.locator("#geometryLayerMenu .pin-layer-option");
   assert.ok(await geometryLayerRows.count()>=2,"Geometry layer picker includes all layers");
   const geometryLayerBounds=await page.locator("#geometryLayerMenu").boundingBox();
   assert.ok(geometryLayerBounds&&geometryLayerBounds.width>=120&&geometryLayerBounds.height>=40,
     "Geometry layer menu remains usable");
   await geometryLayerRows.filter({hasText:"Privat"}).click();
   assert.equal(await page.locator("#geometryUrlBlock").count(),0);
   const river=(await waitForStored(project=>project?.rivers?.length>=1,"river")).rivers[0];
   assert.equal(river.layerId,"private");
   assert.equal(river.color,undefined);
   await page.locator("#geometryEditor .geometry-color").click();
   await page.locator(".geometry-native-color").fill("#102938");
   await page.waitForFunction(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).rivers.some(r=>r.color==="#102938");}
     finally{db.close();}
   });
   assert.equal(river.chains[0].length,3);
   await page.locator("#geometryEditor .geometry-ok").click();
   // A river label must follow the visible course when only part of the
   // river is in view; the entire river's fixed midpoint is not sufficient.
   const riverLabel=page.locator(".p2m-river-name-label").first();
   await riverLabel.waitFor({state:"visible",timeout:5000});
   const riverLayerHex=(await readStoredProject()).layers.find(layer=>layer.id===river.layerId).color;
   await assertLayerStrip(riverLabel,riverLayerHex);
   const nameBefore=await riverLabel.boundingBox();
   const mapBounds=await page.locator("#map").boundingBox();
   assert.ok(nameBefore&&mapBounds&&nameBefore.x>=mapBounds.x-2&&
     nameBefore.x+nameBefore.width<=mapBounds.x+mapBounds.width+2&&
     nameBefore.y>=mapBounds.y-2&&
     nameBefore.y+nameBefore.height<=mapBounds.y+mapBounds.height+2,
     "River name must be visible within the current map viewport");
   if(!view.mobile){
     const mapCenter={x:mapBounds.x+mapBounds.width*.7,
       y:mapBounds.y+mapBounds.height*.65};
     await page.mouse.move(mapCenter.x,mapCenter.y);
     await page.mouse.down();
     await page.mouse.move(mapCenter.x+170,mapCenter.y+75,{steps:8});
     await page.mouse.up();
     await page.waitForTimeout(350);
     const nameAfter=await riverLabel.boundingBox();
     assert.ok(nameAfter&&nameAfter.x>=mapBounds.x-2&&
       nameAfter.x+nameAfter.width<=mapBounds.x+mapBounds.width+2&&
       nameAfter.y>=mapBounds.y-2&&
       nameAfter.y+nameAfter.height<=mapBounds.y+mapBounds.height+2,
       "River label must remain visible after map panning");
     assert.ok(Math.abs(nameAfter.x-nameBefore.x)>20,
       "River name should re-anchor when the visible river moves");
   }
   await page.reload({waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.querySelectorAll(".p2m-area-name-wrap").length===2,
     null,{timeout:10000});
   assert.equal(await page.locator(".p2m-river-name-label").count(),1);
   assert.equal(await page.locator(".p2m-river-name-label img[src$='river.svg']").count(),1);
   await page.screenshot({path:"geometry-browser-artifacts/"+view.name+"-areas-river.png"});
   // New South Wales regression: clicking near the shore may have the
   // correct state in reverse hierarchy even when the searched polygon
   // is outside a legacy 6-degree box or misses that point after provider
   // simplification. A unique selected state must still resolve.
   await page.route(/nominatim\.openstreetmap\.org\/reverse/,async route=>
     route.fulfill({status:200,contentType:"application/json",
       body:JSON.stringify({address:{state:"Neusüdwales",country_code:"au"}})}));
   await page.route(/nominatim\.openstreetmap\.org\/search/,async route=>{
     const url=new URL(route.request().url());
     assert.equal(url.searchParams.has("bounded"),false);
     if(!/Neusüdwales|New South Wales/i.test(url.searchParams.get("q")||"")){await route.fallback();return;}
     assert.equal(url.searchParams.get("countrycodes"),"au");
     await route.fulfill({status:200,contentType:"application/json",
       body:JSON.stringify([{osm_type:"relation",osm_id:2316596,
         name:"New South Wales",namedetails:{"name:de":"Neusüdwales"},
         addresstype:"state",type:"administrative",
         geojson:{type:"Polygon",coordinates:[[[
           141,-37.5],[154,-37.5],[154,-28],[141,-28],[141,-37.5]
         ]]}}])});
   });
   const free=await page.locator("#map").boundingBox();
   const px=free.x+85,py=free.y+150;
   if(view.mobile)await page.touchscreen.tap(px,py);
   else await page.mouse.click(px,py);
   await page.locator("#mapActionChooser").waitFor({state:"visible",timeout:5000});
   await page.locator('#mapActionChooser button[aria-label="Gebiet suchen"]').click();
   await page.locator("#searchResults .result").first().waitFor({
     state:"visible",timeout:12000
   });
   assert.match(await page.locator("#searchResults .result").first().textContent(),
     /Neusüdwales/);
   await page.evaluate(()=>{
     window.__mapTapCameraTrace=[];
     for(const method of ["setView","fitBounds"]){
       const original=window.L.Map.prototype[method];
       window.L.Map.prototype[method]=function(...args){
         window.__mapTapCameraTrace.push(method);
         return original.apply(this,args);
       };
     }
   });
   await page.locator("#searchResults .result").first().click();
   // The map stays in place both during preview and during adoption.
   await adoptTemporaryObject(".p2m-plate-area-handle","areas","Neusüdwales");
   await page.waitForFunction(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).areas.some(x=>x.name==="Neusüdwales"&&x.layerId==="private");}
     finally{db.close();}
   },null,{timeout:10000});
   assert.deepEqual(await page.evaluate(()=>window.__mapTapCameraTrace),[],
     "A state picked from Kartentip must not recenter or zoom");
   assert.equal(await page.locator("#plateAreaConfirm").isHidden(),true);
   assert.equal(await page.locator("#temporaryLayerPicker").isHidden(),true);
   const nsw=(await waitForStored(project=>project?.areas?.some(
     area=>area.name==="Neusüdwales"),"New South Wales via hierarchy")).areas
     .find(area=>area.name==="Neusüdwales");
   assert.equal(nsw.layerId,"private");
   assert.equal(nsw.geometry.type,"Polygon");
   assert.equal(await page.locator("#searchResults .message").count(),0);
   // Rügen regression: a map click must list polygons that are NOT
   // administrative address components; selecting the exact OSM object must
   // show a temporary polygon without any fitBounds/setView call.
   await page.route(/nominatim\.openstreetmap\.org\/reverse/,async route=>
     route.fulfill({status:200,contentType:"application/json",
       body:JSON.stringify({class:"highway",type:"residential",name:"Dorfstraße",
         address:{country:"Deutschland",state:"Mecklenburg-Vorpommern",
           island:"Rügen",country_code:"de"}})}));
   await page.route(/ovp\.dresel\.systems\/api\/interpreter/,async route=>
     route.fulfill({status:200,contentType:"application/json",
       body:JSON.stringify({elements:[
         {type:"relation",id:80401,tags:{name:"Rügen",place:"island"}},
         {type:"relation",id:80402,tags:{name:"Nationalpark Jasmund",
           boundary:"national_park"}},
         {type:"relation",id:80403,tags:{name:"Schießgebiet Arkona",
           military:"danger_area"}}
       ]})}));
   await page.route(/nominatim\.openstreetmap\.org\/lookup/,async route=>{
     assert.equal(new URL(route.request().url()).searchParams.get("osm_ids"),"R80402");
     await route.fulfill({status:200,contentType:"application/json",
       body:JSON.stringify([{osm_type:"relation",osm_id:80402,
         name:"Nationalpark Jasmund",type:"national_park",
         geojson:{type:"Polygon",coordinates:[[
           [13.3,54.2],[13.8,54.2],[13.8,54.9],[13.3,54.9],[13.3,54.2]
         ]]}}])});
   });
   assert.equal(await page.locator("#geometryEditor").isHidden(),true);
   // The preceding saved-area notice may still cover the intended tap.
   await page.waitForFunction(([x,y])=>!document.elementFromPoint(x,y)?.closest("#notice"),
     [px,py],{timeout:10000});
   if(view.mobile)await page.touchscreen.tap(px,py);
   else await page.mouse.click(px,py);
   await page.locator("#mapActionChooser").waitFor({state:"visible",timeout:5000});
   await page.locator('#mapActionChooser button[aria-label="Gebiet suchen"]').click();
   await page.locator("#searchResults .result").filter({hasText:"Nationalpark Jasmund"})
     .waitFor({state:"visible",timeout:15000});
   assert.equal(await page.locator("#searchResults .result")
     .filter({hasText:"Rügen"}).count(),1,"Island must not be listed twice");
   assert.equal(await page.locator("#searchResults .result")
     .filter({hasText:"Schießgebiet Arkona"}).count(),1,
     "Military restriction must be offered at the map tap");
   await page.evaluate(()=>{window.__mapTapCameraTrace=[];});
   await page.locator("#searchResults .result").filter({hasText:"Nationalpark Jasmund"}).click();
   await adoptTemporaryObject(".p2m-plate-area-handle","areas","Nationalpark Jasmund");
   await page.waitForFunction(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).areas.some(a=>a.name==="Nationalpark Jasmund"&&a.layerId==="private");}
     finally{db.close();}
   },null,{timeout:10000});
   assert.deepEqual(await page.evaluate(()=>window.__mapTapCameraTrace),[],
     "National park selected from Kartentip must not move the map");
   assert.equal(await page.locator("#plateAreaConfirm").isHidden(),true);
   await page.unroute(/ovp\.dresel\.systems\/api\/interpreter/);
   await page.unroute(/nominatim\.openstreetmap\.org\/lookup/);
   // True browser regression for a mixed pin + area LABEL at the same map
   // position. The first click must zoom the group, NOT open either editor.
   await page.evaluate(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{
       const project=await db.loadProject();
       project.viewport={lat:48.75,lng:9.2,zoom:9};
       project.pins=[{id:"mixed-pin",name:"Misch-Pin",
         lat:48.75,lng:9.2,layerId:"private",note:"",url:""}];
       project.areas=[{id:"mixed-area",name:"Mischfläche",kind:"area",
         layerId:"private",note:"",url:"",
         geometry:{type:"Polygon",coordinates:[[
           [9,48.6],[9.4,48.6],[9.4,48.9],[9,48.9],[9,48.6]
         ]]}}];
       project.rivers=[];
       await db.saveProject(project);
       await db.saveViewHistory({entries:[
         {center:{lat:48.75,lng:9.2},zoom:9}
       ],index:0});
     }finally{db.close();}
   });
   await page.reload({waitUntil:"domcontentloaded"});
   await page.locator(".p2m-area-name-label").waitFor({state:"visible",timeout:15000});
   await page.locator(".pin-icon").waitFor({state:"visible",timeout:15000});
   const overlap=await page.evaluate(()=>{
     const a=document.querySelector(".p2m-area-name-label").getBoundingClientRect();
     const b=document.querySelector(".pin-icon").getBoundingClientRect();
     return a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom;
   });
   assert.equal(overlap,true,"Fixture must genuinely overlap pin hitbox and area label");
   await page.locator(".p2m-area-name-label").first().click({force:true});
   await waitForStored(project=>project?.viewport?.zoom>9,
     "mixed pin/area label zoom");
   assert.equal(await page.locator("#geometryEditor").isHidden(),true);
   assert.equal(await page.locator("#pinPanel").isHidden(),true);
   // Country-neutral fallback: no valid administrative polygon but a
   // geocoder-validated reference city. Only a subsequent tap and Yes creates the real Pin.
   await page.route(/nominatim\.openstreetmap\.org\/search/,async route=>{
     const query=new URL(route.request().url()).searchParams.get("q");
     if(query==="Landkreis Havelland"||query==="Bezirk Graz-Umgebung"){
       await route.fulfill({status:200,contentType:"application/json",body:"[]"});
       return;
     }
     if(query==="Rathenow"||query==="Gratkorn"){
       await route.fulfill({status:200,contentType:"application/json",
         body:JSON.stringify([{name:query,display_name:query+", Testland",
           lat:query==="Rathenow"?"52.605":"47.134",
           lon:query==="Rathenow"?"12.333":"15.337",
           addresstype:"town",type:"town",
           address:{country_code:query==="Rathenow"?"de":"at"}}])});
       return;
     }
     await route.fallback();
   });
   await page.locator("#searchInput").fill("HVL");
   await page.locator('.search-type-choice[data-search-type="pin"]').click();
   await page.locator('#searchResults .result').filter({hasText:"HVL"}).first().click();
   try{
   await adoptTemporaryObject(".p2m-temporary-pin","pins","HVL");
   await waitForStored(project=>project?.pins?.some(pin=>
     pin.layerId==="private"&&pin.name.includes("HVL")&&pin.name.includes("Rathenow")&&
     pin.name.includes("Ersatzort")),"HVL geographic fallback");
   }catch(error){
     const diagnostic=await page.evaluate(()=>({
       results:document.querySelector("#searchResults")?.textContent?.slice(0,700),
       busy:document.querySelector("#geometrySearchBusy")?.textContent,
       notice:document.querySelector("#notice")?.textContent,
       pins:[...document.querySelectorAll(".pin-icon")].map(el=>el.outerHTML.slice(0,160)),
       mode:document.body.className
     }));
     console.log("[geometry] HVL diagnosis",JSON.stringify({diagnostic,errors}));
     throw error;
   }
   assert.equal(await page.locator(".p2m-temporary-pin").count(),0);
   assert.equal(await page.locator("#plateAreaConfirm").isHidden(),true);
   assert.equal(await page.locator("#temporaryLayerPicker").isHidden(),true);
   // Older mixed pin/area fixtures overlap and are not the chosen reference place.
   // Select the freshly created, visibly pulsing marker rather than a DOM-last pin.
   assert.equal(await page.locator("#pinPanel").isHidden(),true);
   await page.locator("#map .pin-icon.p2m-new-object-blink").last().click();
   await page.locator("#pinPanel").waitFor({state:"visible"});
   assert.match(await page.locator("#pinName").inputValue(),/HVL.*Rathenow.*Ersatzort/);
   // A plate-search pin is NOT a newly created GPS pin: opening it may
   // not automatically focus or select its entire name.
   assert.equal(await page.locator("#pinName").evaluate(el=>
     document.activeElement===el&&el.selectionStart===0&&
     el.selectionEnd===el.value.length),false);
   await page.waitForFunction(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).pins.some(pin=>
       pin.layerId==="private"&&pin.name.includes("HVL")&&
       Math.abs(pin.lat-52.605)<0.001);}
     finally{db.close();}
   },null,{timeout:12000});
   await page.locator("#closePin").click();
   await page.locator("#searchInput").fill("GU");
   await page.locator('.search-type-choice[data-search-type="pin"]').click();
   await page.locator("#searchResults .result").filter({hasText:"Graz"}).first().click();
   await adoptTemporaryObject(".p2m-temporary-pin","pins","GU");
   assert.equal(await page.locator("#pinPanel").isHidden(),true);
   await waitForStored(project=>project?.pins?.some(pin=>
     pin.layerId==="private"&&pin.name.includes("GU")&&pin.name.includes("Gratkorn")),
     "GU geographic fallback");
   await page.locator("#searchInput").fill("B");
   await page.locator('.search-type-choice[data-search-type="pin"]').click();
   assert.equal(await page.evaluate(async()=>{
     const db=await window.Pin2MapIndexedDBProjectStore.open();
     try{return (await db.loadProject()).pins.some(pin=>pin.name.includes("Gratkorn"));}
     finally{db.close();}
   }),true,"A new search must preserve the previously stored Austrian fallback pin");
   await page.locator("#searchResults .result").first().waitFor({state:"visible"});
   assert.deepEqual(errors,[],view.name+" page errors");
   console.log("[geometry] PASS",view.name,"search modes, private saved polygons, lake, river and UI");
   await context.close();
  }
 }finally{await browser.close();}
})().catch(err=>{console.error("[geometry] FAIL",err.stack||err);process.exitCode=1;});
