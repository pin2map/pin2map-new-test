"use strict";
const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL;
const defaults=["#0E5D1F","#1E90FF","#FF8C00","#008B8B","#FF0000","#000000","#8A2BE2","#FFD700","#002E7A"];
async function read(page,expected){
 for(let i=0;i<80;i++){
  const color=await page.evaluate(async()=>{
   const db=await Pin2MapIndexedDBProjectStore.open();
   try{return (await db.loadProject())?.layers.find(layer=>layer.id==="private")?.color;}
   finally{db.close();}
  });
  if(color===expected)return;
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 assert.fail("Privat color did not reach IndexedDB: "+expected);
}
(async()=>{
 for(const engine of [chromium,webkit]){
  const browser=await engine.launch();
  try{
   const page=await browser.newPage({ignoreHTTPSErrors:true,serviceWorkers:"block"});
   await page.goto(base);
   const open=async()=>{
    await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
    await page.locator("#settingsButton").click();
    await page.locator("#settingsInterfaceTab").click();
   };
   await open();
   const swatches=page.locator("#standardColorGrid .settings-color-swatch");
   const values=()=>swatches.evaluateAll(elements=>elements.map(button=>
    "#"+button.style.backgroundColor.match(/\d+/g).map(n=>Number(n).toString(16).padStart(2,"0")).join("").toUpperCase()));
   assert.deepEqual(await values(),defaults);
   await swatches.first().click();
   await page.getByLabel("HEX-Wert").fill("#123456");
   await page.getByRole("button",{name:"Farbe übernehmen"}).click();
   await read(page,"#123456");
   await page.reload();
   await open();
   assert.equal((await values())[0],"#123456");
   await page.getByRole("button",{name:"Farben zurücksetzen",exact:true}).click();
   assert.deepEqual(await values(),defaults);
   await read(page,"#0E5D1F");
   await page.reload();
   await open();
   assert.equal((await values())[0],"#0E5D1F");
   console.log(engine.name()+": defaults, Privat linkage, reload and reset passed");
  }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
