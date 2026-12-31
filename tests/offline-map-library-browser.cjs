"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const path=require("node:path");
const {setup}=require("./offline-map-pilot-browser.cjs");

module.exports=async function libraryTest(browser,engine,base,folder){
  const context=await browser.newContext({viewport:{width:390,height:844}});
  try{
    const page=await context.newPage();
    await page.goto(base);
    await page.locator('html[data-pin2map-ready="true"]').waitFor({state:"attached"});
    const bytes=Buffer.from(await setup(page,{archiveOnly:true}),"base64");
    await page.locator("#transferButton").click();
    await page.locator("#transferOfflineImport").click();
    const library=page.locator("#offlineMapLibrary");
    const file=library.locator('input[type="file"]');
    await file.setInputFiles({name:"pilot.p2mmap",mimeType:"application/octet-stream",buffer:bytes});
    await library.getByText("2 Pakete",{exact:false}).waitFor();
    await library.getByRole("button",{name:"Alle auswählen"}).click();
    assert.equal(await library.locator(".offline-map-footer span").innerText(),"2 ausgewählt");
    const download=page.waitForEvent("download");
    await library.getByRole("button",{name:"Ausgewählte Karten exportieren"}).click();
    const saved=await download;
    assert.equal(saved.suggestedFilename(),"Offline-Karten.p2mmap");
    // IndexedDB returns key order. Preserve identity, metadata and every payload byte.
    const normalize=buffer=>{
      const end=12+buffer.readUInt32BE(8);
      const header=JSON.parse(buffer.subarray(12,end));
      header.manifests.sort((a,b)=>a.id.localeCompare(b.id));
      return [buffer.subarray(0,12),header,buffer.subarray(end)];
    };
    assert.deepEqual(normalize(await fs.readFile(await saved.path())),normalize(bytes));
    await page.evaluate(async()=>{
      const store=await Pin2MapOfflineMapLibrary.open();
      await store.rename("copy","Sehr lange Wanderung mit mehreren getrennten Abschnitten im Schönbuch");
      await store.reserve("test",["copy"]);
      store.close();
    });
    await library.getByRole("button",{name:"Schließen"}).click();
    await page.locator("#settingsButton").click();
    await page.locator("#settingsOfflineMaps").click();
    await library.getByText(/Sehr lange Wanderung/).waitFor();
    assert.ok(await library.getByRole("button",{name:"Ausgewählte Karten löschen"}).isDisabled());
    await library.getByRole("searchbox").fill("Schönbuch");
    assert.equal(await library.locator("li").count(),1);
    assert.equal(await library.locator(".offline-map-footer span").innerText(),"2 ausgewählt");
    for(const [width,height] of [[320,568],[375,844],[390,844],[1024,768],[1280,800]]){
      await page.setViewportSize({width,height});
      const boxes=await library.evaluate(el=>{
        const buttons=Array.from(el.querySelectorAll("footer button, header button, .offline-select, .settings-field"));
        const box=el.getBoundingClientRect();
        const footer=el.querySelector("footer").getBoundingClientRect();
        const list=el.querySelector("ul").getBoundingClientRect();
        return {fits:box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight&&
          list.bottom<=footer.top&&footer.bottom<=box.bottom&&el.scrollWidth<=el.clientWidth+1,
          hits:buttons.every(button=>{
            const r=button.getBoundingClientRect();
            return r.width>=42&&r.height>=42&&button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
          }),color:getComputedStyle(el.querySelector(".offline-map-row-title small")).color};
      });
      assert.deepEqual(boxes,{fits:true,hits:true,color:"rgb(64, 83, 100)"},engine+" "+width+" "+JSON.stringify(boxes));
      if(folder){
        await fs.mkdir(folder,{recursive:true});
        await page.screenshot({path:path.join(folder,engine+"-library-"+width+".png")});
      }
    }
    await page.evaluate(async()=>{
      const store=await Pin2MapOfflineMapLibrary.open();
      await store.release("test");
      await store.delete(["test","copy"]);
      store.close();
    });
    // WebKit's inspector offline flag also blocks file-backed Blob reads.
    // Deny page traffic and independently assert the absence of map requests.
    const network=[];
    await context.route("**/*",route=>{
      network.push(route.request().url());return route.abort();
    });
    if(engine==="chromium")await context.setOffline(true);
    await file.setInputFiles(await saved.path());
    await library.locator('p[role="status"]').waitFor({state:"hidden"});
    await page.waitForFunction(async()=>{
      const store=await Pin2MapOfflineMapLibrary.open();
      try{return (await store.list()).length===2;}finally{store.close();}
    });
    await library.getByRole("searchbox").fill("");
    await library.getByRole("button",{name:"Prüfkarte auf Karte anzeigen"}).first().waitFor();
    assert.equal(await library.locator("li").count(),2);
    assert.deepEqual(network.filter(url=>url.includes("openfreemap.org")),[]);
    console.log(engine,"OFM02 offline reimport, selection, reservation, 5 viewport checks passed");
  }finally{await context.close();}
};
