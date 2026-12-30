"use strict";

const assert=require("node:assert/strict");
const { chromium,webkit }=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";

async function check(browser,type){
 const ctx=await browser.newContext({viewport:{width:820,height:1180},isMobile:true,hasTouch:true,serviceWorkers:"block",
  ignoreHTTPSErrors:process.env.PIN2MAP_IGNORE_HTTPS_ERRORS==="1"});
 try{
  await ctx.addInitScript(()=>{
   Object.defineProperty(navigator,"platform",{value:"MacIntel"});
   Object.defineProperty(navigator,"maxTouchPoints",{value:5});
   Object.defineProperty(navigator,"standalone",{value:true});
  });
  const page=await ctx.newPage();
  const startupFailures=[];
  page.on("pageerror",error=>startupFailures.push(error.message));
  page.on("requestfailed",request=>{
   if(request.resourceType()==="script")startupFailures.push(request.url()+" "+request.failure()?.errorText);
  });
  const start=async url=>{
   await page.goto(url,{waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
  };
  try{await start(base);}
  catch(error){
   const state=await page.evaluate(()=>({
    url:location.href,leaflet:!!window.L,notice:document.querySelector("#notice")?.textContent,
    version:document.querySelector('meta[name="pin2map-preview-version"]')?.content
   }));
   console.error("iPad preview startup",type,JSON.stringify(state),startupFailures,error.message);
   if(!base.startsWith("https:"))throw error;
   // The Pages startup probe may hit a stale CDN response. Require the exact
   // same viewport and interaction assertions after one fresh navigation.
   const retryUrl=new URL(base);
   retryUrl.searchParams.set("__p2m_ipad_retry",String(Date.now()));
   await start(retryUrl.href);
  }
  const frame=page.locator("#app");
  assert.equal(await frame.evaluate(el=>el.style.getPropertyValue("--p2m-stable-frame-height")),"1180px");
  await page.touchscreen.tap(320,530);
  await page.locator('#mapActionChooser button[aria-label="Pin setzen"]').tap();
  await page.locator(".p2m-temporary-pin").tap();
  await page.locator("#plateAreaConfirm .plate-area-yes").tap();
  await page.locator(".pin-marker").first().tap();
  const inlineNote=page.locator("#pinNotes");
  assert.equal(await inlineNote.evaluate(node=>node.isContentEditable),false);
  await inlineNote.evaluate(node=>{
   node.addEventListener("focus",()=>{
    if(node.isContentEditable)node.dataset.receivedEditableFocus="true";
   });
  });
  await inlineNote.tap();
  const editor=page.locator("#pinMobileNoteEditor");
  await editor.waitFor();
  assert.equal(await inlineNote.getAttribute("data-received-editable-focus"),null);
  const externalNote=editor.locator("#pinNoteEditorText");
  assert.equal(await externalNote.evaluate(node=>node===document.activeElement),false);
  await externalNote.tap();
  assert.equal(await externalNote.evaluate(node=>node===document.activeElement),true);
  await externalNote.fill("iPad-Notiz");
  const setHeight=height=>page.evaluate(value=>{
   Object.defineProperty(visualViewport,"height",{configurable:true,value});
   visualViewport.dispatchEvent(new Event("resize"));
  },height);
  await setHeight(720);
  assert.equal((await editor.boundingBox()).height,720);
  assert.equal((await frame.boundingBox()).height,1180);
  await page.locator("#pinNoteEditorDone").tap();
  await editor.waitFor({state:"hidden"});
  assert.equal(await inlineNote.textContent(),"iPad-Notiz");

  await page.evaluate(()=>{
   const invalidate=L.Map.prototype.invalidateSize;
   window.mapRefreshes=0;
   L.Map.prototype.invalidateSize=function(...args){
    window.mapRefreshes++;
    return invalidate.apply(this,args);
   };
  });
  const refreshes=await page.evaluate(()=>window.mapRefreshes);
  await setHeight(730);
  assert.equal((await frame.boundingBox()).height,1180);
  assert.equal(await page.evaluate(()=>window.mapRefreshes),refreshes);
  await setHeight(1180);
  await page.waitForFunction(before=>window.mapRefreshes>before,refreshes);
  assert.equal((await page.locator("#map").boundingBox()).y,0);
  await page.locator("#closePin").tap();
  await page.locator("#transferButton").tap();
  const transfer=page.locator("#transferPanel");
  assert.equal(await transfer.evaluate(node=>node.matches(":modal")),false);
  assert.equal(await frame.evaluate(node=>node.inert),true);
  await page.touchscreen.tap(24,240);
  await transfer.waitFor({state:"hidden"});
  assert.equal(await frame.evaluate(node=>node.inert),false);
  await page.locator("#transferExportButton").tap();
  await transfer.waitFor({state:"visible"});
  assert.equal(await page.locator("#transferExportName").evaluate(node=>node===document.activeElement),true);
  await page.getByLabel("Pin-Notizen",{exact:true}).check();
  await page.locator("#transferExport").tap();
  const notes=page.locator("#pinNotesExport");
  await notes.waitFor();
  const checkNotesSurface=()=>notes.evaluate(node=>({
    modal:node.matches(":modal"),
    focused:node.contains(document.activeElement),
    locked:document.querySelector("#app").inert
  }));
  assert.deepEqual(await checkNotesSurface(),{modal:false,focused:false,locked:true});

  const exportText=notes.locator("textarea");
  await exportText.tap();
  assert.equal(await exportText.evaluate(node=>node===document.activeElement),true);
  await setHeight(720);
  const objectName=notes.locator(".notes-object-link");
  await objectName.tap();
  await notes.waitFor({state:"hidden"});
  await page.locator("#pinPanel").waitFor();
  assert.equal(await frame.evaluate(node=>node.inert),false);
  assert.equal(await notes.evaluate(node=>node.contains(document.activeElement)),false);
  await setHeight(1180);
  await inlineNote.tap();
  await editor.waitFor();
  assert.equal(await externalNote.getAttribute("contenteditable"),"true");
  assert.equal(await externalNote.evaluate(node=>node===document.activeElement),false);
  assert.equal(await editor.locator(".note-format-toolbar").isVisible(),true);
  await page.locator("#pinNoteEditorDone").tap();
  await editor.waitFor({state:"hidden"});
  await page.locator("#notesMapReturnButton").tap();
  await notes.waitFor();
  assert.deepEqual(await checkNotesSurface(),{modal:false,focused:false,locked:true});
  await notes.locator("#pinNotesExportDone").tap();
  await notes.waitFor({state:"hidden"});
  assert.equal(await frame.evaluate(node=>node.inert),false);
  assert.equal((await page.locator("#map").boundingBox()).y,0);
  console.log(`PASS ${type}: standalone iPad keyboard recovery and object-notes navigation without modal autofocus`);
 }finally{await ctx.close();}
}

(async()=>{
 for(const [engine,type] of [[chromium,"Chromium"],[webkit,"WebKit"]]){
  const browser=await engine.launch({headless:true});
  try{await check(browser,type);}finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
