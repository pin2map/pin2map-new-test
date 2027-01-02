"use strict";
const pw=require("playwright"),assert=require("node:assert/strict");
const {setup,seed,ready}=require("./navigation-storage-browser.cjs");
(async()=>{
for(const engine of ["chromium","webkit"]){
 const browser=await pw[engine].launch({args:engine==="chromium"?["--enable-unsafe-swiftshader"]:[]});
 try{
 const p=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
 await p.route("https://**/*",route=>route.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#cabfa3" stroke="#73a677"/></svg>'}));
 const errors=[];await setup(p);p.on("pageerror",e=>errors.push(e.message));
 await p.goto(process.env.PIN2MAP_TEST_URL,{waitUntil:"domcontentloaded"});await ready(p);

 await seed(p);
 await p.evaluate(()=>{
   window.adapter=manager.map;window.map=adapter.map;
   map.setView([48.777,9.179],16,{animate:false});
   adapter.setNavigationBearing(1);window.turn=adapter.bearing;
   window.pos=L.latLng(48.7776,9.18);
   window.pin=L.marker(pos,{icon:L.divIcon({className:"test-pin",html:"PIN",iconSize:[40,30],iconAnchor:[20,15]})}).addTo(map);
   pin.bindPopup("Test",{autoPan:false});
   window.track=L.polyline([[48.777,9.179],pos]).addTo(map);
   window.xy=point=>turn.angle?turn.screen(map.latLngToContainerPoint(point)):map.latLngToContainerPoint(point);
   window.offset=()=>{const p=xy(pos),b=pin.getElement().getBoundingClientRect();return [p.x,p.y,b.x+b.width/2,b.y+b.height/2];};
 });
 for(const style of ["street","bright"]){
   if(style==="bright"){
    await p.locator("#basemapButton").click();await p.locator('[data-basemap="openfreemap-bright"]').click();
    await p.waitForFunction(()=>adapter.openFreeMap.current?.layer?.getMaplibreMap()?.loaded());
   }
   for(const [i,a] of [45,90,180,270,0,45,90,180,270,359,0].entries()){
    if(i===5)await p.evaluate(()=>{adapter.navigationViewport(true);map.setView([48.777,9.179],16.35,{animate:false});});
    if(i>=5)assert.equal(await p.evaluate(()=>map.getZoom()),16.35);
    const pt=await p.evaluate(a=>{map.closePopup();turn.set(a);return xy(pos);},a);
    await p.waitForTimeout(300);
    const [x,y,bx,by]=await p.evaluate(()=>offset());
    console.log(engine,style,a,[x,y,bx,by]);assert.ok(Math.hypot(x-bx,y-by)<2);
    const measured=await p.evaluate(()=>{
      const pos=adapter.unproject({x:84,y:501});
      const pt=map.mouseEventToLatLng({clientX:84,clientY:501});
      const a=adapter.project(pt);
      const canvas=adapter.openFreeMap?.current?.layer?.getMaplibreMap()?.getCanvas();
      const bounds=canvas?.getBoundingClientRect();
      return [map.distance(pos,pt),Math.hypot(a.x-84,a.y-501),
        !!document.querySelector(".leaflet-control-attribution")?.offsetHeight,
        !!document.querySelector(".leaflet-control-scale")?.offsetHeight,
        !bounds||bounds.width>=innerWidth-1&&bounds.height>=innerHeight-1];
    });
    assert.ok(measured[0]<.1&&measured[1]<2&&measured.slice(2).every(Boolean),JSON.stringify(measured));
    await p.mouse.click(x,y);
    await p.locator(".leaflet-popup").waitFor({timeout:3000});
    if(process.env.PIN2MAP_NAV_ARTIFACTS)await p.screenshot({path:process.env.PIN2MAP_NAV_ARTIFACTS+"/probe-"+engine+style+(i<5?"":"fraction-")+a+".png"});
    await p.evaluate(()=>map.closePopup());
   }
   await p.evaluate(()=>{turn.set(90);map.options.inertia=false;});
   const before=await p.evaluate(()=>offset());
   await p.mouse.move(110,410);await p.mouse.down();await p.mouse.move(162,434,{steps:10});await p.mouse.up();
   const after=await p.evaluate(()=>offset());console.log("drag",after[0]-before[0],after[1]-before[1]);assert.ok(Math.abs(after[0]-before[0]-52)<2&&Math.abs(after[1]-before[1]-24)<2);
   const delta=await p.evaluate(async()=>{
     const handler=map.touchZoom,zoom=map.getZoom(),origin=adapter.unproject([195,422]);
     const touch=d=>({touches:[{clientX:195-d,clientY:422},{clientX:195+d,clientY:422}],preventDefault(){}});
     handler._onTouchStart(touch(45));handler._onTouchMove(touch(90));
     await new Promise(resolve=>requestAnimationFrame(resolve));
     handler._onTouchEnd();
     await new Promise(resolve=>setTimeout(resolve,450));
     const p=adapter.project(origin);
     return [map.getZoom()-zoom,Math.hypot(p.x-195,p.y-422)];
   });
   console.log(engine,style,"pinch",delta);assert.equal(delta[0],1);assert.ok(delta[1]<2);
   await p.evaluate(()=>{turn.set(0);adapter.navigationViewport(false);map.setView([48.777,9.179],16,{animate:false});});
 }
 assert.deepEqual(errors,[]);
 }finally{await browser.close();}
}
})().catch(err=>{console.error(err);process.exitCode=1;});
