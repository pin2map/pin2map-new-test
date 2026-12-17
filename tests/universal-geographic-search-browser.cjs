"use strict";
const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";

async function run(engine){
 const browser=await engine.launch();
 try{
  const page=await browser.newPage({ignoreHTTPSErrors:true,serviceWorkers:"block"});
  const queries=[];
  const riverQueries=[];
  await page.route(/overpass.*interpreter/,route=>{
   riverQueries.push(route.request().url());
   return route.fulfill({json:{elements:[]}});
  });
  await page.route(/nominatim\.openstreetmap\.org\/search/,async route=>{
   const params=new URL(route.request().url()).searchParams;
   queries.push(Object.fromEntries(params));
   if(params.has("postalcode"))return route.fulfill({json:[{
    name:"0150",lat:59.91,lon:10.75,type:"postcode",
    display_name:"0150, Oslo, Norwegen",address:{postcode:"0150",city:"Oslo",country:"Norwegen",country_code:"no"}
   }]});
   return route.fulfill({json:[{name:"HH als Ort",lat:53.55,lon:10,osm_type:"node",
     osm_id:51,type:"village",address:{country:"Deutschland",country_code:"de"}}]});
  });
  await page.goto(base);
  await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
  await page.evaluate(async()=>{
    const db=await window.Pin2MapIndexedDBProjectStore.open();
    try{
      const project=await db.loadProject()||window.Pin2MapProjectModel.defaultProject();
      project.layers.push({id:"b",name:"Bergtouren",color:"#123456",visible:true},
        {id:"w",name:"Wasserwege",color:"#654321",visible:true});
      await db.saveProject(project);
    }finally{db.close();}
  });
  await page.reload();
  await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
  const input=page.locator("#searchInput"),panel=page.locator("#searchResults");
  const kind=page.locator("#searchTypeMenu .search-query-kind");
  for(const [text,expected] of [["48.77, 9.18","Koordinate"],["NO-0150","Postleitzahl"],
    ["Hauptstraße 20","Geografischer Name oder Adresse"],["HH","Kennzeichen oder geografischer Name"]]){
    await input.fill(text);
    await kind.waitFor({state:"attached"});
    assert.equal(await kind.textContent(),expected);
  }
  assert.deepEqual(queries,[],"Classification must not contact a provider before submit");
  await input.press("Enter");
  await panel.getByText("Kennzeichen",{exact:true}).first().waitFor();
  assert.deepEqual(queries,[],"Local plate search must not call Nominatim");
  assert.deepEqual(riverQueries,[],"Local plate search must not discover rivers");
  assert.equal(await panel.getByText("HH als Ort",{exact:true}).count(),0);
  await panel.getByRole("button",{name:"Stattdessen geografisch suchen"}).click();
  await panel.getByText("HH als Ort",{exact:true}).waitFor();
  assert.equal(queries[0].q,"HH");
  assert.equal(await input.inputValue(),"HH");
  assert.equal(await panel.getByText("Kennzeichen",{exact:true}).count(),0);
  await input.fill("NO-0150");
  // The place service paces explicit requests to a shared public provider.
  await page.waitForTimeout(1200);
  await input.press("Enter");
  await panel.getByText("Postleitzahl",{exact:true}).waitFor();
  await panel.getByText("🇳🇴 0150 Oslo",{exact:true}).waitFor();
  assert.equal(queries.at(-1).postalcode,"0150");
  assert.equal(queries.at(-1).countrycodes,"no");
  assert.equal(queries.at(-1).q,undefined);
  await panel.locator(".result-area-pin-action").click();
  await page.locator(".p2m-temporary-pin").waitFor();
  const pinCount=()=>page.evaluate(async()=>{
    const db=await window.Pin2MapIndexedDBProjectStore.open();
    try{return (await db.loadProject())?.pins.length||0;}
    finally{db.close();}
  });
  assert.equal(await pinCount(),0);
  await page.locator(".p2m-temporary-pin").click();
  const dialog=page.locator("#plateAreaConfirm");
  const layers=dialog.locator(".temporary-layer-name");
  assert.deepEqual(await layers.allTextContents(),["Privat","Ebene 1","Bergtouren","Wasserwege"]);
  const filter=dialog.getByRole("searchbox",{name:"Ebene suchen"});
  await filter.fill("wasser");
  assert.deepEqual(await layers.allTextContents(),["Wasserwege"]);
  const eye=dialog.getByRole("button",{name:"Wasserwege ausblenden"});
  assert.equal(await eye.evaluate(node=>getComputedStyle(node).borderTopColor),"rgb(101, 67, 33)");
  await eye.click();
  assert.equal(await dialog.getByRole("button",{name:"Wasserwege einblenden"}).getAttribute("aria-pressed"),"false");
  assert.equal(await pinCount(),0);
  await dialog.getByRole("button",{name:"Wasserwege",exact:true}).click();
  assert.equal(await page.locator("#pinPanel").isHidden(),true);
  await page.waitForFunction(async()=>{
    const db=await window.Pin2MapIndexedDBProjectStore.open();
    try{return (await db.loadProject())?.pins.some(pin=>pin.name.includes("0150 Oslo")&&pin.layerId==="w");}
    finally{db.close();}
  });
  await input.fill("NO-0150");
  await input.press("Enter");
  await panel.locator(".result-area-pin-action").click();
  await page.locator(".p2m-temporary-pin").click();
  assert.deepEqual(await layers.allTextContents(),["Privat","Wasserwege","Ebene 1","Bergtouren"]);
  assert.equal(await dialog.getByRole("button",{name:"Entfernen"}).count(),0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
  assert.equal(await pinCount(),1);
  console.log(engine.name()+": local plate search, explicit geographic alternative, structured postcode and explicit postcode pin adoption passed");
 }finally{await browser.close();}
}
const river=(osm_type,osm_id,name)=>({osm_type,osm_id,name,category:"waterway",type:"river",lat:"49",lon:"9",
 address:{country:"Deutschland",country_code:"de"}});
async function runRiver(engine){
 const browser=await engine.launch();
 try{
  const page=await browser.newPage({ignoreHTTPSErrors:true,serviceWorkers:"block"});
  const calls=[];
  await page.route(/nominatim\.openstreetmap\.org\/search/,route=>{
   const q=new URL(route.request().url()).searchParams.get("q");
   calls.push(q);
   const items=q==="Neckar"?[river("way",12,"Neckar"),river("relation",11,"Neckar"),{
    osm_type:"node",osm_id:40,name:"Neckar Stadt",category:"place",type:"city",lat:"49",lon:"9"
   }]:q==="Neckar River"?[river("relation",14,"Neckar")]:
    q==="Nam Yawng"?[river("way",21,"Nam Yawng"),river("way",22,"Nam Yawng")]:[];
   return route.fulfill({json:items});
  });
  await page.route(/overpass-api\.de\/api\/interpreter/,route=>{
   const q=new URL(route.request().url()).searchParams.get("data")||"";
   assert.match(q,/way\(id:(12|21,22)\);rel\(bw\)/);
   return route.fulfill({json:{elements:[]}});
  });
  await page.goto(base);
  await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
  const input=page.locator("#searchInput"),panel=page.locator("#searchResults");
  await input.fill("Neckar");
  await input.press("Enter");
  await panel.getByText("Neckar Stadt",{exact:true}).waitFor();
  assert.equal(await panel.locator(".result-river-search").count(),0);
  assert.deepEqual(calls,["Neckar"]);
  await panel.getByRole("button",{name:"Nach Fluss suchen?"}).click();
  const busy=page.locator("#searchForm #riverSearchBusy");
  await busy.waitFor();
  assert.deepEqual(await busy.evaluate(node=>[node.offsetWidth,node.offsetHeight]),[23,23]);
  assert.equal(await page.locator("#geometrySearchBusy").isHidden(),true);
  await panel.locator(".result-river-search").nth(1).waitFor();
  assert.equal(await panel.locator(".result-river-search").count(),2);
  assert.equal(await busy.isHidden(),true);
  assert.deepEqual(calls,["Neckar","Neckar","Neckar River","Neckar Fluss"]);
  await input.fill("Nam Yawng");
  await page.locator('[data-search-type="river"]').click();
  await panel.locator(".result-river-search").nth(1).waitFor();
  assert.deepEqual(await panel.locator(".result-heading strong").allTextContents(),["Nam Yawng","Nam Yawng"]);
  assert.deepEqual(calls.slice(-3),["Nam Yawng","Nam Yawng River","Nam Yawng Fluss"]);
  console.log(engine.name()+": regular results exclude watercourses; river search prefers relations and retains fallback sections");
 }finally{await browser.close();}
}
(async()=>{for(const engine of [chromium,webkit]){await run(engine);await runRiver(engine);}})()
 .catch(error=>{console.error(error);process.exitCode=1;});
