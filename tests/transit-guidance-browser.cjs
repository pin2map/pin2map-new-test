"use strict";
const assert=require("node:assert/strict");
const {mkdirSync}=require("node:fs");
const path=require("node:path");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_ROUTING_URL||"http://127.0.0.1:8765/";
const artifacts=process.env.PIN2MAP_GUIDANCE_ARTIFACTS;
const sizes={small:{width:320,height:568},phone:{width:375,height:667},large:{width:430,height:932},
 tablet:{width:768,height:1024},desktop:{width:980,height:820},landscape:{width:667,height:375}};
const cases={
 R01:[25],R02:[44],R03:[49],R04:[80], "R04-320":[80,"small"],R05:[95],
 R06a:[175],R06b:[184],R07:[188],R08:[44,"phone","reached"],R08b:[44,"phone","early"],
 R09:[80,"phone","missed"],R09b:[95,"phone","late"],R10:[44,"phone","compare"],
 R11:[80,"phone","leg"],R12:[80,"phone","all"],R13a:[80,"phone","earlier"],R13b:[80,"phone","later"],
 R14:[80,"desktop"]
};
async function captureGuidance(page,engine){
 await page.evaluate(()=>{
  const doc=document,get=id=>doc.getElementById(id);
  get("carRoutePanel").classList.remove("hidden");
  get("routeToggleHolder").classList.remove("hidden");
  get("carRoutePanel").classList.add("transit-route-active","transit-following");
  const anchor=new Date(2026,11,23,13,0).getTime(),at=min=>anchor+min*60000;
  const place=(name,track)=>({name,track});
  const stops=[place("Start"),place("Schottstraße"),place("Feuerbach Bahnhof"),place("Stuttgart Hbf","5"),
   place("Stuttgart Hbf","12"),place("Mannheim Hbf"),place("Mannheim Hbf","3"),place("Mannheim-Rheinau","2"),place("Bahnhofstraße 12")];
  const legs=[
   ["WALK",42,49,null,null,450],["BUS",51,60,"Bus 43","Killesberg"],["LONG_DISTANCE",62,92,"RE 14","Stuttgart Hbf"],
   ["WALK",92,99],["LONG_DISTANCE",101,158,"ICE 612","Mannheim Hbf"],["WALK",158,167],
   ["SUBURBAN",169,182,"S 3","Germersheim"],["WALK",182,188,null,null,400]
  ].map(([mode,start,end,line,headsign,distanceMeters],index)=>({index,mode,start:at(start),end:at(end),line,headsign,
   from:stops[index],to:stops[index+1],distanceMeters,measured:Boolean(distanceMeters)}));
  const map=window.guidanceTestMap;
  const coordinates=[[9.13,48.76],[9.14,48.765],[9.145,48.775],[9.17,48.78],[9.175,48.785],
   [9.18,48.79],[9.195,48.792],[9.208,48.80],[9.215,48.806]];
  for(const [index,leg] of legs.entries()){
   const from=coordinates[index],to=coordinates[index+1];
   leg.from={...leg.from,lat:from[1],lon:from[0]};
   leg.to={...leg.to,lat:to[1],lon:to[0]};
   leg.geometry={type:"LineString",coordinates:[from,to]};
  }
  const renderer=new window.Pin2MapCarRouteMapView.CarRouteMapView({mapPort:map,onLineClick(){},
   showTransitLabels:()=>false,getLayout:()=>({map:get("map").getBoundingClientRect(),
    obstacles:[get("searchForm").getBoundingClientRect(),get("carRoutePanel").getBoundingClientRect()]})});
  renderer.render({mode:"transit",legs});
  const active={legs,start:legs[0].start,end:legs.at(-1).end};
  const real=Date.now;
  const ui=new window.Pin2MapTransitGuidanceView({document:doc,element:get,icons:window.Pin2MapIcons,
   transport:{WALK:["footprints","Fußweg"],BUS:["bus","Bus"],LONG_DISTANCE:["train-front","Zug"],SUBURBAN:["train-front","S-Bahn"]},
   onPlan(){},onHide(){},onFocus:(state,fit,mode)=>renderer.guide(state,fit,mode),
   onMap:mode=>renderer.fit(mode?.all?null:mode?.index??null),onEnd(){},onContinue(){},onDecide(){},onUndo(){}});
  window.renderReference=(minute,variant)=>{
   Date.now=()=>at(minute);
   const snapshot={transit:{active,continuing:false}};
   ui.modal=null;ui.browse=null;ui.mapMode=null;ui.reached=null;ui.missed=null;ui.proposal=null;
   if(variant==="earlier")ui.browse=0;
   if(variant==="later")ui.browse=4;
   if(variant==="late")ui.missed=3;
   if(variant==="early")ui.reached={index:0,start:false,now:at(44)};
   if(variant==="leg")ui.mapMode={index:3};
   if(variant==="all")ui.mapMode={all:true};
   if(variant==="compare")snapshot.transit.proposal={branch:1,original:active,alternative:{...active,end:at(169)}};
   ui.visible(true);
   ui.update(snapshot);
   if(ui.mapMode){
    renderer.fit(ui.mapMode.all?null:ui.mapMode.index);
    map.showLivePosition({lat:48.78,lng:9.17,accuracy:25});
   }else{map.showLivePosition(null);renderer.fit();}
   if(variant==="reached"||variant==="missed")ui.openCorrection(variant,variant==="reached"?0:3);
  };
  window.restoreReferenceClock=()=>{Date.now=real;};
 });
 const root=page.locator("#transitGuide");
 for(const [id,[minute,size="phone",variant]] of Object.entries(cases)){
  await page.setViewportSize(sizes[size]);
  await page.evaluate(state=>window.renderReference(...state),[minute,variant]);
  assert.ok(await root.isVisible(),id);
  const measured=await root.evaluate(node=>{
   const rect=node.getBoundingClientRect(),cards=[...node.querySelectorAll(".journey-card:not(.hidden)")];
   const clipped=cards.filter(card=>{
    const box=card.getBoundingClientRect();
    return box.bottom>rect.bottom+1||box.right>rect.right+1||box.left<rect.left-1;
   }).length;
   const buttons=[...node.querySelectorAll(".journey-icon")].filter(button=>button.getClientRects().length);
   return {count:cards.length,clipped,targets:buttons.map(button=>button.getBoundingClientRect().width)};
  });
  assert.equal(measured.clipped,0,JSON.stringify({id,measured}));
  assert.ok(measured.count<=3);
  assert.ok(measured.targets.every(width=>width>=44));
  if(id==="R14")assert.equal(measured.count,3);
  if(id==="R04-320"){
   assert.equal(measured.count,2);
   const launcher=await page.locator("#liveGpsButton").boundingBox();
   const picker=await page.locator("#basemapButton").boundingBox();
   const routing=await page.locator("#routePanelToggle").boundingBox();
   const guide=await root.boundingBox();
   assert.ok(picker.y+picker.height<=launcher.y&&launcher.y+launcher.height<=routing.y,
    JSON.stringify({picker,launcher,routing}));
   assert.ok(routing.y+routing.height<=guide.y,JSON.stringify({routing,guide}));
  }
  if(artifacts)await page.screenshot({path:path.join(artifacts,engine+"-"+id+".png")});
 }
 for(const size of ["large","tablet","landscape"]){
  await page.setViewportSize(sizes[size]);await page.evaluate(()=>window.renderReference(80));
  assert.equal(await root.evaluate(node=>node.scrollWidth<=node.clientWidth),true);
  if(size==="landscape"){
   const bounds=await root.boundingBox();
   const cards=await root.locator(".journey-card:visible").evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().toJSON()));
   assert.equal(cards.length,2);
   assert.ok(cards.every(card=>card.bottom<=bounds.y+bounds.height+1));
   assert.ok(Math.abs(cards[0].y-cards[1].y)<1);
   const launcher=await page.locator("#liveGpsButton").boundingBox();
   const layers=await page.locator("#mapObjectFilter").boundingBox();
   assert.ok(launcher.x+launcher.width<layers.x);
  }
  if(artifacts)await page.screenshot({path:path.join(artifacts,engine+"-"+size+".png")});
 }
 await page.setViewportSize(sizes.phone);await page.evaluate(()=>window.renderReference(80));
 const card=await root.locator(".journey-card.active").boundingBox();
 await page.mouse.move(card.x+18,card.y+60);
 await page.mouse.down();await page.mouse.move(card.x+18,card.y, {steps:5});await page.mouse.up();
 await root.getByRole("button",{name:"Aktuelle Etappe"}).waitFor();
 assert.equal(await root.locator(".journey-card").first().getAttribute("data-leg"),"3");
 await root.getByRole("button",{name:"Aktuelle Etappe"}).click();
 assert.equal(await root.locator(".journey-card").first().getAttribute("data-leg"),"2");
 await page.evaluate(()=>window.restoreReferenceClock());
}

