"use strict";
const assert=require("node:assert/strict");
async function screenTest(browser,engine,base){
  const ctx=await browser.newContext({hasTouch:true,viewport:{width:390,height:844}});
  try{
    const p=await ctx.newPage(),errors=[];
    p.on("pageerror",error=>errors.push(error.message));
    await p.addInitScript(()=>{
      window.counts={watches:0,locks:0,held:0};
      Object.defineProperty(navigator,"geolocation",{value:{
        watchPosition(){return ++counts.watches;},clearWatch(){counts.watches--;}
      }});
      Object.defineProperty(navigator,"wakeLock",{value:{async request(type){
        if(type!=="screen"||counts.held)throw Error("Invalid screen request");
        counts.locks++;counts.held++;
        const lock=new EventTarget();
        lock.release=async()=>{
          if(lock.released)return;
          lock.released=true;counts.held--;lock.dispatchEvent(new Event("release"));
        };
        return window.sentinel=lock;
      }}});
      Object.defineProperty(window,"Pin2MapNavigationPreparation",{configurable:true,set(Type){
        Object.defineProperty(window,"Pin2MapNavigationPreparation",{value:class extends Type{
          constructor(options){super(options);window.prep=this;}
        }});
      }});
    });
    await p.goto(base,{waitUntil:"domcontentloaded",timeout:120000});
    await p.waitForFunction(()=>navigator.serviceWorker.controller?.state==="activated"&&
      document.documentElement.dataset.pin2mapReady==="true",null,{timeout:120000});
    const action=name=>p.getByRole("button",{name,exact:true}).click();
    const check=async(watches,locks,held)=>{
      const state=await p.evaluate(()=>counts);
      console.log(engine,state);
      assert.deepEqual(state,{watches,locks,held});
    };
    for(const simulation of [true,false]){
      const n=simulation?0:1,prior=n*3;
      await p.evaluate(()=>prep.open(()=>({name:"Vordergrund",chains:[[[48.777,9.179],[48.778,9.179]]]})));
      await action(simulation?"Simulation ohne GPS":"Mit GPS starten");
      await p.locator(".nav-bottom").waitFor();
      await check(n,prior+1,1);
      await action("Streckenübersicht");
      await action("Pausieren");await action("Fortsetzen");
      await check(n,prior+1,1);
      await p.evaluate(()=>sentinel.release());
      await p.waitForFunction(()=>counts.held===1,null,{timeout:5000});
      await check(n,prior+2,1);
      await p.evaluate(()=>window.dispatchEvent(new Event("pagehide")));
      await check(0,prior+2,0);
      await p.evaluate(()=>window.dispatchEvent(new Event("pageshow")));
      await check(n,prior+3,1);
      await action("Navigation beenden");await action("Beenden");
      await p.locator(".nav-pilot").waitFor({state:"detached"});
      await check(0,prior+3,0);
    }
    // A real watch already running before simulation must survive it.
    await p.locator("#liveGpsButton").click();await check(1,7,1);
    await p.evaluate(()=>prep.open(()=>({name:"Live",chains:[[[48.777,9.179],[48.778,9.179]]]})));
    await action("Simulation ohne GPS");await p.locator(".nav-bottom").waitFor();
    await check(1,7,1);
    await action("Navigation beenden");await action("Beenden");
    await p.locator(".nav-pilot").waitFor({state:"detached"});
    assert.equal(await p.evaluate(()=>prep.pilot.gps.mode),"follow");
    await check(1,7,1);await p.locator("#liveGpsButton").click();await check(0,7,0);
    assert.deepEqual(errors,[]);
  }finally{await ctx.close();}
}
module.exports=screenTest;
if(require.main===module)(async()=>{
  for(const name of ["chromium","webkit"]){
    const browser=await require("playwright")[name].launch();
    try{await screenTest(browser,name,process.env.PIN2MAP_TEST_URL);}
    catch(error){console.error(error);process.exitCode=1;}
    finally{await browser.close();}
  }
})();
