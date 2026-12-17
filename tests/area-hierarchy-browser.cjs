"use strict";
const assert=require("node:assert/strict");
const {chromium,webkit,devices}=require("playwright");

const base=process.env.PIN2MAP_TEST_URL;
const start=["Deutschland","Baden-Württemberg","Stuttgart"];
const park={type:"relation",id:112,tags:{name:"Nationalpark",boundary:"national_park"}};
const county={type:"relation",id:113,tags:{name:"Landkreis",boundary:"administrative",admin_level:"6"}};
const district={type:"relation",id:114,tags:{name:"Regierungsbezirk",boundary:"administrative",admin_level:"5"}};
const duplicate={type:"relation",id:115,tags:{name:"Deutschland",boundary:"administrative",admin_level:"2"}};
const final=["Deutschland","Baden-Württemberg","Regierungsbezirk","Landkreis","Stuttgart","Nationalpark"];

function deferred(){
 let resolve;
 const promise=new Promise(done=>{resolve=done;});
 return {promise,resolve};
}

async function scenario(browser,{first,select=false,cancel=false,pin=false}){
 const page=await browser.newPage({...(pin?devices["iPhone 13"]:{viewport:{width:980,height:850}}),ignoreHTTPSErrors:true,serviceWorkers:"block"});
 const pending=[deferred(),deferred()],requested=[deferred(),deferred()],settled=[deferred(),deferred()];
 const lookups=[],camera=[];
 try{
  await page.route(/nominatim\.openstreetmap\.org\/reverse/,route=>route.fulfill({json:{
   address:{city:"Stuttgart",state:"Baden-Württemberg",country:"Deutschland",country_code:"de"}
  }}));
  for(const [index,url,elements] of [
   [0,/ovp\.dresel\.systems\/api\/interpreter/,[park,county,duplicate]],
   [1,/overpass\.private\.coffee\/api\/interpreter/,[district,park]]
  ]){
   await page.route(url,async route=>{
    requested[index].resolve();
    await pending[index].promise;
    await route.fulfill({json:{elements}}).catch(()=>{});
    settled[index].resolve();
   });
  }
  await page.route(/nominatim\.openstreetmap\.org\/lookup/,route=>{
   lookups.push(new URL(route.request().url()).searchParams.get("osm_ids"));
   return route.fulfill({json:[{osm_type:"relation",osm_id:112,name:"Nationalpark",type:"national_park",
    geojson:{type:"Polygon",coordinates:[[[6,47],[11,47],[11,51],[6,51],[6,47]]]}}]});
  });
  await page.goto(base,{waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
  // Exercise an overflowing real list independently of runner viewport decor.
  if(!pin)await page.addStyleTag({content:"#searchResults .results-items{max-height:152px}"});
  await page.evaluate(()=>{
   window.testHierarchyCamera=[];
   for(const method of ["fitBounds","setView"]){
    const original=L.Map.prototype[method];
    L.Map.prototype[method]=function(...args){
     window.testHierarchyCamera.push(method);
     return original.apply(this,args);
    };
   }
  });
  await page.locator("#map").click({position:{x:pin?195:350,y:410}});
  await page.getByRole("button",{name:"Gebiet suchen",exact:true}).click();
  const panel=page.locator("#searchResults");
  const names=()=>panel.locator(".result-heading strong").allTextContents();
  async function expectNames(expected){
   await page.waitForFunction(expected=>JSON.stringify(
    [...document.querySelectorAll("#searchResults .result-heading strong")].map(node=>node.textContent)
   )===JSON.stringify(expected),expected);
   assert.deepEqual(await names(),expected);
  }
  await expectNames(start);
  assert.equal(await panel.locator(".results-loading").isVisible(),true);
  await Promise.all(requested.map(request=>request.promise));
  if(pin){
   pending.forEach(p=>p.resolve());
   await expectNames(final);
   const layout=await panel.locator(".result-area-actions").evaluateAll(rows=>rows.map(row=>{
    const [main,action]=[...row.children].map(node=>node.getBoundingClientRect());
    return {main:main.height,width:action.width,height:action.height,gap:action.left-main.right,
      row:row.clientWidth,title:row.querySelector("strong").getBoundingClientRect().toJSON(),
      category:row.querySelector(".result-area-type").getBoundingClientRect().toJSON()};
   }));
   assert.ok(layout.every(({main,width,height,gap})=>Math.abs(main-height)<=1&&
     Math.abs(width-height)<=1&&gap>0&&height>=44),JSON.stringify(layout));
   assert.ok(layout.every(({title,category})=>title.left===category.left&&title.bottom<=category.top&&
     title.height===18&&category.height===14),JSON.stringify(layout));
   for(const [name,geographic] of [["Deutschland",false],["Nationalpark",true]]){
    const backgrounds=await panel.locator(".result-area-actions").filter({hasText:name}).evaluate(
     row=>[...row.children].map(node=>getComputedStyle(node).backgroundColor));
    assert.deepEqual(backgrounds.map(color=>color==="rgb(226, 239, 232)"),[geographic,geographic]);
   }
   const action=panel.getByRole("button",{name:"Nationalpark als Pin erstellen"});
   const icon=panel.locator('.result-area-symbol[src$="32-national-park.svg"]');
   await page.waitForFunction(()=>{
    const img=document.querySelector('.result-area-symbol[src$="32-national-park.svg"]');
    return img?.complete&&img.naturalWidth>0;
   });
   assert.equal(await icon.count(),1);
   await action.tap();
   await panel.waitFor({state:"hidden"});
   await page.locator('.pin-marker image[href$="32-national-park.svg"]').waitFor({state:"attached"});
   await page.waitForFunction(async()=>{
    const store=await Pin2MapIndexedDBProjectStore.open();
    try{
     const project=await store.loadProject();
     return project?.pins.some(p=>p.name==="Nationalpark"&&p.categoryId==="national-park")&&
       project.areas.length===0;
    }finally{store.close();}
   });
   assert.deepEqual(lookups,[]);
   assert.equal(await page.evaluate(()=>{
    const p={id:"p",name:"Nationalpark",lat:49,lng:8,layerId:"private",categoryId:"national-park"};
    const project=Pin2MapProjectModel.defaultProject();
    project.pins.push(p);
    const transfer=Pin2MapProjectTransfer;
    return transfer.parseProject(transfer.encodeProject(project)).project.pins[0].categoryId==="national-park"&&
      transfer.gpxRead(transfer.encodeGpx(project)).project.pins[0].categoryId==="national-park";
   }),true);
   await page.reload({waitUntil:"domcontentloaded"});
   await page.locator('.pin-marker image[href$="32-national-park.svg"]').waitFor({state:"attached"});
   await page.locator(".pin-marker").tap();
   await page.locator("#pinPanel").waitFor();
   assert.equal(await page.locator("#pinPanel .pin-name-field legend").textContent(),"Nationalpark");
   assert.equal(await page.locator('#deletePin img[src$="32-national-park.svg"]').count(),1);
   await page.locator("#closePin").tap();
   await page.evaluate(()=>{
    document.querySelector("#searchResults").__pin2mapResultsKeyboardOwner.show(
      Array.from({length:35},(_,i)=>({name:"Mehrzeiliger Name eines Verwaltungsgebiets "+i,
        __featureType:"areaHierarchy",kind:"state",categoryId:"state",hierarchyKey:String(i)})));
   });
   const last=panel.getByRole("button",{name:"Mehrzeiliger Name eines Verwaltungsgebiets 34 als Pin erstellen"});
   await last.scrollIntoViewIfNeeded();
   const extent=await last.evaluate(button=>{
    const list=button.closest(".results-items").getBoundingClientRect();
    const sheet=button.closest("#searchResults").getBoundingClientRect();
    const box=button.getBoundingClientRect();
    return {visible:box.bottom<=list.bottom+1&&box.top>=list.top-1,
      gap:visualViewport.offsetTop+visualViewport.height-sheet.bottom,
      clipped:[...button.previousElementSibling.querySelectorAll("strong,.result-area-type")].map(node=>({
       width:node.clientWidth,content:node.scrollWidth,overflow:getComputedStyle(node).overflow,
       line:getComputedStyle(node).whiteSpace,inside:node.getBoundingClientRect().right<=button.previousElementSibling.getBoundingClientRect().right
      }))};
   });
   assert.ok(extent.visible&&extent.gap>=7&&extent.gap<36&&extent.clipped.some(label=>label.content>label.width)&&
     extent.clipped.every(label=>label.overflow==="hidden"&&label.line==="nowrap"&&label.inside),JSON.stringify(extent));
   return;
  }
  if(cancel){
   await page.keyboard.press("Escape");
   pending.forEach(p=>p.resolve());
   await Promise.all(settled.map(p=>p.promise));
   await page.evaluate(()=>new Promise(requestAnimationFrame));
   assert.equal(await panel.isHidden(),true);
   return;
  }
  pending[first].resolve();
  const intermediate=first===0?["Deutschland","Baden-Württemberg","Landkreis","Stuttgart","Nationalpark"]:
   ["Deutschland","Baden-Württemberg","Regierungsbezirk","Stuttgart","Nationalpark"];
  await expectNames(intermediate);
  const target=panel.getByRole("button",{name:/^Nationalpark,/});
  await target.focus();
  await target.scrollIntoViewIfNeeded();
  const top=await target.evaluate(node=>node.getBoundingClientRect().top);
  if(select){
   const box=await target.boundingBox();
   await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
   await page.mouse.down();
   const arrived=page.waitForResponse(/overpass\.private\.coffee\/api\/interpreter/);
   pending[1-first].resolve();
   await (await arrived).finished();
   // Give the fulfilled response a browser turn while the pointer is held.
   await page.evaluate(()=>new Promise(requestAnimationFrame));
   assert.deepEqual(await names(),intermediate);
   const lookup=page.waitForResponse(/nominatim\.openstreetmap\.org\/lookup/);
   await page.mouse.up();
   await lookup;
   await panel.waitFor({state:"hidden"});
   await page.locator(".p2m-plate-area-handle").click();
   await page.locator("#plateAreaConfirm .plate-area-yes").click();
   await page.locator("#geometryEditor .geometry-ok").click();
   const deadline=Date.now()+10000;
   let saved=false;
   while(!saved&&Date.now()<deadline){
    saved=await page.evaluate(async()=>{
     const store=await Pin2MapIndexedDBProjectStore.open();
     try{return !!(await store.loadProject())?.areas.some(area=>area.name==="Nationalpark"&&area.categoryId==="national-park");}
     finally{store.close();}
    });
    if(!saved)await new Promise(resolve=>setTimeout(resolve,80));
   }
   assert.equal(saved,true,"The held row must be the area actually saved");
   assert.deepEqual(lookups,["R112"]);
   await page.locator('.p2m-feature-label-type[src$="32-national-park.svg"]').waitFor();
   const labels=page.locator("#labelsToggle");
   await labels.click(); // Open the type menu.
   await labels.click(); // Turn name labels off.
   const handle=page.locator('.p2m-area-pin:has(img[src$="32-national-park.svg"])');
   await handle.waitFor();
   const paint=await handle.evaluate(node=>({
    color:getComputedStyle(node).borderTopColor,width:parseFloat(getComputedStyle(node).borderTopWidth),
    shadow:getComputedStyle(node).filter,icon:getComputedStyle(node.querySelector("img")).filter
   }));
   assert.ok(paint.width>=2&&paint.color==="rgb(255, 255, 255)"&&paint.shadow.includes("drop-shadow")&&
     paint.icon==="brightness(0)",JSON.stringify(paint));
   await handle.click();
   await page.locator("#geometryEditor").waitFor();
   assert.equal(await page.locator("#geometryNameLegend").textContent(),"Nationalpark");
   assert.equal(await page.locator('#geometryEditor .geometry-remove img[src$="32-national-park.svg"]').count(),1);
  }else{
   pending[1-first].resolve();
   await expectNames(final);
   assert.equal(await target.evaluate(node=>document.activeElement===node),true);
   const scroll=await target.evaluate(node=>{
    const list=node.closest(".results-items");
    return {top:node.getBoundingClientRect().top,position:list.scrollTop,
     max:list.scrollHeight-list.clientHeight};
   });
   const shift=scroll.top-top;
   assert.ok(Math.abs(shift)<=2||shift>0&&scroll.max-scroll.position<=1||
     shift<0&&scroll.position<=1,"Scroll anchor must hold within the available range: "+
      JSON.stringify({top,shift,...scroll}));
  }
  camera.push(...await page.evaluate(()=>window.testHierarchyCamera));
  assert.deepEqual(camera,[],"Hierarchy search and selection must preserve the viewport");
 }finally{
  pending.forEach(p=>p.resolve());
  await page.close();
 }
}

async function pinTextSearch(browser){
 const page=await browser.newPage({viewport:{width:980,height:850},ignoreHTTPSErrors:true,serviceWorkers:"block"});
 const lake={lat:48.6,lon:9.1,osm_type:"relation",osm_id:56,name:"Testsee",category:"natural",type:"water",
  display_name:"Testsee, Rieste, Samtgemeinde Bersenbrück, Niedersachsen, Deutschland",
  address:{country:"Deutschland",country_code:"de",state:"Niedersachsen"}};
 const river={...lake,osm_id:57,name:"Testfluss",category:"waterway",type:"river"};
 const lookups=[];
 let riverQueries=0,metadataQueries=0,geometryQueries=0;
 try{
  await page.route(/nominatim\.openstreetmap\.org\/search/,route=>{
   riverQueries++;
   const query=new URL(route.request().url()).searchParams.get("q");
   const rows=query==="Testfluss River"?[
    {...river,display_name:"Testfluss, Stuttgart, Deutschland"},
    {...river,osm_type:"way",osm_id:58}
   ]:[];
   return route.fulfill({json:rows});
  });
  await page.route(/overpass-api\.de\/api\/interpreter/,route=>{
   metadataQueries++;
   const query=new URL(route.request().url()).searchParams.get("data");
   assert.match(query,/way\(id:58\);rel\(bw\)/);
   assert.doesNotMatch(query,/Testfluss|out geom/);
   return route.fulfill({json:{elements:[{type:"relation",id:57,
    members:[{type:"way",ref:58,role:"main_stream"}],
    tags:{type:"waterway",waterway:"river",name:"Testfluss",length:"98"}}]}});
  });
  await page.route(/api\.openstreetmap\.org\/api\/0\.6\/relation\/57\/full\.json/,route=>{
   geometryQueries++;
   return route.fulfill({json:{elements:[
    {type:"node",id:1,lat:48.6,lon:9.1},{type:"node",id:2,lat:48.7,lon:9.2},
    {type:"way",id:3,nodes:[1,2]},
    {type:"relation",id:57,tags:{type:"waterway",waterway:"river",name:"Testfluss",length:"98"},
     members:[{type:"way",ref:3,role:"main_stream"}]}
   ]}});
  });
  await page.route(/nominatim\.openstreetmap\.org\/lookup/,route=>{
   lookups.push(new URL(route.request().url()).searchParams.get("osm_ids"));
   return route.fulfill({json:[{...lake,geojson:{type:"Polygon",
    coordinates:[[[9,48.5],[9.2,48.5],[9.2,48.7],[9,48.7],[9,48.5]]]}}]});
  });
  await page.goto(base,{waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
  await page.evaluate(async({lake,river})=>{
   const store=await Pin2MapIndexedDBProjectStore.open();
   try{
    const project=Pin2MapProjectModel.defaultProject();
    project.viewport={lat:48.7758,lng:9.1829,zoom:13};
    const place=(name,lat,lon,country,country_code,state)=>({name,lat,lon,
     addresstype:"village",osm_type:"node",address:{country,country_code,state}});
    const mixed=[
     place("Polen A",53.4,14.5,"Polen","pl","Westpommern"),
     place("Bayern",48.8,10.5,"Deutschland","de","Bayern"),
     place("Südliches Baden-Württemberg",47.7,9.15,"Deutschland","de","Baden-Württemberg"),
     place("Polen B",54.3,18.5,"Polen","pl","Pommern"),
     place("Möhringen am Kartenausschnitt",48.7758,9.1829,"Deutschland","de","Baden-Württemberg"),
     ...Array.from({length:10},(_,i)=>place("Weiterer Treffer "+i,40-i/10,1,"Spanien","es","Region"))
    ];
    for(const [key,results] of Object.entries({testsee:[lake,river],testfluss:[river],gemischt:mixed}))
     project.geoCache[key]={results,time:Date.now(),requestLimit:25};
    await store.saveProject(project);
   }finally{store.close();}
  },{lake,river});
  await page.reload({waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
  const input=page.locator("#searchInput"),panel=page.locator("#searchResults");
  async function search(query){
   await input.fill(query);
   await input.press("Enter");
  }
  await search("Gemischt");
  await panel.locator(".result-pin-search").first().waitFor();
  const ranked=await panel.locator(".result-heading strong").allTextContents();
  assert.deepEqual(ranked.slice(0,5),["Möhringen am Kartenausschnitt",
   "Südliches Baden-Württemberg","Bayern","Polen A","Polen B"]);
  assert.equal(ranked.length,15);
  const extent=await panel.evaluate(sheet=>{
   const items=sheet.querySelector(".results-items");
   return {gap:visualViewport.offsetTop+visualViewport.height-sheet.getBoundingClientRect().bottom,
    scrollable:items.scrollHeight>items.clientHeight};
  });
  assert.ok(extent.gap>=7&&extent.gap<=12&&extent.scrollable,JSON.stringify(extent));
  const enrichment=page.waitForResponse(/overpass-api\.de\/api\/interpreter/);
  await search("Testfluss");
  const riverRow=panel.locator(".result-river-search");
  await riverRow.locator("img[src$='river.svg']").waitFor();
  assert.equal(await panel.locator(".result-area-pin-action").count(),0);
  assert.match(await panel.locator(".result-area-type").textContent(),/^Fluss \(\d+ km\)$/);
  await enrichment;
  assert.equal(geometryQueries,0,"Candidate list must not request full geometry");
  await page.evaluate(()=>{
   const fit=L.Map.prototype.fitBounds;
   L.Map.prototype.fitBounds=function(...args){
    L.Map.prototype.fitBounds=fit;
    const center=this.getCenter(),zoom=this.getZoom();
    window.restoreRiverFixtureView=()=>this.setView(center,zoom,{animate:false});
    return fit.apply(this,args);
   };
  });
  await riverRow.locator("button").click();
  await page.locator(".p2m-plate-area-handle").click();
  await page.locator("#plateAreaConfirm .plate-area-no").click();
  assert.equal(await panel.isHidden(),true,"Direct river choice must not open another list");
  assert.equal(geometryQueries,1);
  await page.evaluate(()=>window.restoreRiverFixtureView());
  const firstSearchQueries=riverQueries,firstMetadataQueries=metadataQueries;
  assert.ok(firstMetadataQueries>0);
  await search("Testfluss");
  await riverRow.locator("button").waitFor();
  assert.equal(riverQueries,firstSearchQueries);
  assert.equal(metadataQueries,firstMetadataQueries);
  await search("Testsee");
  const row=panel.locator(".result-area-actions").filter({has:page.locator(".result-area-pin-action")});
  await row.waitFor();
  assert.equal(await row.count(),1);
  assert.equal(await panel.locator(".result-river-search").count(),1);
  assert.equal(await row.locator(".result-area-pin-action").evaluate(button=>
   button.classList.contains("is-keyboard-selected")&&document.activeElement===button),true);
  assert.equal(await row.locator(".result-area-type").textContent(),"See (21 km)");
  assert.equal(await row.locator(".result-pin-location b").textContent(),"Deutschland");
  const weights=await row.evaluate(node=>[
   node.querySelector(".result-area-type b"),
   node.querySelector(".result-pin-location b"),
   node.querySelector(".result-pin-distance")
  ].map(part=>Number(getComputedStyle(part).fontWeight)));
  assert.deepEqual(weights,[700,700,400]);
  assert.equal(await row.locator(".result-pin-location").textContent(),
   "Deutschland, Niedersachsen, Samtgemeinde Bersenbrück, Rieste");
  const layout=await row.evaluate(row=>{
   const [main,pin]=row.children;
   const [name,location,type]=main.querySelector(".result-area-caption").children;
   const top=node=>node.getBoundingClientRect().top;
   return {stacked:top(name)<top(location)&&top(location)<top(type),
    square:main.offsetHeight>=pin.offsetHeight&&pin.offsetHeight===pin.offsetWidth};
  });
  assert.deepEqual(layout,{stacked:true,square:true});
  await page.setViewportSize({width:320,height:680});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const edges=await panel.evaluate(sheet=>{
   const box=sheet.getBoundingClientRect();
   return [box.left-document.querySelector("#settingsButton").getBoundingClientRect().left,
    box.right-document.querySelector("#layersButton").getBoundingClientRect().right];
  });
  assert.ok(edges.every(difference=>Math.abs(difference)<=1),JSON.stringify(edges));
  const wrapped=await row.evaluate(row=>{
   const [main,pin]=row.children;
   const location=main.querySelector(".result-pin-location");
   const type=main.querySelector(".result-area-type");
   const lineHeight=parseFloat(getComputedStyle(location).lineHeight);
   return {
    multiline:location.clientHeight>lineHeight,
    allTextVisible:location.scrollHeight<=location.clientHeight+1&&location.scrollWidth<=location.clientWidth+1,
    typeVisible:type.getBoundingClientRect().bottom<=main.getBoundingClientRect().bottom,
    square:pin.offsetHeight===pin.offsetWidth
   };
  });
  assert.deepEqual(wrapped,{multiline:true,allTextVisible:true,typeVisible:true,square:true});
  await page.setViewportSize({width:980,height:850});
  assert.equal(await row.locator('.result-area-symbol[src$="38-lake.svg"]').count(),1);
  await page.mouse.move(0,0);
  assert.deepEqual(await row.locator("button").evaluateAll(buttons=>
   buttons.map(button=>getComputedStyle(button).backgroundColor)),["rgb(226, 239, 232)","rgb(226, 239, 232)"]);
  assert.equal(await page.locator("#map .pin-marker").count(),0);
  assert.deepEqual(lookups,[]);
  await row.locator(".result-area-hierarchy").click();
  await page.locator(".p2m-plate-area-handle").click();
  await page.locator("#plateAreaConfirm .plate-area-yes").click();
  await page.locator("#geometryEditor .geometry-ok").click();
  await page.waitForFunction(async()=>{
   const store=await Pin2MapIndexedDBProjectStore.open();
   try{
    const project=await store.loadProject();
    return project?.areas.some(area=>area.kind==="lake"&&area.categoryId==="lake")&&project.pins.length===0;
   }finally{store.close();}
  });
  await search("Testsee");
  await row.locator(".result-area-pin-action").click();
  await page.locator('#map .pin-marker image[href$="38-lake.svg"]').waitFor({state:"attached"});
  assert.deepEqual(lookups,["R56"],"Only the area action fetches the exact geometry");

  await search("49.2, 8.3");
  await row.waitFor();
  assert.equal(await row.locator(".result-area-hierarchy").isDisabled(),true);
  assert.equal(await row.locator(".result-area-pin-action").isEnabled(),true);
 }finally{await page.close();}
}

(async()=>{
 for(const engine of (process.env.CHROMIUM_ONLY?[chromium]:[chromium,webkit])){
  const browser=await engine.launch({executablePath:engine===chromium?process.env.PIN2MAP_CHROMIUM_EXECUTABLE:undefined});
  try{
   for(const options of [{first:0},{first:1},{first:0,select:true},{first:0,cancel:true},{first:0,pin:true}]){
    await scenario(browser,options);
   }
   await pinTextSearch(browser);
   console.log(engine.name(),"area hierarchy, response order, deduplication, focus, selection, cancel");
  }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
