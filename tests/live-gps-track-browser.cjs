"use strict";
const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_ROUTING_URL||"http://127.0.0.1:8765/";
(async()=>{
 for(const engine of [chromium,webkit])for(const viewport of [{width:320,height:568},{width:667,height:375}]){
  const browser=await engine.launch(engine===chromium?{args:["--ignore-certificate-errors"]}:{});
  try{
   const page=await browser.newPage({viewport,ignoreHTTPSErrors:true,serviceWorkers:"block"});
   page.on("pageerror",error=>console.error(error));
   await page.addInitScript(()=>{
    navigator.geolocation.watchPosition=success=>{window.trackFix=success;return 0;};
    navigator.geolocation.clearWatch=()=>{};
   });
   await page.goto(base,{waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
   const fix=(lng,seconds)=>page.evaluate(([longitude,offset])=>window.trackFix({
    coords:{latitude:48.78,longitude,accuracy:6},timestamp:Date.now()+offset*1000
   }),[lng,seconds]);
   await page.locator("#settingsButton").click();
   await page.locator("#settingsRoutingTab").click();
   const option=page.getByRole("checkbox",{name:"Zurückgelegte Strecke anzeigen"});
   assert.equal(await option.isChecked(),false);
   await option.check();
   await page.locator("#settingsButton").click();
   await page.locator("#liveGpsButton").click();
   await fix(9.18,0);await fix(9.181,10);await fix(9.182,80);await fix(9.183,90);
   await page.locator("#liveGpsButton").click();
   const overlay=page.locator('#map path[stroke="#1764bf" i][stroke-width="4"]');
   assert.equal(await overlay.count(),3);
   assert.equal(await page.locator('#map path[stroke="#fff"][stroke-dasharray="8 6"]').count(),1);
   const target=await overlay.first().evaluate(path=>{
    const point=path.getPointAtLength(path.getTotalLength()/2);
    return new DOMPoint(point.x,point.y).matrixTransform(path.getScreenCTM()).toJSON();
   });
   assert.equal(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.tagName,target),"path",JSON.stringify(target));
   await page.mouse.click(target.x,target.y);
   const actions=page.locator(".live-track-popup").last();
   await actions.getByRole("button",{name:"Speichern",exact:true}).waitFor();
   const title=actions.locator("strong");
   assert.equal(await title.evaluate(node=>{
    const box=node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
   }),true);
   assert.equal(await actions.locator("button").evaluateAll(buttons=>buttons.every(button=>{
    const box=button.getBoundingClientRect();
    return [box.left+6,box.right-6].every(x=>button.contains(document.elementFromPoint(x,box.top+box.height/2)));
   })),true);
   await actions.getByRole("button",{name:"Speichern",exact:true}).click();
   const editor=page.getByRole("dialog",{name:"Track bearbeiten"});
   await editor.waitFor();
   await editor.getByRole("button",{name:"Abbrechen",exact:true}).click();
   await actions.waitFor({state:"detached"});
   assert.equal(await overlay.count(),3);
   await page.mouse.click(target.x,target.y);
   await page.locator(".live-track-popup").last().getByRole("button",{name:"Speichern",exact:true}).click();
   await editor.locator("#geometryName").fill("GPS-Abnahmetest");
   await editor.getByRole("button",{name:"Track speichern"}).click();
   await editor.waitFor({state:"hidden"});
   const tracks=await page.evaluate(async()=>{
    const store=await window.Pin2MapIndexedDBProjectStore.open();
    try{return (await store.loadProject()).rivers;}finally{store.close();}
   });
   assert.equal(tracks.length,1);
   assert.equal(tracks[0].kind,"track");
   assert.equal(tracks[0].name,"GPS-Abnahmetest");
   assert.deepEqual(tracks[0].trackGaps,[1]);
   await page.reload({waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
   await page.locator('.project-track-symbol[aria-label="GPS-Abnahmetest"]').waitFor();
   assert.equal(await page.locator("#map path.project-track-path").count(),3);
   console.log(engine.name(),"simulated GPS, interrupted track, draft cancellation, saving and reload");
  }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
