"use strict";
const assert=require("node:assert/strict");
const {syntheticMap}=require("./offline-map-grid-browser.cjs");
async function setup(page){
  await page.addInitScript(()=>{
    Object.defineProperty(window,"Pin2MapOfflineMapManager",{configurable:true,set(Type){
      Object.defineProperty(window,"Pin2MapOfflineMapManager",{value:class extends Type{
        constructor(...args){super(...args);window.manager=this;}
      }});
    }});
  });
}
async function seed(page,latitude=48.777){
  await syntheticMap(page);
  return page.evaluate(async latitude=>{
    const journey=Pin2MapNavigationPlan.journey({name:"Testpfad",chains:[[
      [latitude,9.179],[latitude+.001,9.179],[latitude+.001,9.181]
    ]]});
    const service=await manager.controller.service();
    const signal=new AbortController().signal;
    const meta=await service.metadata(signal);
    const [area]=Pin2MapNavigationPlan.areas(journey);
    const parts=Pin2MapOfflineMapPlan.sections(area,7,14,false);
    for(const [i,part] of parts.entries())await service.download({name:"Teststrecke",id:"nav_test_"+i,
      meta,style:"bright",part},signal,()=>{},"grid:nav_test_"+i+":");
    return journey;
  },latitude);
}
const ready=page=>page.waitForFunction(()=>navigator.serviceWorker.controller?.state==="activated"&&
  document.documentElement.dataset.pin2mapReady==="true",{},{timeout:120000});
async function storage(browser,engine,source){
  // Drop the origin connection itself, including worker traffic. WebKit's
  // offline emulation can abort navigations before dispatching a fetch event.
  const http=require("node:http");
  let down=false;
  const server=http.createServer((req,res)=>{
    if(down){res.destroy();return;}
    const url=new URL(source);
    url.pathname=url.pathname.replace(/\/$/,"")+new URL(req.url,"http://localhost").pathname;
    http.get(url,r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res);}).on("error",()=>res.destroy());
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const base="http://127.0.0.1:"+server.address().port+"/";
  const ctx=await browser.newContext();
  try{
    const page=await ctx.newPage();
    await ctx.route("https://**/*",route=>route.abort());
    await setup(page);
    await page.goto(base,{waitUntil:"domcontentloaded"});
    await ready(page);
    const journey=await seed(page);
    const checks=await page.evaluate(async journey=>{
      const service=await manager.controller.service();
      const db=service.store;
      const runtime=new Pin2MapNavigationRuntime(document.querySelector('meta[name=pin2map-preview-version]')?.content);
      const session=window.session=new Pin2MapNavigationSession({service:()=>service,runtime,onChange(){}});
      const wrong=await session.check(journey,"liberty");
      const check=await session.check(journey,"bright");
      if(!check.ready)throw Error(check.reason);
      const empty=await db.navigation();
      const id=check.packages[0];
      const wasReserved=(await db.list()).some(p=>p.reserved);
      let rollback=false;
      try{await db.reserve({id:"nav:test",navigation:{journey},progress:{}},[id,"missing"]);}
      catch{rollback=!(await db.navigation())&&!(await db.list()).some(p=>p.reserved);}
      const partial=Pin2MapNavigationPlan.journey({chains:[
        journey.stages[0].chains[0].points,[[49.7,9.1],[49.71,9.1]]
      ]});
      const preview=await session.check(partial,"bright");
      if(preview.ready||!preview.reason.includes("Abschnitt 2")||!preview.packages.includes(id))
        throw Error("Incomplete corridor not identified");
      await session.start({journey:partial,style:"bright",seconds:60});
      if(session.record.offlineReady||!(await session.saved()).reserved)
        throw Error("Partial map must be protected without promising offline coverage");
      await session.end();
      await session.start({journey,style:"bright",seconds:75,entry:{chain:0,along:0}});
      await service.discard();
      const saved=await session.saved();
      let blocked=false;
      try{await db.delete([id]);}catch{blocked=true;}
      await db.reserve("other",[id]);
      session.pause();await session.writes;
      return [wrong.ready,check.ready,empty,wasReserved,rollback,saved.reserved,blocked,(await session.saved()).progress.state];
    },journey);
    assert.deepEqual(checks,[false,true,null,false,true,true,true,"paused"]);
    const tab=await ctx.newPage();
    await tab.goto(base);await ready(tab);
    assert.match(await tab.evaluate(async()=>{
      try{await (new Pin2MapNavigationRuntime()).claim();return "conflict ignored";}catch(e){return e.message;}
    }),/anderen Fenster/);
    await tab.close();
    down=true;
    await page.reload({waitUntil:"domcontentloaded"});await ready(page);
    const restored=await page.evaluate(async()=>{
      const service=await manager.controller.service();
      const session=new Pin2MapNavigationSession({service:()=>service,runtime:new Pin2MapNavigationRuntime(),onChange(){}});
      const saved=await session.saved();
      await session.start({saved});
      const {state,seconds}=session.state;
      const db=service.store;
      await db.transaction(["reservations"],"readwrite",({reservations})=>reservations.delete(saved.id));
      session.save();await session.writes;
      await session.end();
      const otherProtected=(await db.list()).some(p=>p.reserved);
      await db.release("other");
      return [state,seconds,!!session.failure,await session.saved(),otherProtected,(await db.list()).some(p=>p.reserved)];
    });
    assert.deepEqual(restored,["locating",75,true,null,true,false]);
    console.log(engine,"PASS N10/12/13/14/17 verified fixture, rollback, lock, reload, reservation loss and release");
  }finally{server.close();server.closeAllConnections();await ctx.close();}
}
async function resizeViewport(p,width,height,minimumWait){
  // WebKit can expose the new DOM width before dispatching resize.
  // Require the native event for this viewport, never poll the result under test.
  await p.evaluate(({width,height})=>{
    window.viewportResized=false;
    function observe(){
      if(innerWidth!==width||innerHeight!==height)return;
      window.viewportResized=true;
      window.removeEventListener("resize",observe);
    }
    window.addEventListener("resize",observe);
  },{width,height});
  await p.setViewportSize({width,height});await p.waitForTimeout(minimumWait);
  await p.waitForFunction(()=>window.viewportResized,null,{timeout:5000});
}
async function anchorY(page){
  return page.evaluate(()=>{
    const top=document.querySelector(".nav-head").getBoundingClientRect().bottom;
    const bottom=document.querySelector(".nav-bottom").getBoundingClientRect().top;
    return top+(bottom-top)*(document.querySelector(".nav-compass").getAttribute("aria-pressed")==="true"?5/6:1/2);
  });
}
module.exports={setup,seed,ready,storage,resizeViewport,anchorY};
if(require.main===module)(async()=>{
  for(const name of ["chromium","webkit"]){
    const browser=await require("playwright")[name].launch();
    try{await storage(browser,name,process.env.PIN2MAP_TEST_URL);}
    finally{await browser.close();}
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
