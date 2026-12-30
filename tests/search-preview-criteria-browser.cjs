"use strict";

const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
const artifacts=process.env.PIN2MAP_VISUAL_ARTIFACTS;
const longTag="Nordrhein-Westfalen mit einem besonders langen Schlagwortnamen";
const kinds=["pin","area","lake","river","track"];
const matchNames=kinds.map(kind=>"Kunst "+kind);
const otherNames=kinds.map(kind=>"Kontext "+kind);
const regular=[...matchNames,...otherNames].sort();

async function seed(page){
 await page.evaluate(async ({kinds,longTag})=>{
  const project=Pin2MapProjectModel.defaultProject();
  const shown=project.layers[0].id,hidden=project.layers[1].id;
  project.layers[1].visible=false;
  project.viewport={lat:49,lng:8,zoom:11};
  project.tags=[{id:"art",name:"Kunst"},{id:"nrw",name:longTag},{id:"unused",name:"Unbenutzt"}];
  const objects=[];
  for(const [index,kind] of kinds.entries()){
   for(const [prefix,j,layerId,tagIds] of [
    ["Kunst",0,shown,index===0?["art"]:["art","nrw"]],["Kontext",1,shown,[]],["Verdeckt",2,hidden,["art","nrw"]]
   ]){
    const id=prefix+kind,name=prefix+" "+kind,lat=49+index*.014+j*.002,lng=8+index*.026;
    const value={id,name,kind,lat,lng,layerId,tagIds};
    if(kind==="pin")project.pins.push({...value,note:"Notiz zu "+name});
    else if(kind==="area"||kind==="lake"){
     value.geometry={type:"Polygon",coordinates:[[[lng,lat],[lng+.004,lat],[lng+.004,lat+.008],[lng,lat+.008],[lng,lat]]]};
     project.areas.push(value);
    }else{
     value.chains=[[[lat,lng],[lat+.008,lng+.007]]];
     project.rivers.push(value);
    }
    objects.push(value);
   }
  }
  window.sessionStorage.setItem("preview-criteria-fixture",JSON.stringify(objects));
  const store=await Pin2MapIndexedDBProjectStore.open();
  try{await store.saveProject(project);}finally{store.close();}
 },{kinds,longTag});
}
function mapState(page){
 return page.evaluate(()=>{
  const map=window.criteriaMap;
  const center=map.getCenter();
  const rendered=new Set(),labels=[];
  const data=JSON.parse(window.sessionStorage.getItem("preview-criteria-fixture"));
  map.eachLayer(layer=>{
   const node=layer.getElement?.();
   if(!node?.isConnected||getComputedStyle(node).visibility==="hidden"||getComputedStyle(node).display==="none")return;
   if(node.querySelector(".pin-marker")){
    const point=layer.getLatLng();
    const pin=data.find(item=>item.kind==="pin"&&Math.abs(item.lat-point.lat)<1e-8&&Math.abs(item.lng-point.lng)<1e-8);
    if(pin)rendered.add(pin.name);
   }
   const coords=layer.getLatLngs?.();
   if(!coords?.length||!(node instanceof SVGPathElement)||!node.getAttribute("d"))return;
   const first=coords.flat(Infinity)[0];
   const item=data.find(object=>object.kind!=="pin"&&Math.abs(object.lat-first.lat)<1e-8&&Math.abs(object.lng-first.lng)<1e-8);
   if(item&&node.getAttribute("stroke-opacity")!=="0.001"&&node.getAttribute("stroke-opacity")!=="0.015")rendered.add(item.name);
  });
  const visible=node=>node.isConnected&&getComputedStyle(node).visibility!=="hidden"&&node.getClientRects().length;
  for(const el of document.querySelectorAll(".leaflet-tooltip-pane .leaflet-tooltip,.p2m-feature-label-name")){
   if(!visible(el))continue;
   const item=data.find(object=>el.textContent.startsWith(object.name));
   if(item)labels.push(item.name);
  }
  return {rendered:[...rendered].sort(),labels:[...new Set(labels)].sort(),view:[center.lat,center.lng,map.getZoom()]};
 });
}
async function run(context,engine,width,height){
 const page=await context.newPage();
 await page.setViewportSize({width,height});
 const failures=[],provider=[];
 page.on("pageerror",error=>failures.push(error.message));
 page.on("request",request=>{if(/nominatim.*\/search/.test(request.url()))provider.push(request.url());});
 const start=async()=>{
  await page.goto(base,{waitUntil:"domcontentloaded"});
  await page.locator("html[data-pin2map-ready=true]").waitFor({state:"attached"});
 };
 const capture=async name=>{
  if(!artifacts)return;
  const directory=path.join(artifacts,"search-preview");
  fs.mkdirSync(directory,{recursive:true});
  await page.screenshot({path:path.join(directory,engine+"-"+width+"-"+name+".png")});
 };
 try{
  await start();await seed(page);await start();
  await page.evaluate(()=>{
   for(const method of ["fitBounds","setView"]){
    const previous=L.Map.prototype[method];
    L.Map.prototype[method]=function(...args){window.criteriaMap=this;return previous.apply(this,args);};
   }
   document.querySelector("#guidedKeepObjects").checked=false;
   document.querySelector("#guidedKeepObjects").dispatchEvent(new Event("change"));
  });
  const input=page.locator("#searchInput"),panel=page.locator("#searchTypeMenu"),hint=page.locator("#guidedSearchCriteria");
  const button=(name,owner=panel)=>owner.getByRole("button",{name,exact:true});
  const all=panel.locator(".guided-category").filter({hasText:"Alle Treffer"});
  const tagChooser=panel.locator(".guided-category[data-category=tags]");
  const found=async expected=>{
   let result=await mapState(page);
   for(let frame=0;frame<24&&result.labels.some(label=>!expected.includes(label));frame++){
    // Leaflet removes a fading tooltip after its animation completes.
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
    result=await mapState(page);
   }
   assert.deepEqual(result.rendered,[...expected].sort());
   assert.ok(result.labels.every(label=>expected.includes(label)),JSON.stringify(result));
   return result.view;
  };
  const maybeHint=async expected=>{
   if(!await hint.count()){
    failures.push("fehlender Hinweis "+expected);return;
   }
   assert.equal(await hint.textContent(),expected);
  };
  const selectTag=async name=>button(name).click();
  const begin=async()=>{
   await input.click();
   const scope=panel.getByRole("checkbox",{name:"inkl. unsichtbare"});
   await scope.uncheck();
   await selectTag("Kunst");
  };
  await begin();
  await all.click();
  await found(matchNames);
  await maybeHint("Tags: Kunst");
  assert.equal(await input.inputValue(),"");
  await capture("nur-treffer");
  assert.ok(await page.locator("#searchClear").evaluate(button=>{
   const b=button.getBoundingClientRect();
   return button.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
  }));
  await page.locator("#searchClear").click();
  await found(regular);
  if(await hint.count())assert.equal(await hint.isHidden(),true);

  await begin();
  await tagChooser.click();await selectTag(longTag);
  await input.fill("Kunst");
  await all.click();
  await found(matchNames.slice(1));
  assert.equal(await input.inputValue(),"Kunst");
  await maybeHint("Kunst · Tags: Kunst, "+longTag);
  await capture("text-und-tags");
  await input.click();
  assert.equal(await input.inputValue(),"Kunst");
  assert.equal(await panel.locator(".guided-selected button").count(),2);
  await page.keyboard.press("Escape");
  await found(regular);

  await page.evaluate(()=>{
   const setting=document.querySelector("#guidedKeepObjects");
   setting.checked=true;setting.dispatchEvent(new Event("change"));
  });
  await begin();await all.click();
  await found(regular);await maybeHint("Tags: Kunst");
  await capture("mit-umgebung");
  await page.getByRole("button",{name:"Kartenansicht behalten"}).click();
  await found(regular);

  const management=async()=>{
   await page.locator("#settingsButton").click();await page.locator("#settingsTagsTab").click();
   await page.getByRole("button",{name:"Kunst · 10 Objekte",exact:true}).click();
   await page.locator("#projectTagAction").getByRole("button",{name:"10 Objekte anzeigen"}).click();
  };
  await management();
  await found([...regular,...kinds.map(kind=>"Verdeckt "+kind)]);
  await maybeHint("Tags: Kunst");
  await page.getByRole("button",{name:"Suchansicht verwerfen"}).click();
  await found(regular);
  await page.evaluate(()=>{
   const setting=document.querySelector("#guidedKeepObjects");
   setting.checked=false;setting.dispatchEvent(new Event("change"));
  });
  await management();
  await found([...matchNames,...kinds.map(kind=>"Verdeckt "+kind)]);
  await maybeHint("Tags: Kunst");
  await capture("verwaltung-nur-treffer");
  await input.click();
  assert.equal(await panel.getByRole("checkbox",{name:"inkl. unsichtbare"}).isChecked(),true);
  if(await hint.count())assert.equal(await panel.locator(".guided-selected button").count(),1);
  await page.keyboard.press("Escape");
  await found(regular);
  await page.locator("#transferExportButton").click();
  await page.getByLabel("Pin-Notizen",{exact:true}).check();
  await page.locator("#transferExport").click();
  await page.locator("#pinNotesExport .notes-object-link").filter({hasText:"Kontext pin"}).click();
  await page.locator("#closePin").click();
  const noteSpotlight=page.locator(".p2m-notes-spotlight");
  assert.equal(await noteSpotlight.isVisible(),true);
  await begin();await all.click();
  await found(matchNames);
  assert.equal(await noteSpotlight.isHidden(),true);
  await page.getByRole("button",{name:"Suchansicht verwerfen"}).click();
  assert.equal(await noteSpotlight.isVisible(),true);
  await page.locator("#notesMapReturnButton").click();
  assert.equal(await page.locator("#pinNotesExport").isVisible(),true);
  assert.equal(await noteSpotlight.isHidden(),true);
  await found(regular);
  assert.deepEqual(provider,[]);
  assert.deepEqual(failures,[]);
  console.log(engine,width,"Suchkriterien, Kartenobjekte und Labels, Einstellung, Verwaltung und Rücksetzung geprüft");
 }finally{await page.close();}
}

(async()=>{
 for(const engine of [chromium,webkit]){
  const browser=await engine.launch();
  try{
   const context=await browser.newContext({serviceWorkers:"block",
    ignoreHTTPSErrors:process.env.PIN2MAP_IGNORE_HTTPS_ERRORS==="1"});
   for(const [width,height] of [[390,844],[1280,800]])await run(context,engine.name(),width,height);
  }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
