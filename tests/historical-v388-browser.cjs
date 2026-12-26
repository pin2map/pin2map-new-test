"use strict";

const assert=require("node:assert/strict");
const { chromium,webkit }=require("playwright");

const base=new URL(process.env.PIN2MAP_PAGES_URL);
const historical=new URL("historical/v388/",base);
const preview=new URL("preview/",base);
const archiveVersion="pin2map-historical-v388";
const commit="09a8df3a1bd78104e8796fa8487003db2531409c";

async function open(page,url,version){
 await page.goto(url.href,{waitUntil:"domcontentloaded"});
 await page.waitForFunction(()=>window.L&&document.querySelector("#map.leaflet-container"));
 await page.waitForFunction(path=>navigator.serviceWorker.controller&&
  new URL(navigator.serviceWorker.controller.scriptURL).pathname===path,
  new URL("sw.js",url).pathname,{timeout:60000});
 const state=await page.evaluate(async()=>{
  const registration=await navigator.serviceWorker.getRegistration();
  const workerVersion=await new Promise((resolve,reject)=>{
   const channel=new MessageChannel();
   const timer=setTimeout(()=>reject(new Error("GET_VERSION timed out")),5000);
   channel.port1.onmessage=event=>{clearTimeout(timer);channel.port1.close();resolve(event.data.version);};
   navigator.serviceWorker.controller.postMessage({type:"GET_VERSION"},[channel.port2]);
  });
  const store=await window.Pin2MapIndexedDBProjectStore.open();
  try{return {version:workerVersion,scope:registration.scope,database:store.db.name,
   pins:(await store.loadProject())?.pins||[]};}
  finally{store.close();}
 });
 assert.equal(state.scope,url.href);
 if(version)assert.equal(state.version,version);
 return state;
}

async function makePin(page,{adopt=false}={}){
 const map=await page.locator("#map").boundingBox();
 await page.mouse.click(map.x+map.width*.4,map.y+map.height*.58);
 await page.locator('#mapActionChooser button[aria-label="Pin setzen"]').click();
 if(adopt){
  await page.locator(".p2m-temporary-pin").click();
  await page.locator("#plateAreaConfirm .plate-area-yes").click();
 }
 await page.locator(".pin-marker").first().waitFor();
 await page.waitForFunction(async()=>{
  const store=await window.Pin2MapIndexedDBProjectStore.open();
  try{return (await store.loadProject())?.pins.length===1;}finally{store.close();}
 });
}

function emulateStandaloneIpad(page){
 return page.addInitScript(()=>{
    Object.defineProperty(navigator,"standalone",{value:true});
    Object.defineProperty(navigator,"platform",{value:"MacIntel"});
    Object.defineProperty(navigator,"maxTouchPoints",{value:5});
    const media=window.matchMedia.bind(window);
    window.matchMedia=query=>query==="(max-width: 700px), (pointer: coarse)"
     ?{matches:true}:media(query);
   });
}

