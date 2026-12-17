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
  const input=page.locator("#searchInput"),panel=page.locator("#searchResults");
  const kind=page.locator("#searchTypeMenu .search-query-kind");
  for(const [text,expected] of [["48.77, 9.18","Koordinate"],["NO-0150","Postleitzahl"],
    ["Hauptstraße 20","Geografischer Name oder Adresse"],["HH","Kennzeichen oder geografischer Name"]]){
    await input.fill(text);
    await kind.waitFor();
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
  await page.locator("#plateAreaConfirm .plate-area-yes").click();
  await page.locator("#pinPanel").waitFor();
  assert.match(await page.locator("#pinName").inputValue(),/0150 Oslo/);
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
  let release,started;
  const entered=new Promise(resolve=>started=resolve);
  const hold=new Promise(resolve=>release=resolve);
  await page.route(/nominatim\.openstreetmap\.org\/search/,async route=>{
   const url=new URL(route.request().url()),q=url.searchParams.get("q");
   calls.push(q);
   if(q==="Colorado River"){started();await hold;}
   const items=q==="Colorado"?[river("way",12,"Colorado"),{osm_type:"node",osm_id:40,name:"Colorado Stadt",
     category:"place",type:"city",lat:"49",lon:"9"}]:
     q==="Colorado River"?[river("relation",11,"Colorado"),river("relation",14,"Colorado")]:[];
   return route.fulfill({json:items});
  });
  await page.route(/overpass-api\.de\/api\/interpreter/,async route=>{
   const q=new URL(route.request().url()).searchParams.get("data")||"";
   if(q.includes("way(id:12)")){
    calls.push("membership:12");
    return route.fulfill({json:{elements:[{type:"relation",id:11,tags:{name:"Colorado",type:"waterway",waterway:"river"},
     members:[{type:"way",ref:12,role:"main_stream"}]}]}});
   }
   return route.fulfill({json:{elements:[]}});
  });
  await page.goto(base);
  await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
  const input=page.locator("#searchInput"),panel=page.locator("#searchResults");
  await input.fill("Colorado");
  await input.press("Enter");
  await entered;
  await panel.getByText("Colorado Stadt",{exact:true}).waitFor();
  assert.equal(await panel.locator(".result-river-search").count(),1);
  // Results remain usable while the deliberate second request cannot complete.
  await page.keyboard.press("ArrowDown");
  assert.ok(await panel.locator(".is-keyboard-selected").count());
  release();
  await panel.locator(".result-river-search").nth(1).waitFor();
  assert.equal(await panel.locator(".result-river-search").count(),2);
  assert.deepEqual(calls,["Colorado","Colorado River","membership:12"]);
  console.log(engine.name()+": partial results interactive with a blocked provider; two homonyms, verified member collapsed, three calls");
 }finally{await browser.close();}
}
(async()=>{for(const engine of [chromium,webkit]){await run(engine);await runRiver(engine);}})()
 .catch(error=>{console.error(error);process.exitCode=1;});
