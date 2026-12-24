"use strict";
const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_ROUTING_URL||"http://127.0.0.1:8765/";
const point={x:100,y:460};
const gps={lat:48.7758,lng:9.1829};

async function check(engine){
 const browser=await engine.launch();
 try{
  const mobile=engine===webkit;
  const context=await browser.newContext({viewport:{width:390,height:844},
   isMobile:mobile,hasTouch:true,serviceWorkers:"block",
   ignoreHTTPSErrors:process.env.PIN2MAP_IGNORE_HTTPS_ERRORS==="1"});
  await context.addInitScript(coordinates=>{
   window.testGps={calls:0,denied:true};
   navigator.geolocation.getCurrentPosition=(resolve,reject)=>{
    window.testGps.calls++;
    if(window.testGps.denied)reject({code:1});
    else resolve({coords:{latitude:coordinates.lat,longitude:coordinates.lng}});
   };
  },gps);
  const page=await context.newPage(),requests=[],errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.route("https://nominatim.openstreetmap.org/reverse?*",route=>
   route.fulfill({json:{},headers:{"Access-Control-Allow-Origin":"*"}}));
  await page.route(/router\.project-osrm\.org\/route\/v1\/driving\//,entry=>{
   const coordinates=new URL(entry.request().url()).pathname.split("/").at(-1)
    .split(";").map(pair=>pair.split(",").map(Number));
   requests.push(coordinates);
   return entry.fulfill({json:{code:"Ok",routes:[{distance:2000,duration:400,
    geometry:{type:"LineString",coordinates}}]},headers:{"Access-Control-Allow-Origin":"*"}});
  });
  await page.goto(base,{waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
  const readPins=()=>page.evaluate(async()=>{
   const store=await window.Pin2MapIndexedDBProjectStore.open();
   try{return (await store.loadProject())?.pins||[];}finally{store.close();}
  });
  const chooser=page.locator("#mapActionChooser");
  const dialog=page.getByRole("dialog",{name:"Sofortnavigation nach:"});
  const location=dialog.getByRole("button",{name:"Aktueller Standort"});
  const search=dialog.getByRole("searchbox",{name:"Ziel-Pin suchen"});
  const choices=dialog.locator("#quickMapRoutePins button");
  const open=async(at=point)=>{
   if(mobile)await page.touchscreen.tap(at.x,at.y);
   else await page.mouse.click(at.x,at.y);
   await chooser.waitFor();
   assert.deepEqual(await chooser.getByRole("button").evaluateAll(buttons=>
    buttons.map(button=>button.getAttribute("aria-label"))),
    ["Gebiet suchen","Pin setzen","Sofortrouting","Richtungsflagge setzen"]);
   const [area,pin,route,flag]=await Promise.all((await chooser.getByRole("button").all())
    .map(button=>button.boundingBox()));
   assert.equal(route.y,flag.y);
   assert.equal(area.y,pin.y);
   assert.ok(area.y<route.y&&area.x<pin.x&&route.x<flag.x);
   assert.equal(route.x,area.x);
   await chooser.getByRole("button",{name:"Sofortrouting"}).click();
   await dialog.waitFor();
  };
  await open();
  assert.equal(await location.isHidden(),true);
  assert.equal(await choices.count(),0);
  if(mobile)await page.touchscreen.tap(4,4);
  else await page.mouse.click(4,4);
  assert.equal(await dialog.isVisible(),true);
  await dialog.getByRole("button",{name:"Sofortnavigation nach: schließen"}).click();
  await dialog.waitFor({state:"hidden"});
  assert.equal((await readPins()).length,0);
  assert.equal(requests.length,0);
  assert.equal(await chooser.isHidden(),true);

  await page.evaluate(()=>{window.testGps.denied=false;});
  await open();
  await location.waitFor();
  await dialog.getByRole("button",{name:"Sofortnavigation nach: schließen"}).click();
  assert.equal((await readPins()).length,0);
  await open();
  await location.click();
  await page.locator("#routeLegs .car-route-leg").first().waitFor();
  const saved=await readPins();
  assert.equal(saved.length,2);
  const target=saved.find(pin=>pin.name.startsWith("GPS - "));
  const start=saved.find(pin=>pin.id!==target.id);
  assert.deepEqual(requests[0],[[start.lng,start.lat],[target.lng,target.lat]]);
  assert.deepEqual([target.lat,target.lng],[gps.lat,gps.lng]);

  const end=page.getByRole("dialog",{name:"Sofortrouting abbrechen"});
  const openEnd=async()=>{
   await page.locator("#routeEnd").click();
   await end.waitFor();
   assert.equal(await end.getByRole("button",{name:"Nur Route löschen"}).evaluate(el=>getComputedStyle(el).borderRadius),"7px");
  };
  await openEnd();
  await page.mouse.click(4,4);
  assert.equal(await end.isVisible(),true);
  await end.getByRole("button",{name:"Schließen",exact:true}).click();
  await end.waitFor({state:"hidden"});
  assert.equal((await readPins()).length,2);
  assert.equal(await page.locator("#carRoutePanel").isVisible(),true);
  await openEnd();
  await end.getByRole("button",{name:"Nur Route löschen",exact:true}).click();
  await page.locator("#carRoutePanel").waitFor({state:"hidden"});
  assert.equal((await readPins()).length,2);

  await page.evaluate(async()=>{
   const store=await window.Pin2MapIndexedDBProjectStore.open();
   try{
    const project=await store.loadProject();
    for(let i=0;i<4;i++)project.pins.push({id:"test-destination-"+i,name:"Testziel "+i,
     createdAt:"2026-11-27T12:00:00Z",address:i===1?"Birkenweg":"",note:i===1?"Wanderparkplatz":"",layerId:"private",lat:55+i,lng:18+i});
    await store.saveProject(project);
   }finally{store.close();}
  });
  await page.reload({waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
  assert.equal((await readPins()).length,6);
  const freePoint=await page.evaluate(()=>{
   for(const y of [210,280,355,430,500]){
    for(const x of [95,160,235,295]){
     const hit=document.elementFromPoint(x,y);
     if(hit?.closest("#map")&&!hit.closest(".leaflet-control,.leaflet-marker-icon,.leaflet-popup,.leaflet-tooltip,.leaflet-interactive"))
      return {x,y};
    }
   }
   return null;
  });
  assert.ok(freePoint,"The persisted map still offers an unobstructed test point.");
  await open(freePoint);
  assert.equal(await location.isHidden(),true);
  assert.equal(await choices.count(),6);
  const listBox=await dialog.locator("#quickMapRoutePins").boundingBox();
  assert.equal(await choices.first().evaluate(el=>getComputedStyle(el).borderRadius),"7px");
  const fifth=await choices.nth(4).boundingBox();
  const sixth=await choices.nth(5).boundingBox();
  assert.ok(fifth.y+fifth.height<=listBox.y+listBox.height);
  assert.ok(sixth.y>=listBox.y+listBox.height);
  await search.fill("Birkenweg Wanderparkplatz");
  assert.equal(await choices.count(),1);
  assert.equal(await choices.first().textContent(),"Testziel 1");
  await search.fill("GPS");
  assert.equal(await choices.count(),1);
  assert.equal(await choices.first().textContent(),target.name);
  await choices.first().click();
  await page.locator("#routeLegs .car-route-leg").first().waitFor();
  assert.equal((await readPins()).length,7);
  assert.deepEqual(requests.at(-1).at(-1),[gps.lng,gps.lat]);
  const secondStart=(await readPins()).find(pin=>
   ![start.id,target.id].includes(pin.id)&&!pin.id.startsWith("test-destination-"));
  assert.ok(secondStart);
  await page.locator("#routeReverse").click();
  await page.locator("#routeLegs .car-route-leg").first().waitFor();
  assert.deepEqual(requests.at(-1),[[gps.lng,gps.lat],[secondStart.lng,secondStart.lat]]);
  await openEnd();
  await end.getByRole("button",{name:"Pin + Route löschen",exact:true}).click();
  await page.locator("#carRoutePanel").waitFor({state:"hidden"});
  let remaining=await readPins();
  for(let attempt=0;attempt<30&&remaining.some(pin=>pin.id===secondStart.id);attempt++){
   await page.waitForTimeout(50);
   remaining=await readPins();
  }
  assert.equal(remaining.length,6);
  assert.ok(!remaining.some(pin=>pin.id===secondStart.id));
  assert.ok(remaining.some(pin=>pin.id===target.id));
  assert.deepEqual(errors,[]);
  console.log("PASS quick map route "+engine.name(),"(cancel, no-GPS fallback, route direction and persisted pins)");
 }finally{await browser.close();}
}

(async()=>{for(const engine of [chromium,webkit])await check(engine);})()
 .catch(error=>{console.error(error);process.exitCode=1;});
