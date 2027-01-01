"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_ROUTING_URL||"http://127.0.0.1:8765/";
const files=["01-Tracks.gpx","02-Nur-Wegpunkte.gpx"].map(name=>
 fs.readFileSync(path.join(__dirname,"fixtures/track-colors",name),"utf8"));
(async()=>{
 let failures=0;
 for(const engine of [chromium,webkit]){
  const browser=await engine.launch(engine===chromium?{args:["--ignore-certificate-errors"]}:{});
  try{
   const page=await browser.newPage({viewport:{width:320,height:568},ignoreHTTPSErrors:true,serviceWorkers:"block"});
   await page.goto(base,{waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
   await page.evaluate(async files=>{
    const transfer=window.Pin2MapProjectTransfer;
    const project=transfer.gpxRead(files[0]).project;
    if(project.pins.length!==0||transfer.gpxRead(files[1]).project.pins.length!==2)throw Error("GPX object types");
    project.viewport={lat:52.003,lng:9.008,zoom:14};
    project.rivers[0].trackHandle=[52.002,9.014];
    const store=await window.Pin2MapIndexedDBProjectStore.open();
    try{await store.saveProject(project);}finally{store.close();}
   },files);
   await page.reload({waitUntil:"domcontentloaded"});
   await page.locator(".project-track-path").first().waitFor();
   const capture=async name=>{
    if(process.env.PIN2MAP_TRACK_ARTIFACTS)await page.screenshot({path:path.join(
      process.env.PIN2MAP_TRACK_ARTIFACTS,engine.name()+"-"+name+".png")});
   };
   await capture("map");
   const endpoint=(name,role)=>page.getByRole("button",{name:name+" · "+role,exact:true});
   const start=endpoint("Uferweg","Start");
   if(!await start.count()){
    failures++;
    console.error(engine.name(),"saved track is missing the new endpoint");
    continue;
   }
   const circle=await start.evaluate(el=>{
    const r=el.getBoundingClientRect(),s=getComputedStyle(el,"::before");
    return [r.width,s.width,s.borderColor,s.backgroundColor];
   });
   assert.deepEqual(circle,[26,"10px","rgb(255, 255, 255)","rgb(40, 157, 84)"]);
   assert.equal(await endpoint("Uferweg","Ziel").evaluate(el=>getComputedStyle(el,"::before").backgroundColor),"rgb(237, 52, 52)");
   assert.match(await endpoint("Runde","Start und Ziel").evaluate(el=>getComputedStyle(el,"::before").backgroundImage),
    /rgb\(40, 157, 84\).*rgb\(237, 52, 52\)/);
   assert.equal(await endpoint("Fast geschlossen","Start und Ziel").count(),1);
   await start.click({position:{x:4,y:13}});
   const editor=page.getByRole("dialog",{name:"Track bearbeiten"});
   await editor.waitFor();
   assert.equal(await editor.locator("#geometryName").inputValue(),"Uferweg");
   await capture("selection");
   assert.equal(await page.locator(".project-track-symbol,.project-track-arrow,.project-track-waypoint-hit").count(),0);
   const oldPosition=await start.boundingBox();
   await editor.getByRole("button",{name:"Track umkehren"}).click();
   const newPosition=await endpoint("Uferweg","Ziel").boundingBox();
   assert.deepEqual(newPosition,oldPosition);
   const [download]=await Promise.all([page.waitForEvent("download"),editor.getByRole("button",{name:"GPX herunterladen"}).click()]);
   const xml=fs.readFileSync(await download.path(),"utf8");
   assert.match(xml,/Bank am Ufer &amp; Brunnen/);
   assert.equal((xml.match(/<trkseg>/g)||[]).length,2);
   await capture("reverse");
   for(const [width,height] of [[390,844],[667,375],[768,1024],[1024,768],[1280,800]]){
    await page.setViewportSize({width,height});
    await page.waitForFunction(()=>{
     const box=document.querySelector("#geometryEditor").getBoundingClientRect();
     return box.bottom<=innerHeight&&box.right<=innerWidth;
    });
    const buttons=editor.locator(".geometry-actions > button:visible");
    assert.equal(await buttons.count(),6);
    assert.ok(await editor.getByRole("button",{name:"Navigation vorbereiten"}).isVisible());
    assert.ok(await buttons.evaluateAll(nodes=>nodes.every(el=>{
     const r=el.getBoundingClientRect();
     return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    })));
    await capture(width+"x"+height);
   }
   await editor.getByRole("button",{name:"Dialog schließen"}).click();
   await endpoint("Runde","Start und Ziel").click();
   assert.equal(await editor.locator("#geometryName").inputValue(),"Runde");
   await editor.getByRole("button",{name:"Dialog schließen"}).click();
   await endpoint("Uferweg","Ziel").click();
   assert.equal(await editor.locator("#geometryName").inputValue(),"Uferweg");
   await editor.getByRole("button",{name:"Dialog schließen"}).click();
   const linePoint=await page.locator(".project-track-path").first().evaluate(path=>{
    const point=path.getPointAtLength(path.getTotalLength()/2).matrixTransform(path.getScreenCTM());
    return [point.x,point.y];
   });
   await page.mouse.click(...linePoint);
   assert.equal(await editor.locator("#geometryName").inputValue(),"Uferweg");
   await editor.getByRole("button",{name:"Dialog schließen"}).click();
   const setZoom=async(label,levels)=>{
    for(const level of levels){
     await page.getByRole("button",{name:label,exact:true}).click();
     await page.waitForFunction(level=>document.querySelector(".pin-zoom-level").textContent===String(level),level,{timeout:4000});
    }
   };
   await setZoom("Vergrößern",[15,16,17]);
   await endpoint("Fast geschlossen","Start").waitFor();
   await endpoint("Fast geschlossen","Ziel").waitFor();
   assert.equal(await endpoint("Runde","Start und Ziel").count(),1);
   await setZoom("Verkleinern",[16,15,14]);
   await endpoint("Fast geschlossen","Start und Ziel").waitFor();
   console.log(engine.name(),"saved track end circles, hit target, roundtrip, reversal, GPX and editor layout");
  }finally{await browser.close();}
 }
 assert.equal(failures,0);
})().catch(error=>{console.error(error);process.exitCode=1;});
