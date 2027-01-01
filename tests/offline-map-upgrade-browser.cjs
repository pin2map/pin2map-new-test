"use strict";
const assert=require("node:assert/strict");

// A v547 worker can return the previous HTML with current network scripts.
// In that document the library exists but the grid entry and modules do not.
module.exports=async function upgrade(browser,engine,base){
  const page=await browser.newPage({serviceWorkers:"block",viewport:{width:390,height:844}});
  const failures=[];
  try{
    page.on("pageerror",error=>failures.push(error.message));
    await page.route("https://tiles.openfreemap.org/**",route=>route.abort());
    await page.route("https://tile.openstreetmap.org/**",route=>route.abort());
    await page.route(base,async route=>{
      const response=await route.fetch();
      const html=(await response.text()).split("\n").filter(line=>
        !/basemapOffline|offline-map-(grid|connection|overview|gaps|hybrid|queue|manager)\./.test(line));
      await route.fulfill({response,body:html.join("\n")});
    });
    await page.goto(base,{waitUntil:"domcontentloaded"});
    assert.equal(await page.locator("#offlineMapLibrary").count(),1);
    assert.equal(await page.locator("#basemapOffline").count(),0);
    assert.equal(await page.evaluate(()=>typeof window.Pin2MapOfflineMapManager),"undefined");
    await page.locator('html[data-pin2map-ready="true"]').waitFor({state:"attached",timeout:14000})
      .catch(error=>{throw new Error(failures.join(", ")||error.message);});
    await page.locator("#basemapButton").click();
    await page.locator('[data-basemap="openfreemap-bright"]').click();
    await page.locator(".maplibregl-canvas").waitFor();
    await page.locator("#settingsButton").click();
    await page.locator("#settingsPanel").waitFor();
    assert.ok(await page.locator("#refreshButton").isEnabled());
    assert.deepEqual(failures,[]);
    console.log(engine,"v547 document with new scripts retains map, settings and refresh");
    await page.unroute(base);
    // Previous document with the v552 grid but without any NAV modules or
    // controls must still expose the manual PWA refresh after deployment.
    await page.route(base,async route=>{
      const response=await route.fetch();
      const html=(await response.text()).split("\n").filter(line=>
        !/routeNavigate|navigationSeconds|\/navigation(?:-|\.css)/.test(line));
      await route.fulfill({response,body:html.join("\n")});
    });
    await page.reload({waitUntil:"domcontentloaded"});
    await page.locator('html[data-pin2map-ready="true"]').waitFor({state:"attached"});
    assert.equal(await page.evaluate(()=>typeof window.Pin2MapNavigationPilot),"undefined");
    assert.equal(await page.locator("#basemapOffline").count(),1);
    await page.locator("#settingsButton").click();
    await page.locator("#settingsPanel").waitFor();
    assert.ok(await page.locator("#refreshButton").isEnabled());
    assert.deepEqual(failures,[]);
    console.log(engine,"v552 document with new scripts retains grid and refresh");
  }finally{await page.close();}
};
