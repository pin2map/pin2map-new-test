"use strict";
const assert=require("node:assert/strict");
const path=require("node:path");
const fs=require("node:fs");
const { chromium,webkit }=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
const fixtures=path.join(__dirname,"fixtures/gpx-naming");
const expected={
 "Provence/PV_Tour_1.gpx":["PV_Tour_1"],"Provence/PV_Tour_2.gpx":["PV_Tour_2"],
 "Provence/Etappen/PV_Tour_3.gpx":["PV_Tour_3"],"Wanderung Bodensee.GPX":["Wanderung Bodensee"],
 "Küste & See_2.1.GpX":["Küste & See_2.1"],"Flusstal.gpx":["Flusstal"],
 "Rundfahrt.gpx":["Rundfahrt – West","Rundfahrt – Ost"],
 "Alpenrunde.gpx":["Alpenrunde – 1","Alpenrunde – 2","Alpenrunde – 3"],
 "Etappen.gpx":["Etappen – 1","Etappen – 2"],"Anfahrt.gpx":["Anfahrt"],
 "Varianten.gpx":["Varianten – Nord","Varianten – Süd"],"Nur Wegpunkte.gpx":["Quelle","Brücke"]
};
const paths=Object.keys(expected);
const baseline=process.env.PIN2MAP_GPX_BASELINE==="1";
(async()=>{
 for(const type of [chromium,webkit]){
  const browser=await type.launch(type===chromium?{args:["--ignore-certificate-errors"]}:{});
  try{
   for(const [width,height] of [[320,568],[390,844],[768,1024],[1280,800]]){
    const page=await browser.newPage({viewport:{width,height},ignoreHTTPSErrors:true,serviceWorkers:"block"});
    try{
     await page.goto(base,{waitUntil:"domcontentloaded"});
     await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
     const panel=page.locator("#transferPanel"),obsidian=page.locator("#transferOpenObsidian");
     const open=async()=>{
      await page.locator("#transferButton").click();
     };
     const close=()=>page.locator("#transferClose").click();
     const save=async(vault,folder)=>{
      await page.locator("#settingsButton").click();
      await page.locator("#settingsObsidianTab").click();
      await page.locator("#obsidianVault").fill(vault);
      await page.locator("#obsidianFolder").fill(folder);
      await page.locator("#settingsButton").click();
     };
     const capture=async name=>{
      if(process.env.PIN2MAP_GPX_ARTIFACTS)await panel.screenshot({path:path.join(
       process.env.PIN2MAP_GPX_ARTIFACTS,type.name()+"-"+width+"-"+name+".png")});
     };
     const state=async hasVault=>{
      await open();
      if(!baseline){
       assert.equal(await obsidian.isVisible(),hasVault);
       const buttons=page.locator("#transferImportOptions button:visible");
       const actions=["pin2map / GPX","GPX-Ordner","Offline-Karten"];
       if(hasVault)actions.push("Obsidian-Notiz");
       assert.deepEqual(await buttons.allInnerTexts(),actions);
       await page.mouse.move(1,1);
       const navigation=await buttons.evaluateAll(nodes=>nodes.map(node=>{
        const style=getComputedStyle(node);
        const rect=node.getBoundingClientRect();
        return {background:style.backgroundColor,radius:style.borderRadius,height:node.offsetHeight,
         hit:node.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2))};
       }));
       assert.deepEqual(navigation.map(item=>item.background),
        Array(actions.length).fill("rgb(237, 243, 250)"));
       assert.ok(navigation.every(item=>item.radius==="8px"&&item.height>=42&&item.hit));
      }
      const bounds=await panel.boundingBox();
      assert.ok(bounds.y>=0&&bounds.y+bounds.height<=height);
      await capture(hasVault?"vault":"ohne-vault");
      await close();
      return bounds.height;
     };
     const compact=await state(false);
     await save("Reisen","");
     const expanded=await state(true);
     if(!baseline)assert.ok(expanded>compact);
     await save("Reisen","Unterordner");
     await state(true);
     await save("   ","Unterordner");
     assert.equal(await state(false),compact);
     if(width===1280){
      const samples=Object.keys(expected).map(name=>[name,fs.readFileSync(path.join(fixtures,name),"utf8")]);
      const parsed=await page.evaluate(samples=>samples.map(([file,xml])=>{
       const {project}=window.Pin2MapProjectTransfer.gpxRead(xml,DOMParser,{filename:file.split("/").at(-1)});
       return [...project.rivers,...project.pins].map(object=>object.name);
      }),samples);
      if(baseline){console.log(type.name(),"v521 PV:",JSON.stringify(parsed.slice(0,3)));continue;}
      assert.deepEqual(parsed,paths.map(name=>expected[name]));
      const read=()=>page.evaluate(async()=>{
       const store=await window.Pin2MapIndexedDBProjectStore.open();
       try{return await store.loadProject();}finally{store.close();}
      });
      const testImport=async(relative,folder=null)=>{
       const before=await read();
       await open();
       await page.locator(folder?"#transferFolderInput":"#transferFileInput").setInputFiles(
        folder?path.join(fixtures,folder):relative.map(name=>path.join(fixtures,name)));
       await page.locator("#transferConfirm").waitFor();
       if(folder)assert.equal(await page.locator("#transferFileInfo").textContent(),folder==="."?"gpx-naming":folder);
       await page.locator("#transferAdd").click();await panel.waitFor({state:"hidden"});
       const after=await read();
       const added=after.rivers.slice(before?.rivers?.length||0).concat(after.pins.slice(before?.pins?.length||0));
       assert.deepEqual(added.map(object=>object.name).sort(),relative.flatMap(name=>expected[name]).sort());
       assert.equal(new Set(added.map(object=>object.layerId)).size,1);
       if(folder&&folder!==".")assert.equal(after.layers.find(layer=>layer.id===added[0].layerId).name,folder);
      };
      for(const name of paths)await testImport([name]);
      await testImport(paths.slice(0,3));
      await testImport(paths.slice(0,3),"Provence");
      await testImport(paths);
      await testImport(paths,".");
      await page.reload({waitUntil:"domcontentloaded"});
      const project=await read();
      const track=project.rivers.find(item=>item.name==="Flusstal");
      assert.equal(track.chains.length,2);
      assert.equal(track.waypoints.length,1);
      const exported=await page.evaluate(track=>{
       const transfer=window.Pin2MapProjectTransfer;
       const project=window.Pin2MapProjectModel.defaultProject();
       project.rivers=[{...track,layerId:"private"}];
       return transfer.gpxRead(transfer.encodeGpx(project)).project.rivers[0];
      },track);
      assert.deepEqual(exported.waypoints,track.waypoints);
      assert.equal(project.rivers.filter(track=>track.name==="PV_Tour_1").length,5);
     }
    }finally{await page.close();}
   }
   console.log(type.name(),"GPX names, import modes and live vault settings");
  }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
