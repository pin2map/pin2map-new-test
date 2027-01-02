"use strict";
const assert=require("node:assert/strict");
const {setup,ready}=require("./navigation-storage-browser.cjs");
async function continuity(browser,engine){
 const p=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
 // Delay incoming raster images until after checking the outgoing layer.
 let hold;
 await p.route("https://**/*",async route=>{
   if(hold)await hold;
   await route.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#cabfa3" stroke="#73a677"/></svg>'});
 });
 await setup(p);
 await p.goto(process.env.PIN2MAP_TEST_URL,{waitUntil:"domcontentloaded"});await ready(p);
 await p.evaluate(()=>{
  window.adapter=manager.map;
  adapter.setView({center:{lat:48.777,lng:9.179},zoom:19},{animate:false});
  adapter.navigationViewport(true);
  window.visibleTiles=()=>[...document.querySelectorAll(".leaflet-tile-loaded")].filter(el=>{
   const r=el.getBoundingClientRect();
   return el.naturalWidth&&parseFloat(getComputedStyle(el).opacity)>.15&&r.left<196&&r.right>194&&r.top<423&&r.bottom>421;
  }).length;
 });
 await p.waitForFunction(()=>visibleTiles()&&!adapter.basemapLayer.isLoading());
 await p.waitForTimeout(350);
 let release;
 hold=new Promise(r=>{release=r;});
 try{
  const result=await p.evaluate(async()=>{
   const out=[];
   for(const [angle,z] of [[90,19],[60,18.96],[33,18.74],[0,18.69],[0,18.41],[0,18.2]]){
    adapter.setNavigationBearing(angle);
    adapter.followLivePosition({lat:48.777,lng:9.179},z,.5);
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    out.push([angle,adapter.getViewport().zoom,visibleTiles()]);
   }
   return out;
  });
  console.log(engine,JSON.stringify(result));
  assert.ok(result.every(row=>row[2]>0),"Rendered base vanished during automatic follow");
 }finally{release();hold=null;}
 await p.waitForFunction(()=>visibleTiles()&&!adapter.basemapLayer.isLoading());
 await p.evaluate(()=>adapter.navigationViewport(false));
}
(async()=>{
 for(const engine of ["chromium","webkit"]){
  const browser=await require("playwright")[engine].launch();
  try{await continuity(browser,engine);}
  catch(error){console.error(error);process.exitCode=1;}
  finally{await browser.close();}
 }
})();
