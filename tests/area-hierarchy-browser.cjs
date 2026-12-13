"use strict";
const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");

const base=process.env.PIN2MAP_TEST_URL;
const start=["Deutschland","Baden-Württemberg","Stuttgart"];
const park={type:"relation",id:112,tags:{name:"Nationalpark",boundary:"national_park"}};
const county={type:"relation",id:113,tags:{name:"Landkreis",boundary:"administrative",admin_level:"6"}};
const district={type:"relation",id:114,tags:{name:"Regierungsbezirk",boundary:"administrative",admin_level:"5"}};
const duplicate={type:"relation",id:115,tags:{name:"Deutschland",boundary:"administrative",admin_level:"2"}};
const final=["Deutschland","Baden-Württemberg","Regierungsbezirk","Landkreis","Stuttgart","Nationalpark"];

function deferred(){
 let resolve;
 const promise=new Promise(done=>{resolve=done;});
 return {promise,resolve};
}

async function scenario(browser,{first,select=false,cancel=false}){
 const page=await browser.newPage({viewport:{width:980,height:850},ignoreHTTPSErrors:true,serviceWorkers:"block"});
 const pending=[deferred(),deferred()],requested=[deferred(),deferred()],settled=[deferred(),deferred()];
 const lookups=[],camera=[];
 try{
  await page.route(/nominatim\.openstreetmap\.org\/reverse/,route=>route.fulfill({json:{
   address:{city:"Stuttgart",state:"Baden-Württemberg",country:"Deutschland",country_code:"de"}
  }}));
  for(const [index,url,elements] of [
   [0,/ovp\.dresel\.systems\/api\/interpreter/,[park,county,duplicate]],
   [1,/overpass\.private\.coffee\/api\/interpreter/,[district,park]]
  ]){
   await page.route(url,async route=>{
    requested[index].resolve();
    await pending[index].promise;
    await route.fulfill({json:{elements}}).catch(()=>{});
    settled[index].resolve();
   });
  }
  await page.route(/nominatim\.openstreetmap\.org\/lookup/,route=>{
   lookups.push(new URL(route.request().url()).searchParams.get("osm_ids"));
   return route.fulfill({json:[{osm_type:"relation",osm_id:112,name:"Nationalpark",type:"national_park",
    geojson:{type:"Polygon",coordinates:[[[6,47],[11,47],[11,51],[6,51],[6,47]]]}}]});
  });
  await page.goto(base,{waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
  // Exercise an overflowing real list independently of runner viewport decor.
  await page.addStyleTag({content:"#searchResults .results-items{max-height:152px}"});
  await page.evaluate(()=>{
   window.testHierarchyCamera=[];
   for(const method of ["fitBounds","setView"]){
    const original=L.Map.prototype[method];
    L.Map.prototype[method]=function(...args){
     window.testHierarchyCamera.push(method);
     return original.apply(this,args);
    };
   }
  });
  await page.locator("#map").click({position:{x:350,y:410}});
  await page.getByRole("button",{name:"Gebiet suchen",exact:true}).click();
  const panel=page.locator("#searchResults");
  const names=()=>panel.locator(".result-heading strong").allTextContents();
  async function expectNames(expected){
   await page.waitForFunction(expected=>JSON.stringify(
    [...document.querySelectorAll("#searchResults .result-heading strong")].map(node=>node.textContent)
   )===JSON.stringify(expected),expected);
   assert.deepEqual(await names(),expected);
  }
  await expectNames(start);
  assert.equal(await panel.locator(".results-loading").isVisible(),true);
  await Promise.all(requested.map(request=>request.promise));
  if(cancel){
   await page.keyboard.press("Escape");
   pending.forEach(p=>p.resolve());
   await Promise.all(settled.map(p=>p.promise));
   await page.evaluate(()=>new Promise(requestAnimationFrame));
   assert.equal(await panel.isHidden(),true);
   return;
  }
  pending[first].resolve();
  const intermediate=first===0?["Deutschland","Baden-Württemberg","Landkreis","Stuttgart","Nationalpark"]:
   ["Deutschland","Baden-Württemberg","Regierungsbezirk","Stuttgart","Nationalpark"];
  await expectNames(intermediate);
  const target=panel.getByRole("button",{name:/^Nationalpark,/});
  await target.focus();
  await target.scrollIntoViewIfNeeded();
  const top=await target.evaluate(node=>node.getBoundingClientRect().top);
  if(select){
   const box=await target.boundingBox();
   await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
   await page.mouse.down();
   const arrived=page.waitForResponse(/overpass\.private\.coffee\/api\/interpreter/);
   pending[1-first].resolve();
   await (await arrived).finished();
   // Give the fulfilled response a browser turn while the pointer is held.
   await page.evaluate(()=>new Promise(requestAnimationFrame));
   assert.deepEqual(await names(),intermediate);
   const lookup=page.waitForResponse(/nominatim\.openstreetmap\.org\/lookup/);
   await page.mouse.up();
   await lookup;
   await panel.waitFor({state:"hidden"});
   const deadline=Date.now()+10000;
   let saved=false;
   while(!saved&&Date.now()<deadline){
    saved=await page.evaluate(async()=>{
     const store=await Pin2MapIndexedDBProjectStore.open();
     try{return !!(await store.loadProject())?.areas.some(area=>area.name==="Nationalpark");}
     finally{store.close();}
    });
    if(!saved)await new Promise(resolve=>setTimeout(resolve,80));
   }
   assert.equal(saved,true,"The held row must be the area actually saved");
   assert.deepEqual(lookups,["R112"]);
  }else{
   pending[1-first].resolve();
   await expectNames(final);
   assert.equal(await target.evaluate(node=>document.activeElement===node),true);
   const scroll=await target.evaluate(node=>{
    const list=node.closest(".results-items");
    return {top:node.getBoundingClientRect().top,position:list.scrollTop,
     max:list.scrollHeight-list.clientHeight};
   });
   const shift=scroll.top-top;
   assert.ok(Math.abs(shift)<=2||shift>0&&scroll.max-scroll.position<=1||
     shift<0&&scroll.position<=1,"Scroll anchor must hold within the available range: "+
      JSON.stringify({top,shift,...scroll}));
  }
  camera.push(...await page.evaluate(()=>window.testHierarchyCamera));
  assert.deepEqual(camera,[],"Hierarchy search and selection must preserve the viewport");
 }finally{
  pending.forEach(p=>p.resolve());
  await page.close();
 }
}

(async()=>{
 for(const engine of (process.env.CHROMIUM_ONLY?[chromium]:[chromium,webkit])){
  const browser=await engine.launch({executablePath:engine===chromium?process.env.PIN2MAP_CHROMIUM_EXECUTABLE:undefined});
  try{
   for(const options of [{first:0},{first:1},{first:0,select:true},{first:0,cancel:true}]){
    await scenario(browser,options);
   }
   console.log(engine.name(),"area hierarchy, response order, deduplication, focus, selection, cancel");
  }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
