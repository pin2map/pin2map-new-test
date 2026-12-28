"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {chromium,webkit}=require("playwright");

const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
const artifacts=process.env.PIN2MAP_VISUAL_ARTIFACTS;
const profiles=[[1280,800],[320,568],[375,667],[390,844],[768,1024],[667,375]];
const consent="rgb(217, 239, 223)";

async function geometry(locator){
 return locator.evaluate(node=>{
  const style=getComputedStyle(node),{width,height,left,right,top,bottom}=node.getBoundingClientRect();
  const hit=document.elementFromPoint((left+right)/2,(top+bottom)/2);
  return {width,height,left,right,top,bottom,hit:node.contains(hit),background:style.backgroundColor,
   border:style.borderTopColor,ink:style.color,focus:style.outlineWidth,
   size:style.fontSize,weight:style.fontWeight,radius:style.borderRadius};
 });
}

async function objectStyle(page,panel,handle,name,notes,expand,close){
 await page.mouse.move(1,1);
 const [action,field,note,icon,done]=await Promise.all([handle,name,notes,expand,close].map(locator=>geometry(panel.locator(locator))));
 assert.ok(action.right<=field.left,"Name action belongs to the left of the name");
 assert.equal(field.size,"16px");assert.equal(field.weight,"600");
 assert.equal(note.size,"16px");
 assert.equal(icon.width,20);assert.equal(icon.height,20);
 assert.ok(icon.hit,"Notes expansion is usable by mouse and touch");
 assert.equal(done.width,42);assert.equal(done.height,42);assert.ok(done.hit);
 assert.equal(done.background,consent);
 assert.equal(await panel.locator(close+" svg").evaluate(node=>node.getBoundingClientRect().width),21);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),await page.evaluate(()=>innerWidth));
}

async function footer(panel,selector){
 const sample=await panel.locator(selector).evaluateAll(buttons=>buttons.filter(button=>button.getClientRects().length).map(button=>{
  const box=button.getBoundingClientRect();
  const symbol=button.querySelector("svg,img")?.getBoundingClientRect();
  const style=getComputedStyle(button);
  return {id:button.id||button.className,width:box.width,height:box.height,axis:box.y+box.height/2,
   symbol:[symbol?.width,symbol?.height],border:style.borderTopWidth,shadow:style.boxShadow,
   hit:button.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))};
 }));
 assert.ok(sample.length>=5,JSON.stringify(sample));
 for(const item of sample){
  assert.deepEqual([item.width,item.height,...item.symbol,item.border,item.hit],[42,42,21,21,"1px",true],JSON.stringify(item));
  assert.equal(item.axis,sample[0].axis,JSON.stringify(sample));
  assert.equal(item.shadow,sample[0].shadow,JSON.stringify(sample));
 }
}

