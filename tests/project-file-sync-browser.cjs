"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const path=require("node:path");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8784/";
const baseline=process.env.PIN2MAP_FILE_BASELINE;
const artifacts=process.env.PIN2MAP_VISUAL_ARTIFACTS;
const markdownNote="## Reise\n\n**Wichtig** und *kursiv*\n\n---\n\n![extern](https://example.org/karte.png)";
const sizes=[[320,568],[667,375],[390,844],[768,1024],[1280,800]];
const ready=page=>page.locator('html[data-pin2map-ready="true"]').waitFor({state:"attached"});

// A fresh WebKit document asks Pages for over 200 modules in one burst.
// Space real requests across the isolated test contexts, including the three
// replicas. Keep every response, status, assertion and retry on the live site.
let nextAsset=Promise.resolve();
async function pacePages(context,engine){
  if(engine!=="webkit"||baseline||!base.startsWith("https:"))return;
  await context.route(url=>url.href.startsWith(base),async route=>{
    const type=route.request().resourceType();
    if(type==="script"||type==="stylesheet"){
      const turn=nextAsset;
      nextAsset=turn.then(()=>new Promise(resolve=>setTimeout(resolve,16)));
      await turn;
    }
    await route.fallback();
  });
}

async function openReleaseScreen(page,engine,size){
  const errors=[],throttled=[];
  page.on("pageerror",error=>errors.push(error.message));
  page.on("requestfailed",request=>{
    if(request.url().startsWith(base))errors.push([request.url(),request.failure()?.errorText]);
  });
  page.on("response",response=>{
    if(!response.url().startsWith(base)||response.status()<400)return;
    errors.push([response.url(),response.status()]);
    if(response.status()===429&&["script","stylesheet"].includes(response.request().resourceType()))
      throttled.push(response.headers()["retry-after"]);
  });
  const open=async()=>{
    await page.goto(base,{waitUntil:"domcontentloaded"});
    await ready(page);
  };
  try{await open();}
  catch(error){
    if(throttled.length){
      const header=throttled.find(Boolean);
      const requested=Number(header);
      const delay=Number.isFinite(requested)?requested*1000:Date.parse(header)-Date.now();
      const wait=Math.max(30000,delay||45000);
      if(wait<=60000){
        console.log("Retry after published file-sync asset HTTP 429",engine,size.join("x"),wait);
        await new Promise(resolve=>setTimeout(resolve,wait));
        await page.goto("about:blank");
        try{await open();return;}
        catch(retryError){error=retryError;}
      }
    }
    const startup=await page.evaluate(()=>({
      ready:document.documentElement.dataset.pin2mapReady,
      leaflet:typeof window.L,notice:document.querySelector("#notice")?.textContent
    })).catch(()=>null);
    console.error("File sync startup",JSON.stringify({engine,size,url:page.url(),startup,errors}));
    throw error;
  }
}

