"use strict";
const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";

async function run(engine){
  const browser=await engine.launch();
  try{
    const page=await browser.newPage({ignoreHTTPSErrors:true,serviceWorkers:"block",viewport:{width:820,height:620}});
    const requested=[];
    await page.route(/a\.tile\.opentopomap\.org\/\d+\/\d+\/\d+\.png/,route=>{
      const path=new URL(route.request().url()).pathname;
      requested.push(path);
      const [,zoom,x]=path.split("/");
      const headers={"access-control-allow-origin":"*"};
      if(["11","12","13"].includes(zoom)||(zoom==="9"&&Number(x)%3===0))
        return route.fulfill({status:503,headers});
      const patch=zoom==="9"?(Number(x)%3===1
        ?'<rect width="256" height="152" fill="black"/>'
        :'<rect width="256" height="152" fill="black" fill-opacity="0"/>'):"";
      const land=zoom==="9"&&Number(x)%3===2?"M0 152h256v104H0z":"M0 0h256v256H0z";
      return route.fulfill({contentType:"image/svg+xml",headers:{"access-control-allow-origin":"*"},
        body:`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><path fill="green" d="${land}"/>${patch}</svg>`});
    });
    await page.goto(base);
    await page.waitForFunction(()=>window.Pin2MapLeafletAdapter);
    await page.evaluate(()=>{
      const element=document.createElement("div");
      Object.assign(element.style,{position:"fixed",inset:"0",zIndex:9999});
      document.body.append(element);
      const adapter=window.Pin2MapLeafletAdapter.mount(element,{center:{lat:49.55,lng:142.75},zoom:8});
      window.testTopo=adapter;
      adapter.setBasemap("topo");
    });
    await page.waitForFunction(()=>window.testTopo.basemapLayer.getContainer().querySelector(".leaflet-tile-loaded"));
    await page.evaluate(()=>window.testTopo.map.setZoom(9,{animate:false}));
    await page.waitForFunction(()=>!window.testTopo.basemapLayer.isLoading());
    const coverage=await page.evaluate(()=>{
      const tiles=Object.values(window.testTopo.basemapLayer._tiles).filter(tile=>tile.current);
      return tiles.map(({coords,el})=>{
        const img=el.querySelector("img")||el;
        const path=new URL(img.src).pathname;
        const bounds=el.getBoundingClientRect(),image=img.getBoundingClientRect();
        return {decoded:img.naturalWidth>0,visible:getComputedStyle(el).visibility==="visible",path,
          expected:`/8/${Math.floor(coords.x/2)}/${Math.floor(coords.y/2)}.png`,
          fitted:Math.abs(image.left-bounds.left+(coords.x%2)*bounds.width)<1&&
            Math.abs(image.top-bounds.top+(coords.y%2)*bounds.height)<1};
      });
    });
    assert.ok(coverage.length>4);
    assert.ok(coverage.every(t=>t.decoded&&t.visible&&t.path===t.expected&&t.fitted),
      "Failed, partly black and partly transparent images must display the matching crop from the same provider");
    assert.ok(requested.some(path=>path.startsWith("/9/")));
    await page.evaluate(()=>window.testTopo.map.setZoom(10,{animate:false}));
    await page.waitForFunction(()=>!window.testTopo.basemapLayer.isLoading());
    assert.ok(await page.evaluate(()=>Object.values(window.testTopo.basemapLayer._tiles).filter(t=>t.current)
      .every(t=>t.el.querySelector("img").src.includes("/10/"))));
    await page.evaluate(()=>window.testTopo.map.setZoom(13,{animate:false}));
    await page.waitForFunction(()=>!window.testTopo.basemapLayer.isLoading());
    assert.ok(await page.evaluate(()=>Object.values(window.testTopo.basemapLayer._tiles).filter(t=>t.current)
      .every(t=>t.el.querySelector("img").src.includes("/10/"))),
      "A third coarser zoom must cover failures across the first three levels");
    console.log(engine.name()+": HTTP errors, black and transparent images, deep fallback and native recovery passed");
  }finally{await browser.close();}
}
(async()=>{for(const engine of [chromium,webkit])await run(engine);})()
  .catch(error=>{console.error(error);process.exitCode=1;});
