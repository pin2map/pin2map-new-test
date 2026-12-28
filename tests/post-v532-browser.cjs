"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const { chromium,webkit }=require("playwright");

const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
const artifacts=process.env.PIN2MAP_VISUAL_ARTIFACTS;
const profiles=[[320,568],[667,375],[768,1024],[1280,800]];
const colours=locator=>locator.evaluate(el=>{
 const style=getComputedStyle(el);
 return [style.backgroundColor,style.color,style.borderTopColor];
});

async function exercise(page,engine,width,height){
 const touch=width<1000;
 const screenshot=async(name,node)=>{
  if(!artifacts)return;
  const dir=path.join(artifacts,"post-v532",engine,width+"x"+height);
  fs.mkdirSync(dir,{recursive:true});
  await node.screenshot({path:path.join(dir,name+".png"),animations:"disabled"});
 };
 await page.goto(base,{waitUntil:"domcontentloaded"});
 await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
 await page.evaluate(async()=>{
  const store=await Pin2MapIndexedDBProjectStore.open(),project=Pin2MapProjectModel.defaultProject();
  project.viewport={lat:49,lng:8,zoom:12};
  project.layers.push({id:"hidden",name:"Verborgene Referenzebene",color:"#3377aa",visible:false});
  project.tags=[{id:"s",name:"Testschlagwort"}];
  project.pins.push({id:"hidden-pin",lat:49,lng:8,name:"Gefundener Pin",layerId:"hidden",tagIds:["s"]});
  await store.saveProject(project);store.close();
 });
 await page.reload();
 await page.locator("#settingsButton").click();await page.locator("#settingsTagsTab").click();
 await page.getByRole("button",{name:"Testschlagwort · 1 Objekte"}).click();
 const tagDialog=page.locator("#projectTagAction");
 const confirm=tagDialog.getByRole("button",{name:"Speichern"});
 assert.deepEqual(await colours(confirm),["rgb(228, 231, 235)","rgb(132, 144, 154)","rgb(204, 210, 218)"]);
 await tagDialog.getByRole("textbox",{name:"Name des Schlagworts"}).fill("Weitere Benennung");
 await screenshot("Speichern",tagDialog);
 const confirmBox=await confirm.evaluate(el=>({width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height,radius:getComputedStyle(el).borderRadius}));
 assert.deepEqual(confirmBox,{width:36,height:42,radius:"8px"});

 assert.deepEqual(await colours(confirm),["rgb(217, 239, 223)","rgb(35, 94, 57)","rgb(121, 173, 136)"]);
 if(!touch){
  await confirm.hover();assert.deepEqual(await colours(confirm),["rgb(174, 219, 183)","rgb(35, 94, 57)","rgb(61, 137, 82)"]);
  await page.mouse.down();assert.deepEqual((await colours(confirm)).slice(0,2),["rgb(35, 94, 57)","rgb(255, 255, 255)"]);
  await page.mouse.move(1,1);await page.mouse.up();
 }
 await tagDialog.getByRole("button",{name:"1 Objekte anzeigen"}).click();
 const actions=page.locator(".guided-map-actions");
 await actions.waitFor();
 assert.equal(await page.locator("#searchTypeMenu").isVisible(),false);
 assert.equal(await page.locator("#settingsPanel").isVisible(),false);
 await page.locator(".pin-marker").waitFor();
 const move=actions.getByRole("button",{name:"Treffer verschieben"});
 const boxes=await actions.locator("button").evaluateAll(nodes=>nodes.map(node=>{
  const box=node.getBoundingClientRect(),style=getComputedStyle(node);
  return {height:box.height,y:box.y+box.height/2,radius:style.borderTopLeftRadius,
   hit:node.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))};
 }));
 assert.equal(boxes.length,3);
 assert.ok(boxes.every(box=>box.height===48&&box.y===boxes[0].y&&box.hit),JSON.stringify(boxes));
 assert.equal(boxes[1].radius,"24px");
 await screenshot("Treffer verschieben",actions);
 await move.click();
 const target=page.getByRole("dialog",{name:"Objekte verschieben"});
 assert.equal(await target.getByRole("button",{name:"Verschieben",exact:true}).isEnabled(),false);
 await target.getByRole("searchbox").fill("Privat");
 assert.equal(await target.getByRole("radio").count(),1);
 await target.getByRole("radio",{name:"Privat"}).check();
 await screenshot("Zielebene",target);
 await target.getByRole("button",{name:"Neue Ebene anlegen"}).click();
 const editor=page.getByRole("dialog",{name:"Neue Ebene"});
 await editor.getByRole("textbox",{name:"Name der Ebene"}).fill("Vorgemerkte Zielebene");
 await editor.getByRole("button",{name:"Erstellen",exact:true}).click();
 assert.equal(await target.getByRole("radio",{name:"Vorgemerkte Zielebene"}).isChecked(),true);
 await target.getByRole("button",{name:"Abbrechen",exact:true}).click();
 await actions.waitFor();
 await move.click();
 await target.getByRole("radio",{name:"Privat"}).check();
 await target.getByRole("button",{name:"Verschieben",exact:true}).click();
 await actions.waitFor({state:"hidden"});
 await page.waitForFunction(async()=>{
  const store=await Pin2MapIndexedDBProjectStore.open();
  try{
   const p=await store.loadProject();
   return p?.pins.find(pin=>pin.id==="hidden-pin")?.layerId==="private"&&p.layers.find(layer=>layer.id==="hidden")?.visible===false&&
    !p.layers.some(layer=>layer.name==="Vorgemerkte Zielebene");
  }finally{store.close();}
 });
 await page.locator("#layersButton").click();
 const eye=page.locator("#layersVisibilityCycle"),status=page.locator("#layersVisibilityStatus");
 const labels=["Ursprüngliche Auswahl umgekehrt","Alle eingeblendet","Alle ausgeblendet","Wie ursprünglich ausgewählt"];
 for(const [index,text] of labels.entries()){
  await eye.click();
  assert.equal(await status.innerText(),"Sichtbarkeit: "+text);
  const x=(await eye.locator("svg").boundingBox()).x;
  const row=await status.evaluate(el=>el.getBoundingClientRect().left+parseFloat(getComputedStyle(el).paddingLeft));
  assert.ok(Math.abs(x-row)<1);
  if(index===0)await screenshot("Ebenensichtbarkeit",page.locator("#layersPanel"));
 }
 await page.locator("#layersClose").click();
 if(!touch){
  const pos={x:width/2+80,y:height/2};
  await page.mouse.click(pos.x,pos.y,{button:"right"});
  await page.locator("#mapActionChooser").waitFor();
  await page.mouse.click(pos.x+5,pos.y+10);
  await page.locator("#mapActionChooser").waitFor({state:"hidden"});
 }
 for(const [id,menuId] of [["labelsToggle","nameLabelMenu"],["pinInfoButton","pinInfoMenu"]]){
  const button=page.locator("#"+id),menu=page.locator("#"+menuId);
  const previous=await button.getAttribute("aria-pressed");
  const box=await button.boundingBox();
  const x=box.x-1,y=box.y+box.height/2;
  if(touch)await page.touchscreen.tap(x,y);
  else await page.mouse.click(x,y);
  assert.notEqual(await button.getAttribute("aria-pressed"),previous);
  assert.equal(await menu.isVisible(),false);
  assert.equal(await page.locator("#mapActionChooser").isVisible(),false);
  if(!touch){
   const state=await button.getAttribute("aria-pressed");
   await page.mouse.click(x,y,{button:"right"});
   await menu.waitFor();
   assert.equal(await button.getAttribute("aria-pressed"),state);
   await page.keyboard.press("Escape");
   await button.evaluate(el=>{el.disabled=true;});
   await page.mouse.click(x,y);
   assert.equal(await button.getAttribute("aria-pressed"),state);
   assert.equal(await page.locator("#mapActionChooser").isVisible(),false);
   await button.evaluate(el=>{el.disabled=false;});
   await page.mouse.move(x,y);await page.mouse.down();
   await page.mouse.move(x-24,y-16,{steps:4});await page.mouse.up();
   assert.equal(await button.getAttribute("aria-pressed"),state);
   assert.equal(await page.locator("#mapActionChooser").isVisible(),false);
   await page.mouse.move(x,y);await page.mouse.down();
   await menu.waitFor();await page.mouse.up();
   assert.equal(await button.getAttribute("aria-pressed"),state);
   await page.keyboard.press("Escape");
  }
 }
 await page.locator("#transferButton").click();
 await page.locator("#transferOpenExport").click();
 assert.equal((await page.locator("#transferLayerScope").locator("..").innerText()).trim(),"Ebene wählen ...");
 console.log(engine,width+"x"+height,"post-v532 confirmations, preview move, layer states, map gestures and export");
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
