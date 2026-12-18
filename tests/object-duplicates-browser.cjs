"use strict";
const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";

async function readProject(page){
  return page.evaluate(async()=>{
    const store=await Pin2MapIndexedDBProjectStore.open();
    try{return await store.loadProject();}finally{store.close();}
  });
}

async function expectPinCount(page,count){
  const limit=Date.now()+5000;
  while(Date.now()<limit){
    const project=await readProject(page);
    if(project.pins.length===count)return project;
    await new Promise(resolve=>setTimeout(resolve,30));
  }
  throw new Error("Stored pin count never reached "+count);
}

(async()=>{
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch();
    try{
      const page=await browser.newPage({viewport:{width:820,height:1180},
        serviceWorkers:"block",ignoreHTTPSErrors:true});
      await page.goto(base,{waitUntil:"domcontentloaded"});
      await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
      await page.evaluate(async()=>{
        const project=Pin2MapProjectModel.defaultProject();
        project.viewport={lat:49,lng:8,zoom:15};
        project.layers[1].visible=false;
        project.pins=[{id:"old",layerId:"layer-1",name:"Verdeckte Messstelle",lat:49,lng:8,note:"Bestand"}];
        const store=await Pin2MapIndexedDBProjectStore.open();
        try{await store.saveProject(project);}finally{store.close();}
      });
      await page.reload({waitUntil:"domcontentloaded"});
      await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
      const map=await page.locator("#map").boundingBox();
      const center={x:map.x+map.width/2,y:map.y+map.height/2};
      const pins=page.locator("#map .pin-icon:not(.p2m-temporary-pin) .pin-marker");
      const prompt=page.locator("#objectDuplicateDialog");
      async function place(point,layerName){
        await page.mouse.click(point.x,point.y);
        await page.locator('#mapActionChooser button[aria-label="Pin setzen"]').click();
        assert.equal(await prompt.isVisible(),false,"No duplicate prompt during preview");
        await page.locator(".p2m-temporary-pin").click();
        await page.locator("#plateAreaConfirm").getByRole("button",{name:layerName,exact:true}).click();
      }
      assert.equal(await pins.count(),0);
      await place(center,"Privat");
      await prompt.waitFor();
      assert.equal(await pins.count(),1,"Hidden duplicate is revealed individually");
      const option=await prompt.locator("select option").textContent();
      const distance=option.match(/^Verdeckte Messstelle · Ebene 1 · ([\d,]+) m$/)?.[1];
      assert.ok(distance!==undefined&&Number(distance.replace(",","."))<=5,option);
      await prompt.getByRole("button",{name:"Abbrechen"}).click();
      assert.equal((await expectPinCount(page,1)).pins[0].note,"Bestand");
      await page.locator(".p2m-temporary-pin").click();
      await page.locator("#plateAreaConfirm").getByRole("button",{name:"Privat",exact:true}).click();
      await prompt.getByRole("button",{name:"Vorhandenes verwenden"}).click();
      await page.locator("#pinPanel").waitFor();
      assert.equal(await page.locator("#pinName").inputValue(),"Verdeckte Messstelle");
      const previous=await expectPinCount(page,1);
      assert.equal(previous.pins[0].layerId,"layer-1");
      assert.equal(previous.layers[1].visible,false);
      await page.locator("#closePin").click();
      await page.locator("#pinPanel").waitFor({state:"hidden"});
      await page.waitForTimeout(1000); // Keep the new map tap outside the dialog-dismissal guard.
      // A clearly distinct position on the same hidden layer remains visible.
      await place({x:center.x+160,y:center.y+100},"Ebene 1");
      assert.equal(await prompt.isVisible(),false);
      const project=await expectPinCount(page,2);
      assert.equal(project.pins[1].layerId,"layer-1");
      assert.equal(project.layers[1].visible,false);
      assert.equal(await pins.count(),2);
      await page.locator("#layersButton").click();
      await page.locator("#layersList .layer-eye").first().click();
      assert.equal(await pins.count(),0,"Layer visibility action clears selective reveals");
      await page.locator("#layersClose").click();
      await page.locator("#layersPanel").waitFor({state:"hidden"});
      await page.waitForTimeout(1000);
      await place(center,"Ebene 1");
      await prompt.getByRole("button",{name:"Trotzdem neu anlegen"}).click();
      assert.equal((await expectPinCount(page,3)).pins.length,3);
      console.log(engine.name(),"hidden duplicate, existing selection, hidden creation and reveal expiry passed");
    }finally{await browser.close();}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