async function run(browserType,name){
 const browser=await browserType.launch({headless:true});
 const context=await browser.newContext({viewport:{width:820,height:980},
  ignoreHTTPSErrors:process.env.PIN2MAP_IGNORE_HTTPS_ERRORS==="1"});
 try{
  const stable=await context.newPage();
  await stable.goto(base.href,{waitUntil:"domcontentloaded"});
  if(base.protocol==="http:")await stable.evaluate(()=>navigator.serviceWorker.register("./sw.js"));
  await stable.waitForFunction(path=>navigator.serviceWorker.controller&&
   new URL(navigator.serviceWorker.controller.scriptURL).pathname===path,
   new URL("sw.js",base).pathname,{timeout:60000});

  const archivePage=await context.newPage();
  const archive=await open(archivePage,historical,archiveVersion);
  assert.equal(archive.database,archiveVersion+"-db-v1");
  assert.equal(await archivePage.locator('meta[name="pin2map-historical-commit"]').getAttribute("content"),commit);
  assert.equal(archive.pins.length,0);
  const manifestUrl=new URL("manifest.webmanifest",historical);
  const manifest=await archivePage.evaluate(url=>fetch(url).then(response=>response.json()),manifestUrl.href);
  assert.equal(new URL(manifest.start_url,manifestUrl).href,historical.href);
  assert.equal(new URL(manifest.scope,manifestUrl).href,historical.href);
  assert.equal(manifest.id,undefined,"Default install identity must follow the historical start URL");
  assert.equal(await stable.evaluate(async path=>{
   const names=await caches.keys();
   for(const name of names.filter(name=>name.startsWith("pin2map-new-"))){
    const cache=await caches.open(name);
    if((await cache.keys()).some(request=>new URL(request.url).pathname.startsWith(path)))return false;
   }
   return true;
  },historical.pathname),true,"Stable worker must not cache the historical app shell");

  const devPage=await context.newPage();
  const initialDev=await open(devPage,preview);
  assert.match(initialDev.version,/^pin2map-preview-v\d+$/);
  assert.equal(initialDev.database,"pin2map-new-preview-v1");
  assert.equal(initialDev.pins.length,0);
  await makePin(archivePage);
  assert.equal((await open(devPage,preview,initialDev.version)).pins.length,0);
  await makePin(devPage,{adopt:Number(initialDev.version.split("-v").at(-1))>=491});

  if(initialDev.version==="pin2map-preview-v403"){
   const comparison=new URL("ipad-note/",base);
   const comparisonPage=await context.newPage();
   await emulateStandaloneIpad(comparisonPage);
   const state=await open(comparisonPage,comparison,"pin2map-ipad-note-v403");
   assert.equal(state.database,"pin2map-ipad-note-db-v1");
   assert.equal(state.pins.length,0);
   const appleStatus='meta[name="apple-mobile-web-app-status-bar-style"]';
   assert.equal(await comparisonPage.locator(appleStatus).count(),0);
   assert.equal(await devPage.locator(appleStatus).count(),0);
   for(const name of ["viewport","theme-color"]){
    const tag='meta[name="'+name+'"]';
    assert.equal(await comparisonPage.locator(tag).getAttribute("content"),
     await devPage.locator(tag).getAttribute("content"));
   }
   await makePin(comparisonPage);
   await comparisonPage.locator(".pin-marker").first().click();
   assert.equal(await comparisonPage.locator("#pinMobileNoteEditor").count(),0);
   for(const note of ["Vergleich A","Vergleich B"]){
    await comparisonPage.locator("#pinNotes").focus();
    const editor=comparisonPage.locator("body > #pinMobileNoteEditor");
    await editor.waitFor();
    assert.equal(await editor.evaluate(node=>node.classList.contains("is-desktop")),false);
    await editor.locator("textarea").fill(note);
    await editor.locator("#pinNoteEditorDone").click();
    await editor.waitFor({state:"detached"});
    assert.equal(await comparisonPage.locator("#pinNotes").inputValue(),note);
   }
   await comparisonPage.close();
   console.log(`PASS ${name}: isolated iPad comparison and note editor round trip`);

   const stripedContext=await browser.newContext({viewport:{width:820,height:980},
    isMobile:true,hasTouch:true,ignoreHTTPSErrors:process.env.PIN2MAP_IGNORE_HTTPS_ERRORS==="1"});
   const stripedPage=await stripedContext.newPage();
   await emulateStandaloneIpad(stripedPage);
   const striped=await open(stripedPage,new URL("ipad-map/",base),"pin2map-ipad-map-v403-direct");
   assert.equal(striped.database,"pin2map-ipad-map-db-v1");
   assert.equal(striped.pins.length,0);
   assert.match(await stripedPage.locator("#map").evaluate(node=>getComputedStyle(node).backgroundImage),
    /^repeating-linear-gradient/);
   assert.equal(await stripedPage.locator(".leaflet-tile-pane").evaluate(node=>getComputedStyle(node).visibility),"hidden");
   assert.equal(await devPage.locator(".leaflet-tile-pane").evaluate(node=>getComputedStyle(node).visibility),"visible");
   await makePin(stripedPage);
   await stripedPage.locator(".pin-marker").first().click();
   const pinNotes=stripedPage.locator("#pinNotes");
   await pinNotes.evaluate(node=>{
    node.addEventListener("focus",()=>{node.dataset.probeFocused="true";});
   });
   await pinNotes.tap();
   assert.equal(await pinNotes.getAttribute("data-probe-focused"),null);
   const note=stripedPage.locator("#app #pinMobileNoteEditor");
   await note.waitFor();
   assert.equal(await note.locator("#pinNoteEditorText").evaluate(node=>node===document.activeElement),true);
   await note.locator("#pinNoteEditorText").fill("Streifentest");
   await note.locator("#pinNoteEditorDone").click();
   await note.waitFor({state:"hidden"});
   assert.equal(await stripedPage.locator("#pinNotes").textContent(),"Streifentest");
   await stripedPage.locator("#closePin").click();
   await stripedPage.locator("#ipadProbeMenu").click();
   const searchMenu=stripedPage.locator("#searchTypeMenu");
   await searchMenu.waitFor({state:"visible"});
   assert.equal(await stripedPage.locator("#searchInput").evaluate(node=>node===document.activeElement),false);
   await stripedPage.reload();
   await stripedPage.locator("#ipadProbeFocus").click();
   assert.equal(await stripedPage.locator("#searchInput").evaluate(node=>node===document.activeElement),true);
   await searchMenu.waitFor({state:"hidden"});
   await stripedContext.close();
   console.log(`PASS ${name}: striped basemap, pin, note editor, and isolated worker`);
  }

  const edge = new URL("ipad-edge/",base);
  const edgePage = await context.newPage();
  await edgePage.goto(edge.href);
  await edgePage.waitForFunction(path=>navigator.serviceWorker.controller &&
    new URL(navigator.serviceWorker.controller.scriptURL).pathname===path,
    new URL("sw.js",edge).pathname,{timeout:60000});
  for(const [mode,overflow] of [["new","clip"],["legacy","hidden"]]){
   assert.equal(await edgePage.locator("html").getAttribute("data-mode"),mode);
   assert.equal(await edgePage.locator("#frame").evaluate(node=>getComputedStyle(node).overflowY),overflow);
   await edgePage.locator("#entry").fill("Test");
   await edgePage.locator("#done").click();
   assert.equal(await edgePage.locator("#entry").evaluate(node=>node===document.activeElement),false);
   await edgePage.locator("#top").click();
   assert.equal(await edgePage.locator("#top").evaluate(node=>node===document.activeElement),true);
   await edgePage.locator("#switch").click();
   await edgePage.waitForURL(mode==="new"?new URL("?frame=legacy",edge).href:edge.href);
  }
  await edgePage.close();

  const exampleKey="pin2map-favorites-search-v1";
  for(const [page,value] of [[archivePage,"archive"],[devPage,"preview"]]){
   await page.evaluate(({key,value})=>{
    const Store=window.Pin2MapIndexedDBProjectStore;
    new window.Pin2MapAppStorage({
     scope:Store.cacheScope,pathname:location.pathname,getStorage:()=>localStorage
    }).writePreference(key,value);
   },{key:exampleKey,value});
  }
  // The pages can run in separate WebKit processes. Wait for storage
  // propagation while requiring both real, distinct scoped values.
  await archivePage.waitForFunction(({key,arch,dev})=>
   localStorage.getItem(key+":"+arch)==="archive"&&localStorage.getItem(key+":"+dev)==="preview",
   {key:exampleKey,arch:historical.pathname,dev:preview.pathname},{timeout:5000});

  const reopened=await open(archivePage,historical,archiveVersion);
  assert.equal(reopened.pins.length,1);
  assert.notEqual(reopened.pins[0].id,(await open(devPage,preview,initialDev.version)).pins[0].id);
  await archivePage.evaluate(async version=>{
   const names=await caches.keys();
   if(!names.includes(version)||!names.some(name=>/^pin2map-preview-v\d+$/.test(name)))
    throw new Error("Missing isolated offline shells");
   await caches.open(version+"-viewed-osm-tiles-v1");
   await caches.open("pin2map-preview-viewed-osm-tiles-v1");
   await new Promise((resolve,reject)=>{
    const channel=new MessageChannel();
    const timer=setTimeout(()=>reject(new Error("Tile reset timed out")),5000);
    channel.port1.onmessage=event=>{clearTimeout(timer);channel.port1.close();event.data.ok?resolve():reject(new Error("Tile reset failed"));};
    navigator.serviceWorker.controller.postMessage({type:"RESET_VIEWED_TILES"},[channel.port2]);
   });
   const after=await caches.keys();
   if(after.includes(version+"-viewed-osm-tiles-v1")||!after.includes("pin2map-preview-viewed-osm-tiles-v1"))
    throw new Error("Tile reset touched the wrong namespace");
  },archiveVersion);

  // Playwright WebKit's offline emulation rejects the whole navigation
  // before the worker gets a fetch event. Inspect both cached shells in both
  // engines, and exercise an actual offline reload in Chromium.
  for(const [page,url,version] of [[archivePage,historical,archiveVersion],[devPage,preview,initialDev.version]]){
   const assets=await page.evaluate(async version=>{
    const cache=await caches.open(version);
    return Promise.all(["./index.html","./app.js","./styles.css"].map(async path=>{
     const response=await cache.match(new URL(path,location.href));
     return !!response&&response.ok;
    }));
   },version);
   assert.deepEqual(assets,[true,true,true],"Offline shell must contain the scoped app");
  }
  if(browserType===chromium){
   await context.setOffline(true);
   for(const [page,url,version] of [[archivePage,historical,archiveVersion],[devPage,preview,initialDev.version]]){
    assert.equal((await open(page,url,version)).pins.length,1);
    const input=page.locator("#searchInput");
    await input.click();
    if(page===devPage){
     await page.getByRole("region",{name:"Geführte Suche"}).waitFor();
     await input.fill("Testort");
     await page.getByRole("button",{name:"Geografische Suche",exact:true}).waitFor();
    }else{
     await page.locator('#searchTypeMenu button[data-search-type="pin"]').waitFor();
    }
   }
  }
  console.log(`PASS ${name}: historical commit, worker scopes, independent pins/preferences/caches, tile reset and both cached shells`+
   (browserType===chromium?", with offline reloads":""));
 }finally{await browser.close();}
}

(async()=>{
 for(const [type,name] of [[chromium,"Chromium"],[webkit,"WebKit"]])await run(type,name);
})().catch(error=>{console.error(error);process.exitCode=1;});
