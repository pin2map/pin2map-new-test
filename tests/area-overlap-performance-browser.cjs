"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {chromium,webkit,devices}=require("playwright");
const {densePair,denseGroup}=require("./area-overlap-fixtures.cjs");

(async()=>{
  const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
  for(const engine of (process.env.PIN2MAP_AREA_WEBKIT?[chromium,webkit]:[chromium])){
    const executablePath=engine===chromium?process.env.PIN2MAP_CHROMIUM_EXECUTABLE:undefined;
    const browser=await engine.launch({executablePath});
    try{
      const page=await browser.newPage({...devices["iPhone 13"],ignoreHTTPSErrors:true,serviceWorkers:"block"});
      await page.goto(base,{waitUntil:"domcontentloaded"});
      await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
      await page.evaluate(()=>{
        const element=document.createElement("div");
        element.id="overlap-fixture";
        Object.assign(element.style,{position:"fixed",inset:"60px 0 0",zIndex:9999,background:"white"});
        document.body.append(element);
        window.overlapMap=Pin2MapLeafletAdapter.mount(element,{center:{lat:48.6,lng:16},zoom:3});
      });

      async function render(areas,symbols=false){
        return page.evaluate(async ({areas,symbols})=>{
          const start=performance.now();
          const queued=new Promise(resolve=>setTimeout(()=>resolve(performance.now()-start),0));
          window.overlapMap.renderProjectGeometry({areas,...(symbols?{labelTypes:{}}:{})});
          const render=performance.now()-start;
          return {render,firstInputTurn:await queued};
        },{areas,symbols});
      }
      const cold=await render(densePair());
      console.log(engine.name(),"two areas",cold);
      assert.ok(cold.firstInputTurn<1600,"A second complex area must not block the next event-loop turn");
      const map=page.locator("#overlap-fixture");
      const outlines=map.locator('path[stroke="#fff"][stroke-width="2"]');
      const benchmark=process.env.PIN2MAP_AREA_MEASUREMENTS;
      if(benchmark){
        const {areas,sequences}=JSON.parse(fs.readFileSync(benchmark,"utf8"));
        for(const sequence of sequences){
          const selected=sequence.map(name=>areas[name]);
          const measure=await render(selected);
          const withSymbols=await render(selected,true);
          console.log(engine.name(),sequence.join(" → "),{labels:measure,symbols:withSymbols});
        }
      }
      const worker=page.waitForEvent("worker",{predicate:w=>w.url().includes("/workers/area-overlap.js")});
      const stress=await render(denseGroup());
      await worker;
      console.log(engine.name(),"twelve areas",stress);
      assert.ok(stress.firstInputTurn<1600,"Rendering many complex areas must leave the event loop responsive");
      await page.waitForFunction(()=>document.querySelectorAll('#overlap-fixture path[stroke="#fff"][stroke-width="2"]').length===12);
      assert.equal(await outlines.count(),12);

      const withSymbols=await render(denseGroup(),true);
      console.log(engine.name(),"twelve area symbols",withSymbols);
      assert.ok(withSymbols.firstInputTurn<1600,"Area symbol placement must keep the event loop responsive");
      assert.equal(await map.locator(".p2m-area-pin").count(),12);
      await page.waitForFunction(()=>document.querySelectorAll('#overlap-fixture path[stroke="#fff"][stroke-width="2"]').length===12);

      const reset=denseGroup();
      await page.evaluate(areas=>{
        window.overlapMap.renderProjectGeometry({areas});
        window.overlapMap.renderProjectGeometry({areas:[areas[0]]});
      },reset);
      await page.waitForFunction(()=>!window.overlapMap.areaOverlapWorker);
      assert.equal(await outlines.count(),0,"Superseded overlap results must not mark a removed area");
    }finally{await browser.close();}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
