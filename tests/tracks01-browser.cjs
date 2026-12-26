"use strict";
const assert=require("node:assert/strict");
const {readFileSync,readdirSync}=require("node:fs");
const path=require("node:path");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_ROUTING_URL||"http://127.0.0.1:8765/";
const fixtures=path.join(__dirname,"fixtures","tracks01");
const inputs=readdirSync(fixtures).sort().map(file=>readFileSync(path.join(fixtures,file),"utf8"));
(async()=>{
 for(const type of [chromium,webkit]){
  const browser=await type.launch(type===chromium?{args:["--ignore-certificate-errors"]}:{});
  try{
   const page=await browser.newPage({viewport:{width:320,height:568},ignoreHTTPSErrors:true,serviceWorkers:"block"});
   page.on("pageerror",error=>console.error(error));
   await page.goto(base);
   await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
   const result=await page.evaluate(inputs=>{
    const transfer=window.Pin2MapProjectTransfer;
    const tracks=window.Pin2MapTrackGeometry;
    const projects=inputs.slice(0,6).map(xml=>transfer.gpxRead(xml).project);
    const track=projects[0].rivers[0],before=structuredClone(track);
    tracks.reverse(track);
    const exported=transfer.encodeGpx(projects[0]);
    const roundtrip=transfer.gpxRead(exported).project;
    tracks.reverse(track);
    const unchanged=JSON.stringify(track.chains)===JSON.stringify(before.chains)&&track.note===before.note;
    let rejected=false;try{transfer.gpxRead(inputs[6]);}catch{rejected=true;}
    return {projects,before,roundtrip,unchanged,rejected};
   },inputs);
   const [single,multi,pins,route,gap,round]=result.projects;
   assert.equal(single.pins.length,0);
   assert.equal(single.rivers[0].chains.length,2);
   assert.equal(single.rivers[0].waypoints[0].description,"Bank & Wegweiser <Nord>");
   assert.deepEqual(multi.rivers.map(track=>track.waypoints.map(point=>point.name)),[["Mitte","Gleichstand"],["Steg"]]);
   assert.equal(pins.pins.length,2);assert.equal(pins.rivers.length,0);
   assert.equal(route.rivers.length,1);assert.equal(route.rivers[0].waypoints.length,0);
   assert.equal(gap.rivers[1].waypoints[0].name,"In der Lücke");
   assert.equal(round.rivers[0].waypoints.length,1);
   assert.equal(result.roundtrip.rivers[0].chains.length,2);
   assert.deepEqual(result.roundtrip.rivers[0].waypoints,result.before.waypoints);
   assert.equal(result.roundtrip.rivers[0].trackSamples.flat().some(p=>p.time),false);
   assert.equal(result.unchanged,true);assert.equal(result.rejected,true);
   const load=async(track,viewport)=>{
    await page.evaluate(async({track,viewport})=>{
     const store=await window.Pin2MapIndexedDBProjectStore.open();
     const project=window.Pin2MapProjectModel.defaultProject();
     project.rivers.push(track);project.viewport=viewport;
     try{await store.saveProject(project);}finally{store.close();}
    },{track,viewport});
    await page.reload({waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
   };
   const capture=async(name)=>{
    if(!process.env.PIN2MAP_TRACK_ARTIFACTS)return;
    const {width,height}=page.viewportSize();
    await page.screenshot({path:path.join(process.env.PIN2MAP_TRACK_ARTIFACTS,
      type.name()+"-"+name+"-"+width+"x"+height+".png")});
   };
   const viewport={lat:52.014,lng:9.02,zoom:13};
   await load(single.rivers[0],viewport);
   const handle=page.locator(".project-track-symbol-route");
   await handle.waitFor();
   await capture("01-normal");
   const editor=page.getByRole("dialog",{name:"Track bearbeiten"});
   await handle.click();
   await editor.waitFor();
   assert.ok(await page.locator(".project-track-arrow").count());
   await capture("01-selected");
   const waypoint=page.locator(".project-track-waypoint-hit").first();
   await waypoint.click();
   const popup=page.locator(".leaflet-popup").filter({hasText:"Bank & Wegweiser <Nord>"});
   await popup.waitFor();
   await page.waitForFunction(()=>{
    const node=document.querySelector(".project-track-popup-pane .leaflet-popup-content");
    if(!node)return false;
    const rect=node.getBoundingClientRect();
    const box=node.closest(".leaflet-popup").getBoundingClientRect();
    return box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight&&
      getComputedStyle(node.closest(".leaflet-popup")).opacity==="1"&&
      node.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
   },null,{timeout:3500});
   await capture("03-waypoints");
   await popup.locator(".leaflet-popup-close-button").click();
   await popup.waitFor({state:"detached"});
   for(const [width,height] of [[320,568],[390,844],[667,375],[768,1024],[1024,768],[1280,800]]){
    await page.setViewportSize({width,height});
    await page.waitForFunction(()=>{
     const panel=document.querySelector("#geometryEditor").getBoundingClientRect();
     return panel.bottom<=innerHeight&&panel.right<=innerWidth;
    },null,{timeout:3500}).catch(async error=>{
     console.error(await editor.boundingBox(),page.viewportSize());
     throw error;
    });
    const buttons=editor.locator(".geometry-actions > button:visible");
    assert.equal(await buttons.count(),5);
    const edges=await buttons.evaluateAll(nodes=>nodes.map(node=>{
     const r=node.getBoundingClientRect();
     const hit=[.25,.5,.75].every(f=>node.contains(document.elementFromPoint(r.x+r.width*f,r.y+r.height/2)));
     return {left:r.left,right:r.right,hit};
    }));
    assert.ok(edges.every((box,i)=>box.hit&&box.left>=0&&box.right<=width&&(!i||box.left>=edges[i-1].right)),
      type.name()+" "+width+"×"+height+" "+JSON.stringify(edges));
    await capture("05-editor-waypoints");
   }
   await editor.getByRole("button",{name:"Track umkehren"}).click();
   assert.match(await editor.locator(".object-editor-notes-input").textContent(),/Aufstieg 20 m · Abstieg 50 m/);
   await page.setViewportSize({width:320,height:568});
   const noWaypoints={...single.rivers[0],waypoints:[]};
   await load(noWaypoints,viewport);
   await handle.click();
   await editor.waitFor();
   await capture("04-editor");
   await editor.getByRole("button",{name:"Track umkehren"}).click();
   await capture("04-reversed");
   const loop=round.rivers[0];
   const [lat,lng]=loop.chains[0][0];
   await load(loop,{lat,lng,zoom:12});
   await page.locator(".project-track-symbol-round").waitFor();
   await capture("02-loop");
   console.log(type.name(),"GPX fixtures, segment assignment, reversal, and round-trip");
  }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