async function shot(page,engine,size,name){
  if(!artifacts)return;
  const dir=path.join(artifacts,"file-sync",engine,size.join("x"));
  await fs.mkdir(dir,{recursive:true});
  await page.screenshot({path:path.join(dir,name+".png"),animations:"disabled"});
}
async function screen(browser,engine,size){
  const [width,height]=size;
  const context=await browser.newContext({viewport:{width,height},hasTouch:width<1000,isMobile:width<500,serviceWorkers:"block"});
  try{
    const blockExternal=()=>context.route(/^https?:\/\//,route=>{
      const url=route.request().url();
      return url.startsWith(base)||baseline&&url.startsWith(baseline)||url.startsWith("https://unpkg.com/leaflet@")
        ?route.continue():route.abort();
    });
    const published=base.startsWith("https:")&&!baseline;
    if(!published)await blockExternal();
    else await pacePages(context,engine);
    const page=await context.newPage();
    let reference;
    if(baseline){
      await page.goto(baseline);await ready(page);
      reference=await page.locator("#transferButton").boundingBox();
      await shot(page,engine,size,"v534-Kartenbuttons");
    }
    if(published){
      // Apply the external-resource filter after the hosted shell loads.
      await openReleaseScreen(page,engine,size);
      await blockExternal();
    }else{
      await page.goto(base);await ready(page);
    }
    const importButton=page.locator("#transferButton"),exportButton=page.locator("#transferExportButton");
    const a=await importButton.boundingBox(),b=await exportButton.boundingBox();
    if(reference)assert.deepEqual([a.width,a.height],[reference.width,reference.height]);
    assert.equal(a.width,b.width);assert.equal(a.height,b.height);
    assert.equal((a.x+b.x+b.width)/2,width/2);
    assert.equal(b.x-(a.x+a.width),a.width);
    for(const locator of [page.getByRole("button",{name:"Alle sichtbaren Pins anzeigen"}),page.locator("#favoritesButton")]){
      const other=await locator.boundingBox();
      assert.equal(a.y,other.y);assert.equal(b.y,other.y);
    }
    assert.equal(await importButton.getAttribute("data-pin-icon"),"square-arrow-right-enter");
    assert.equal(await exportButton.getAttribute("data-pin-icon"),"download");
    assert.ok(b.y+b.height<height);
    for(const button of [importButton,exportButton]){
      const info=await button.evaluate(element=>{
        const r=element.getBoundingClientRect(),css=getComputedStyle(element);
        return {size:r.width,bg:css.backgroundColor,radius:css.borderRadius,
          hit:element.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
      });
      assert.equal(info.bg,"rgb(39, 131, 72)");assert.equal(info.radius,"50%");assert.ok(info.hit);
    }
    for(const selector of ["#settingsButton","#refreshButton",".pin-zoom-buttons","#map .leaflet-control-attribution"]){
      const other=await page.locator(selector).first().boundingBox();
      if(other){
        const overlap=(a,b)=>a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height;
        assert.ok(!overlap(a,other)&&!overlap(b,other),JSON.stringify({size,selector,a,b,other}));
      }
    }
    await shot(page,engine,size,"v535-Kartenbuttons");
    // All supported profiles use the real launcher path, including the expanded hit region.
    const action=width<1000?page.touchscreen.tap.bind(page.touchscreen):page.mouse.click.bind(page.mouse);
    await action(a.x-1,a.y+a.height/2);
    assert.equal(await page.locator("#transferTitleText").textContent(),"Importieren");
    await page.locator("#transferClose").click();
    await action(b.x-1,b.y+b.height/2);
    assert.equal(await page.locator("#transferTitleText").textContent(),"Exportieren");
    const paths=locator=>locator.evaluate(el=>el.querySelector("svg").innerHTML);
    assert.equal(await paths(exportButton),await paths(page.locator("#transferTitleIcon")));
    await page.locator("#transferClose").click();

    const input=page.locator("#searchInput"),clear=page.locator("#searchClear");
    await input.click();
    await page.keyboard.type("Stuttgart");
    const focusedBox=await input.boundingBox();
    assert.equal(await input.inputValue(),"Stuttgart");
    assert.deepEqual(await input.evaluate(el=>{
      const css=getComputedStyle(el);
      return [el===document.activeElement,css.outlineStyle,css.caretColor];
    }),[true,"none","rgb(23, 100, 191)"]);
    await shot(page,engine,size,"v535-Suchfeld-Fokus");
    await input.blur();
    assert.deepEqual(await input.boundingBox(),focusedBox);
    assert.equal(await input.evaluate(el=>getComputedStyle(el).outlineStyle),"none");
    await shot(page,engine,size,"v535-Suchfeld-ohne-Fokus");
    await clear.click();
    assert.equal(await input.inputValue(),"");

    await page.locator("#settingsButton").click();await page.locator("#settingsGeneralTab").click();
    const remove=page.getByRole("button",{name:"Projekt löschen",exact:true});
    await remove.scrollIntoViewIfNeeded();
    assert.equal(await remove.getAttribute("class").then(s=>s.includes("settings-delete")),true);
    assert.equal(await remove.locator("svg").count(),1);
    await shot(page,engine,size,"v534-Projekt-loeschen");
    console.log("File sync layout",engine,size.join("x"),JSON.stringify({a,b}));
  }finally{await context.close();}
}