async function liveGps(page,engine){
 await page.addInitScript(()=>{
  Object.defineProperty(window,"Pin2MapLeafletAdapter",{configurable:true,set(Adapter){
   const mount=Adapter.mount;
   Adapter.mount=function(...options){
    return window.guidanceTestMap=mount.apply(this,options);
   };
   Object.defineProperty(window,"Pin2MapLeafletAdapter",{value:Adapter,writable:true,configurable:true});
  }});
  const counts=window.gpsSimulation={watches:0,cleared:0,locks:0,releases:0};
  navigator.geolocation.watchPosition=success=>{counts.fix=success;return ++counts.watches;};
  navigator.geolocation.clearWatch=()=>{counts.cleared++;};
  Object.defineProperty(navigator,"wakeLock",{value:{request:async()=>{
   counts.locks++;return {addEventListener(){},release:async()=>{counts.releases++;}};
  }}});
 });
 await page.goto(base,{waitUntil:"domcontentloaded"});
 await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
 const gps=page.locator("#liveGpsButton");
 assert.equal(await gps.getAttribute("data-gps-mode"),"off");
 const color=()=>gps.evaluate(node=>getComputedStyle(node).backgroundColor);
 assert.equal(await color(),"rgb(255, 255, 255)");
 if(artifacts)await page.screenshot({path:path.join(artifacts,engine+"-GPS-aus.png")});
 await gps.click();
 assert.equal(await gps.getAttribute("data-gps-mode"),"follow");
 assert.equal(await color(),"rgb(23, 100, 191)");
 const initialViewport=await page.evaluate(()=>window.guidanceTestMap.getViewport());
 await page.evaluate(()=>window.gpsSimulation.fix({coords:{latitude:48.78,longitude:9.18,accuracy:20}}));
 assert.deepEqual(await page.evaluate(()=>window.guidanceTestMap.getPersistableViewport()),initialViewport);
 const point=page.locator('#map .leaflet-marker-pane path[fill="#1764bf"]');
 await point.waitFor();
 if(artifacts)await page.screenshot({path:path.join(artifacts,engine+"-GPS-folgt.png")});
 const canvas=await page.locator("#map").boundingBox(),x=canvas.width/2,y=canvas.height/3;
 await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+55,y+20,{steps:8});await page.mouse.up();
 assert.equal(await gps.getAttribute("data-gps-mode"),"free");
 assert.equal(await color(),"rgb(144, 202, 249)");
 if(artifacts)await page.screenshot({path:path.join(artifacts,engine+"-GPS-frei.png")});
 await point.waitFor();
 await gps.click();await gps.click();
 assert.equal(await gps.getAttribute("data-gps-mode"),"off");
 assert.equal(await point.count(),0);
 assert.deepEqual(await page.evaluate(()=>Object.fromEntries(Object.entries(window.gpsSimulation).filter(([,v])=>typeof v==="number"))),
  {watches:1,cleared:1,locks:1,releases:1});
}

(async()=>{
 if(artifacts)mkdirSync(artifacts,{recursive:true});
 for(const type of [chromium,webkit]){
  const browser=await type.launch(type===chromium?{args:["--ignore-certificate-errors"]}:{});
  try{
   const page=await browser.newPage({viewport:sizes.phone,ignoreHTTPSErrors:true,serviceWorkers:"block"});
   await liveGps(page,type.name());
   await captureGuidance(page,type.name());
   console.log(type.name(),"simulated GPS, wake lock, gestures and 19 guidance reference layouts");
  }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
