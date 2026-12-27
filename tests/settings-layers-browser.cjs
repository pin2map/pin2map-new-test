"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL;
const baseline=process.env.PIN2MAP_SETTINGS_BASELINE==="1";
const output=process.env.PIN2MAP_SETTINGS_ARTIFACTS||"settings-layers-artifacts";
fs.mkdirSync(output,{recursive:true});
const profiles=process.env.PIN2MAP_SETTINGS_LIVE==="1"?[[320,568],[1280,800]]:
 [[320,568],[390,844],[768,1024],[1180,820],[1280,800]];
async function seed(page){
 await page.evaluate(async()=>{
  const project=Pin2MapProjectModel.defaultProject();
  project.layers.push({id:"off",name:"Verdeckte Ebene",visible:false,color:"#224477"});
  const layerId="private";
  project.pins=[{id:"p",name:"Neckar Ort",layerId,lat:48.74,lng:9.18,tagIds:["river"]},
    {id:"q",name:"Unsichtbarer Ort",layerId:"off",lat:48.8,lng:9.2,tagIds:["river"]}];
  project.tags=[{id:"river",name:"Neckar"},{id:"river2",name:"Fluss"},{id:"unused",name:"Unbenutzt"}];
  project.areas=[{id:"a",name:"Neckar Fläche",layerId,geometry:{type:"Polygon",coordinates:[[[9.17,48.72],[9.2,48.72],[9.2,48.73],[9.17,48.72]]]}},
    {id:"l",name:"Neckar See",layerId,kind:"lake",geometry:{type:"Polygon",coordinates:[[[9.11,48.73],[9.12,48.73],[9.12,48.74],[9.11,48.73]]]}}];
  project.rivers=[{id:"r",name:"Neckar Fluss",layerId,chains:[[[48.75,9.12],[48.76,9.2]]]},
    {id:"t",name:"Neckar Track",layerId,kind:"track",chains:[[[48.76,9.21],[48.77,9.22]]]}];
  project.viewport={lat:48.76,lng:9.18,zoom:12};
  const store=await Pin2MapIndexedDBProjectStore.open();
  try{await store.saveProject(project);}finally{store.close();}
 });
}
async function inspect(page,selector){
 await page.locator(selector).evaluate(node=>{
  const r=node.getBoundingClientRect();
  const x=r.left+r.width/2,y=r.top+r.height/2;
  if(r.width<=0||r.height<=0||x<0||x>=innerWidth||y<0||y>=innerHeight||
    !node.contains(document.elementFromPoint(x,y)))throw Error("Control cannot be hit: "+node.outerHTML);
 });
}
(async()=>{
 for(const engine of [chromium,webkit]){
  const browser=await engine.launch({executablePath:engine===chromium?process.env.PIN2MAP_CHROMIUM_EXECUTABLE:undefined});
  try{
   for(const [width,height] of profiles){
    const touch=width<1200;
    const context=await browser.newContext({viewport:{width,height},hasTouch:touch,isMobile:width<500,
      ignoreHTTPSErrors:true,serviceWorkers:"block"});
    try{
     await context.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/,route=>{
      if(route.request().url().startsWith(base)||route.request().url().includes("leaflet@"))return route.continue();
      return route.abort();
     });
     const page=await context.newPage(),errors=[];
     page.on("pageerror",error=>errors.push(error.message));
     await page.addInitScript(()=>{
      window.searchEvents=[];
      for(const method of ["focus","blur"]){
       const original=HTMLElement.prototype[method];
       HTMLElement.prototype[method]=function(...args){
        if(this.id==="searchInput")window.searchEvents.push(["script."+method,document.activeElement?.id]);
        return original.apply(this,args);
       };
      }
      for(const event of ["pointerdown","touchstart","touchend","focus","blur","click","input"])
       document.addEventListener(event,e=>{
        if(e.target.id==="searchInput")window.searchEvents.push([event,document.activeElement?.id]);
       },true);
     });
     const ready=()=>page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
     const shot=name=>page.screenshot({path:output+"/"+engine.name()+"-"+width+"-"+name+".png"});
     await page.goto(base,{waitUntil:"domcontentloaded"});await ready();
     await seed(page);await page.reload({waitUntil:"domcontentloaded"});await ready();
     const input=page.locator("#searchInput");
     if(touch)await input.tap();else await input.click();
     const focused=await input.evaluate(node=>document.activeElement===node);
     if(!baseline){assert.equal(focused,true);await page.keyboard.type("Neckar");assert.equal(await input.inputValue(),"Neckar");}
     const events=await page.evaluate(()=>window.searchEvents);
     if(!baseline)assert.equal(events.some(([event])=>event.startsWith("script.")),false);
     fs.writeFileSync(output+"/"+engine.name()+"-"+width+"-focus.json",JSON.stringify({focused,events}));
     await shot("suche");
     if(!baseline){
      await page.locator(".guided-category").filter({hasText:"Tracks"}).click();
      const close=page.locator(".guided-category-close");
      assert.equal(await close.evaluate(node=>getComputedStyle(node).outlineStyle),"none");
      assert.equal(await page.locator(".guided-title").evaluate(node=>getComputedStyle(node).borderTopColor),"rgb(255, 255, 255)");
      await shot("suchkategorie");
      await close.click();
      const trackCategory=page.locator(".guided-category").filter({hasText:"Tracks"});
      await trackCategory.focus();
      await trackCategory.press("Enter");
      assert.equal(await close.evaluate(node=>document.activeElement===node&&getComputedStyle(node).outlineWidth==="2px"),true);
      await close.press("Escape");
     }
     await page.keyboard.press("Escape");
     await page.locator("#settingsButton").click();await shot("eigenschaften");
     if(!baseline){
      for(const [id,title] of [["General","Allgemein"],["Interface","Oberfläche"],["Gps","Live-GPS"],
       ["Routing","Routing"],["Tags","Schlagwörter"],["Obsidian","Obsidian"],["Services","Dienste"]]){
       const tab="#settings"+id+"Tab";
       await page.locator(tab).scrollIntoViewIfNeeded();
       await inspect(page,tab);
       await page.locator(tab).click();
       assert.equal(await page.locator("#settingsTitle").textContent(),title);
       if(id==="General"){
        assert.match(await page.locator("#settingsProjectStats").innerText(),/Tracks\s+1/);
        assert.equal(await page.locator("#settingsProjectName").inputValue(),"");
       }
       if(id==="Routing")assert.deepEqual(await page.locator("[data-route-time-factor]").evaluateAll(
        nodes=>nodes.map(node=>node.value)),["100","130","95"]);
       await shot(id);
       await page.locator("#settingsBack").click();
      }
     }
     await page.locator('#settingsPanel [data-close="settingsPanel"]').click();
     await page.locator("#layersButton").click();
     await shot("ebenen");
     if(!baseline){
      const privateLayer=page.locator('#layersList [data-item-id="private"]');
      const tracks=privateLayer.getByRole("button",{name:"Tracks: 1",exact:true});
      const waters=privateLayer.getByRole("button",{name:"Gewässer: 2",exact:true});
      await tracks.click();
      assert.equal(await tracks.getAttribute("aria-pressed"),"false");
      assert.equal(await waters.getAttribute("aria-pressed"),"true");
      await privateLayer.locator(".layer-eye").click();
      await privateLayer.locator(".layer-eye").click();
      assert.equal(await tracks.getAttribute("aria-pressed"),"false");
      await page.locator("#layersUnite").click();await shot("ebenen-merge");
      await page.locator("#layersCloseBottom").click();
      await privateLayer.getByRole("button",{name:"Ebene bearbeiten"}).click();
      assert.equal(await page.locator("#layerEditor .layer-palette-dot").count(),9);
      await shot("ebene-bearbeiten");
      await page.locator("#layerEditor").getByRole("button",{name:"Abbrechen"}).click();
      if(!touch){
       const list=page.locator("#layersList");
       const row=list.locator('[data-item-id="off"]');
       const name=await row.locator(".favorite-name").boundingBox(),before=await row.boundingBox();
       const order=()=>list.locator(".list-dialog-row").evaluateAll(rows=>rows.map(item=>item.dataset.itemId));
       const start=await order();
       const x=name.x+name.width/2,y=name.y+name.height/2;
       await page.mouse.move(x,y);await page.mouse.down();
       await page.waitForTimeout(600);
       assert.equal(await list.locator(".layer-dragging").count(),0);
       await page.waitForFunction(()=>document.querySelector("#layersList .layer-dragging"));
       assert.equal(await row.locator(".layer-eye path").getAttribute("d"),"M4 6h16M4 12h16M4 18h16");
       const held=await row.boundingBox(),placeholder=await list.locator(".layer-drag-placeholder").boundingBox();
       assert.ok(Math.abs(held.y-before.y)<=2,JSON.stringify({before,held}));
       assert.equal(placeholder.height,held.height);
       await page.mouse.move(x,y-35,{steps:5});
       const moved=await row.boundingBox();
       assert.ok(Math.abs(moved.y-held.y+35)<=2,JSON.stringify({held,moved}));
       await shot("ebenen-ziehen");
       await page.keyboard.press("Escape");await page.mouse.up();
       assert.equal(await list.locator(".layer-dragging").count(),0);
       assert.deepEqual(await order(),start);
      }
     }
     assert.deepEqual(errors,[]);
     console.log(engine.name(),width,height,baseline?"Ausgangsstand":"Änderungsstand",focused);
    }finally{await context.close();}
   }
  }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