async function database(page){
  return page.evaluate(async()=>{
    const store=await Pin2MapIndexedDBProjectStore.open();
    try{return await store.loadProject();}finally{store.close();}
  });
}
async function loadFile(page,bytes){
  await page.locator("#transferButton").click();
  await page.locator("#transferFileInput").setInputFiles({name:"Reise.pin2map",mimeType:"application/json",buffer:bytes});
}
async function replace(page){
  await page.locator("#transferReplace").click();
  await page.locator("#transferReplaceProceed").click();
  await page.locator("#transferPanel").waitFor({state:"hidden"});
}
async function saveFile(page){
  await page.locator("#transferExportButton").click();
  const hold=page.waitForEvent("download");
  await page.locator("#transferExportName").fill("Reise");
  await page.locator("#transferExport").click();
  const file=await hold;
  return fs.readFile(await file.path());
}
async function workflow(browser,engine){
  const contexts=await Promise.all([0,1,2].map(()=>browser.newContext({viewport:{width:920,height:820},acceptDownloads:true,
    serviceWorkers:"block"})));
  try{
    for(const context of contexts)await context.route(/^https?:\/\//,route=>{
      const url=route.request().url();
      return url.startsWith(base)||url.startsWith("https://unpkg.com/leaflet@")?route.continue():route.abort();
    });
    for(const context of contexts)await pacePages(context,engine);
    const [mac,ipad,phone]=await Promise.all(contexts.map(context=>context.newPage()));
    await Promise.all([mac,ipad,phone].map(async page=>{await page.goto(base);await ready(page);}));
    await mac.evaluate(async note=>{
      const store=await Pin2MapIndexedDBProjectStore.open(),p=Pin2MapProjectModel.defaultProject();
      p.projectName="Reise";
      p.layers.push({id:"empty",name:"Leer",visible:true,color:"#2277aa"});
      p.pins.push({id:"p",name:"Alt",lat:p.viewport.lat,lng:p.viewport.lng,layerId:"private",note});
      p.activeRouting={plan:{startId:"p",targetId:null,waypointIds:[],order:"fixed",profile:"fast",avoidTolls:false},
        mode:"transit",timeProfile:"standard",activeProfiles:{bicycle:"everyday",pedestrian:"normal"}};
      await store.saveProject(p);store.close();
    },markdownNote);
    await mac.reload();await ready(mac);
    const first=await saveFile(mac);
    const doc=JSON.parse(first);
    assert.equal(doc.version,2);
    assert.equal(doc.project.pins[0].note,markdownNote);
    assert.equal(doc.project.activeRouting?.plan.startId,"p");
    assert.ok(doc.project.layers.some(l=>l.id==="empty"));
    for(const page of [ipad,phone]){
      await loadFile(page,first);
      await page.locator("#transferConfirm").waitFor();
      await replace(page);
    }
    await ipad.locator(".pin-marker").first().click();
    await ipad.locator("#pinNotes .note-original-markdown").click();
    const note=ipad.locator("#pinNoteEditorText");
    await note.waitFor();
    assert.equal(await note.locator("strong").textContent(),"Wichtig");
    await ipad.locator("#pinNoteEditorDone").click();
    assert.equal((await database(ipad)).pins[0].note,markdownNote);
    await ipad.locator("#pinName").fill("Neuer Name");await ipad.locator("#pinName").press("Tab");
    await ipad.locator("#closePin").click();
    const updated=await saveFile(ipad);
    assert.equal(JSON.parse(updated).project.pins[0].name,"Neuer Name");
    await loadFile(phone,updated);
    await phone.locator("#transferPanel").waitFor({state:"hidden"});
    assert.equal((await database(phone)).pins[0].name,"Neuer Name");
    assert.equal((await database(phone)).pins[0].note,markdownNote);
    await loadFile(phone,first);
    await phone.locator("#transferPanel").waitFor({state:"hidden"});
    assert.equal((await database(phone)).pins[0].name,"Neuer Name");
    await phone.locator(".pin-marker").first().click();
    await phone.locator("#deletePin").click();
    await phone.locator('#deleteDialog button[value="confirm"]').click();
    const deleted=await saveFile(phone);
    await loadFile(mac,deleted);
    await mac.locator("#transferPanel").waitFor({state:"hidden"});
    assert.equal((await database(mac)).pins.length,0);
    await loadFile(mac,updated);
    await mac.locator("#transferPanel").waitFor({state:"hidden"});
    assert.equal((await database(mac)).pins.length,0);
    const oldID=(await database(mac)).fileSync.projectId;
    await mac.locator("#settingsButton").click();await mac.locator("#settingsGeneralTab").click();
    mac.once("dialog",dialog=>dialog.accept());
    const reload=mac.waitForEvent("framenavigated",{predicate:frame=>frame===mac.mainFrame()});
    await mac.locator("#settingsDeleteProject").click();
    await reload;await ready(mac);
    assert.notEqual((await database(mac)).fileSync.projectId,oldID);
    assert.equal((await database(mac)).pins.length,0);
    assert.deepEqual((await database(mac)).fileSync.tombstones,{});
    await loadFile(mac,updated);await replace(mac);
    assert.equal((await database(mac)).pins[0].name,"Neuer Name");
    // An intervening write from a separate revision owner rejects the entire file transaction.
    await mac.evaluate(async()=>{
      const other=await Pin2MapIndexedDBProjectStore.open();
      const p=await other.loadProject();
      p.projectName="Anderer Tab";
      await other.saveProject(p);other.close();
    });
    await loadFile(mac,deleted);
    await mac.waitForFunction(()=>document.querySelector("#transferFeedback").textContent.includes("revision conflict"));
    const conflict=await database(mac);
    assert.equal(conflict.projectName,"Anderer Tab");assert.equal(conflict.pins[0].name,"Neuer Name");
    console.log("File sync interaction",engine,"three replicas, repeated import, tombstone, local delete, restore, revision guard");
  }finally{await Promise.all(contexts.map(context=>context.close()));}
}
async function offline(browser){
  const context=await browser.newContext({acceptDownloads:true});
  try{
    const page=await context.newPage();
    await page.goto(base,{waitUntil:"domcontentloaded"});await ready(page);
    await page.waitForFunction(()=>navigator.serviceWorker.controller?.state==="activated",null,{timeout:45000});
    await page.evaluate(async note=>{
      const store=await Pin2MapIndexedDBProjectStore.open(),p=await store.loadProject()||Pin2MapProjectModel.defaultProject();
      p.pins.push({id:"offline-note",name:"Offline",lat:p.viewport.lat,lng:p.viewport.lng,layerId:"private",note});
      await store.saveProject(p);store.close();
    },markdownNote);
    await page.reload({waitUntil:"domcontentloaded"});await ready(page);
    const bytes=await saveFile(page);
    await context.setOffline(true);
    await page.reload({waitUntil:"domcontentloaded"});await ready(page);
    await page.locator(".pin-marker").first().click();
    await page.locator("#pinNotes").getByRole("heading",{name:"Reise",exact:true}).click();
    const editor=page.locator("#pinNoteEditorText");
    await editor.waitFor();
    assert.equal(await editor.locator("strong").textContent(),"Wichtig");
    await editor.press("Control+a");
    await page.keyboard.insertText("Offline bearbeiteter Text");
    if(await editor.locator("h2").count())await page.locator('#pinMobileNoteEditor [data-format="heading"]').click();
    await editor.press("Control+a");
    await page.locator('#pinMobileNoteEditor [data-format="strong"]').click();
    assert.equal(await editor.locator("strong").textContent(),"Offline bearbeiteter Text");
    await page.locator("#pinNoteEditorDone").click();
    await page.locator("#closePin").click();
    const expected="**Offline bearbeiteter Text**";
    let written;
    for(let attempt=0;attempt<80;attempt++){
      written=(await database(page)).pins[0]?.note;
      if(written===expected)break;
      await page.waitForTimeout(80);
    }
    assert.equal(written,expected);
    await page.reload({waitUntil:"domcontentloaded"});await ready(page);
    await loadFile(page,bytes);
    await page.locator("#transferPanel").waitFor({state:"hidden"});
    const restored=JSON.parse(await saveFile(page)).project;
    assert.equal(restored.pins[0].note,expected);
    assert.equal(restored.fileSync.projectId,JSON.parse(bytes).project.fileSync.projectId);
    console.log("File sync offline worker import, Markdown editing, export and restart Chromium");
  }finally{await context.close();}
}
(async()=>{
  for(const kind of [chromium,webkit]){
    const browser=await kind.launch();
    try{
      for(const size of sizes)await screen(browser,kind.name(),size);
      await workflow(browser,kind.name());
      if(kind===chromium)await offline(browser);
    }finally{await browser.close();}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
