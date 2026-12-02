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
  await page.goto(base,{waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
  const frame=page.locator("#app");
  assert.equal(await frame.evaluate(el=>el.style.getPropertyValue("--p2m-stable-frame-height")),"1180px");
  await page.touchscreen.tap(320,530);
  await page.locator('#mapActionChooser button[aria-label="Pin setzen"]').tap();
  await page.locator(".pin-marker").first().tap();
  const inlineNote=page.locator("#pinNotes");
  await inlineNote.evaluate(node=>{
   node.addEventListener("focus",()=>{node.dataset.receivedFocus="true";});
  });
  await inlineNote.tap();
  const editor=page.locator("#pinMobileNoteEditor");
  await editor.waitFor();
  assert.equal(await inlineNote.getAttribute("data-received-focus"),null);
  const externalNote=editor.locator("textarea");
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
  assert.equal(await inlineNote.inputValue(),"iPad-Notiz");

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
  console.log(`PASS ${type}: standalone iPad map frame survives simulated keyboard close and refreshes on recovery`);
 }finally{await ctx.close();}
}

(async()=>{
 for(const [engine,type] of [[chromium,"Chromium"],[webkit,"WebKit"]]){
  const browser=await engine.launch({headless:true});
  try{await check(browser,type);}finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
