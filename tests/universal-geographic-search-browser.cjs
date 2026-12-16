"use strict";
const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";

async function run(engine){
 const browser=await engine.launch();
 try{
  const page=await browser.newPage({ignoreHTTPSErrors:true,serviceWorkers:"block"});
  const queries=[];
  let releasePlaces;
  const waitForPlaces=new Promise(resolve=>{releasePlaces=resolve;});
  await page.route(/nominatim\.openstreetmap\.org\/search/,async route=>{
   const params=new URL(route.request().url()).searchParams;
   queries.push(Object.fromEntries(params));
   if(params.has("postalcode"))return route.fulfill({json:[{
    name:"0150",lat:59.91,lon:10.75,type:"postcode",
    display_name:"0150, Oslo, Norwegen",address:{postcode:"0150",city:"Oslo",country:"Norwegen",country_code:"no"}
   }]});
   await waitForPlaces;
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
  const placeResponse=page.waitForResponse(response=>
    new URL(response.url()).searchParams.get("q")==="HH");
  await panel.getByRole("button",{name:/^🇩🇪 HH/}).evaluate(button=>{
    button.dispatchEvent(new PointerEvent("pointerdown",{pointerId:17,bubbles:true}));
  });
  releasePlaces();
  await placeResponse;
  assert.equal(await panel.getByText("HH als Ort",{exact:true}).count(),0,
    "The result held by a pointer keeps its position while new data arrives");
  await page.evaluate(()=>document.dispatchEvent(new PointerEvent("pointercancel",{pointerId:17,bubbles:true})));
  await panel.getByText("HH als Ort",{exact:true}).waitFor();
  assert.ok((await panel.locator("button.result").first().textContent()).includes("HH"));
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
  console.log(engine.name()+": combined place and plate, structured postcode and explicit postcode pin adoption passed");
 }finally{await browser.close();}
}
(async()=>{for(const engine of [chromium,webkit])await run(engine);})()
 .catch(error=>{console.error(error);process.exitCode=1;});