async function exercise(page,engine,width,height){
 const ready=()=>page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
 const capture=async (name,locator)=>{
  if(!artifacts)return;
  const dir=path.join(artifacts,"design-contract",engine+"-"+width+"x"+height);
  fs.mkdirSync(dir,{recursive:true});
  await locator.screenshot({path:path.join(dir,name+".png"),animations:"disabled"});
 };
 await page.goto(base,{waitUntil:"domcontentloaded"});await ready();
 await page.evaluate(async()=>{
  const store=await Pin2MapIndexedDBProjectStore.open();
  try{
   const project=Pin2MapProjectModel.defaultProject();
   project.viewport={lat:49,lng:8,zoom:12};
   project.layers.push({id:"blue",name:"Blau mit einem langen Ebenennamen",color:"#2196f3",visible:true});
   project.tags=Array.from({length:18},(_,i)=>({id:"tag-"+i,name:i%2?"Tag "+i:"Längeres Schlagwort "+i}));
   project.pins.push({id:"p",name:"Referenz-Pin",lat:49,lng:8,layerId:"private",
    note:"Beispielnotiz.\nEine zweite Zeile.",tagIds:["tag-0","tag-1","tag-2"]});
   await store.saveProject(project);
  }finally{store.close();}
 });
 await page.reload({waitUntil:"domcontentloaded"});await ready();
 const settings=page.locator("#settingsPanel");
 await page.locator("#settingsButton").click();await page.locator("#settingsGeneralTab").click();
 assert.equal((await geometry(page.locator("#settingsTitle"))).size,"21px");
 await capture("Allgemein",settings);
 await page.locator("#settingsBack").click();await page.locator("#settingsTagsTab").click();
 assert.equal((await geometry(page.locator("#projectTagSearch"))).size,"16px");
 const settingsChips=page.locator("#projectTagSettingsList .project-tag-chip");
 assert.equal((await geometry(settingsChips.first())).background,"rgb(220, 234, 253)");
 assert.equal((await geometry(settingsChips.first())).size,"12px");
 await capture("Schlagwoerter",settings);
 await settings.locator(".close").click();

 const layerPanel=page.locator("#layersPanel");
 await page.locator("#layersButton").click();
 const edit=layerPanel.locator('[data-item-id="blue"] .layer-edit');
 const initial=await geometry(edit);
 assert.equal(initial.width,36);
 assert.equal(initial.background,"rgb(33, 150, 243)");
 if(width===1280){
  await edit.hover();
  assert.equal((await geometry(edit)).background,"rgb(18, 108, 177)");
  await page.mouse.down();
  const pressed=await geometry(edit);
  assert.equal(pressed.background,"rgb(255, 255, 255)");
  assert.equal(pressed.width,initial.width);assert.equal(pressed.height,initial.height);
  await page.mouse.move(1,1);await page.mouse.up();
  assert.equal((await geometry(edit)).background,initial.background);
 }
 await capture("Ebenen",layerPanel);
 await edit.click();
 const layer=page.locator("#layerEditor");
 const primary=layer.locator(".layer-editor-primary");
 const normal=await geometry(primary);
 assert.equal(normal.background,consent);assert.equal(normal.height,42);assert.equal(normal.radius,"8px");
 if(width===1280){
  await primary.hover();assert.equal((await geometry(primary)).background,"rgb(174, 219, 183)");
  await page.mouse.down();assert.equal((await geometry(primary)).background,"rgb(35, 94, 57)");
  await page.mouse.move(1,1);await page.mouse.up();
  await layer.getByRole("button",{name:"Abbrechen"}).focus();
  await page.keyboard.press("Shift+Tab");
  assert.equal((await geometry(primary)).focus,"3px");
  const cancel=layer.getByRole("button",{name:"Abbrechen"});
  await cancel.hover();
  const hover=await geometry(cancel);
  assert.equal(hover.background,"rgb(207, 228, 253)");
  assert.equal(hover.ink,"rgb(23, 78, 131)");
  await page.mouse.down();
  const press=await geometry(cancel);
  assert.equal(press.background,"rgb(37, 58, 75)");
  assert.equal(press.width,hover.width);assert.equal(press.height,hover.height);
  await page.mouse.move(1,1);await page.mouse.up();

 }
 await capture("Ebene-bearbeiten",layer);
 await layer.getByRole("button",{name:"Abbrechen"}).click();
 await page.locator("#layersClose").click();

 await page.locator(".pin-marker").click();
 const pin=page.locator("#pinPanel");
 await objectStyle(page,pin,"#movePin","#pinName","#pinNotes","#pinNotesExpand","#closePin");
 await capture("Pin",pin);
 await footer(pin,".pin-actions button,.pin-actions a");
 await page.locator("#pinTagField").click();
 const picker=page.locator(".project-tag-dialog");
 const search=await geometry(picker.getByLabel("Schlagwörter suchen"));
 assert.equal(search.height,42);assert.equal(search.size,"16px");
 const tag=picker.getByRole("button",{name:"Tag 1",exact:true});
 const selected=await geometry(tag);
 assert.equal(selected.size,"12px");assert.equal(selected.weight,"400");
 assert.equal(selected.radius,"5px");assert.equal(selected.background,"rgb(23, 100, 191)");
 await tag.click();
 assert.equal((await geometry(tag)).background,"rgb(255, 255, 255)");
 await tag.click();
 await capture("Schlagwortauswahl",picker);
 await picker.getByRole("button",{name:"Fertig",exact:true}).click();
 await page.locator("#closePin").click();

 for(const kind of ["area","lake","river","track"]){
  const name={area:"Testfläche",lake:"Testsee",river:"Testfluss",track:"Testtrack"}[kind];
  // Render the production editor against fixed data. The existing overlay
  // and track suites test selecting these panels through actual map gestures.
  await page.evaluate(({kind,name})=>{
   const tags=[{id:"coast",name:"Küste"},{id:"visit",name:"Besuch"}];
   const picker=new Pin2MapProjectTagPicker({document,getProject:()=>({tags}),getTags:()=>tags});
   const editor=new Pin2MapGeometryEditor({document,icons:Pin2MapIcons,onFitArea:()=>{},
    onUpdate:()=>{},onDelete:()=>{},onWikipedia:()=>{},
    makeTagField:()=>picker.button("designTagField",()=>{}),
    renderTagSummary:(field,ids)=>picker.summary(field,ids)
   });
   const item={id:"visual-object",kind,name,layerId:"private",note:"Beispielnotiz zum Objekt.",tagIds:["coast","visit"]};
   editor.show(kind==="river"?"river":"area",item,[{id:"private",name:"Privat",color:"#298053"}],
    {x:innerWidth/2,y:innerHeight*.83});
   editor.panel.dataset.testDesign="current";
  },{kind,name});
  const panel=page.locator('[data-test-design="current"]').last();
  await objectStyle(page,panel,"#geometryFitArea","#geometryName","#geometryNotes",".geometry-expand",".geometry-ok");
  assert.equal(await panel.locator(".project-tag-summary .project-tag-chip").count(),2);
  await capture(kind,panel);
  await footer(panel,".geometry-actions button");
  await panel.locator(".geometry-expand").click();
  const note=page.locator("#geometryMobileNoteEditor").last();
  assert.equal(await note.locator(".pin-note-editor-header strong").textContent(),name);
  if(kind==="track")await capture("Track-Notizen",note);
  await note.getByRole("button",{name:width===1280?"Fertig":"Schließen",exact:true}).first().click();
  await panel.locator(".geometry-ok").click();
  await panel.waitFor({state:"hidden"});
 }
 await page.locator("#transferButton").click();await page.locator("#transferOpenImport").click();
 const transfer=page.locator("#transferPanel");
 await page.mouse.move(1,1);
 for(const id of ["#transferImport","#transferImportFolder"]){
  const option=await geometry(page.locator(id));
  assert.equal(option.height,42);
  assert.equal(option.background,"rgb(237, 243, 250)");
 }
 await capture("Import",transfer);
 await page.locator("#transferFileInput").setInputFiles(path.join(__dirname,"fixtures/track-notes/Ordner/Kuestenwege/Jobourg.gpx"));
 await page.locator("#transferConfirm").waitFor();
 await page.mouse.move(1,1);
 assert.equal((await geometry(page.locator("#transferAdd"))).background,consent);
 await capture("Importbestaetigung",transfer);
 await page.locator("#transferBack").click();
 console.log(engine,width+"x"+height,"K01/K12/K14");
}

(async()=>{for(const engine of [chromium,webkit]){
 const browser=await engine.launch();
 try{for(const [width,height] of profiles){
  const context=await browser.newContext({viewport:{width,height},hasTouch:width<1000,isMobile:width<500,serviceWorkers:"block"});
  try{
   await context.route(/^https?:\/\//,route=>{
    const url=route.request().url();
    return url.startsWith(base)||url.startsWith("https://unpkg.com/leaflet@")?route.continue():route.abort();
   });
   await exercise(await context.newPage(),engine.name(),width,height);
  }finally{await context.close();}
 }}finally{await browser.close();}
}})().catch(error=>{console.error(error);process.exitCode=1;});
