"use strict";
// v554's controlling worker can serve yesterday's document while refreshing
// individual scripts from Pages. Reproduce that boundary without any user data.
const assert=require("node:assert/strict"),pw=require("playwright");
const base=process.env.PIN2MAP_TEST_URL;
const additions=["navigation-guidance","navigation-reroute","navigation-revision","navigation-bearing","navigation-speech"];
async function check(browser,engine,interrupt=false){
  const ctx=await browser.newContext({serviceWorkers:"block",viewport:{width:390,height:844},hasTouch:true});
  try{
    const p=await ctx.newPage(),errors=[],modules=[];
    p.on("pageerror",error=>errors.push(error.message));
    p.on("request",r=>{
      const name=new URL(r.url()).pathname.split("/").pop().replace(/\.js$/,"");
      if(additions.includes(name))modules.push(name);
    });
    if(interrupt)await p.route("**/navigation-guidance.js",route=>route.abort());
    await p.route(base,async route=>{
      const response=await route.fetch();
      const html=(await response.text()).split("\n").filter(line=>!additions.some(name=>line.includes("/"+name+".js"))&&
        !/data-nav-option|navigationVoice(Test|Status)/.test(line)).join("\n");
      await route.fulfill({response,body:html});
    });
    await p.goto(base,{waitUntil:"domcontentloaded"});
    await p.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true"||
      !window.Pin2MapNavigationSession&&document.readyState==="complete",null,{timeout:30000});
    assert.deepEqual(errors,[]);
    assert.deepEqual(modules,interrupt?additions.slice(0,1):additions);
    assert.deepEqual(await p.evaluate(()=>[!!window.Pin2MapNavigationPilot,!!window.Pin2MapNavigationSession,
      !!document.querySelector("#navigationVoiceTest"),document.documentElement.dataset.pin2mapReady]),[!interrupt,true,false,"true"]);
    const refresh=p.getByRole("button",{name:"Neueste Version laden",exact:true});
    await refresh.click({trial:true});
    await p.locator("#settingsButton").click();await p.locator("#settingsRoutingTab").click();
    assert.equal(await p.locator("#navigationSeconds").inputValue(),interrupt?"":"60");
    console.log(engine,"mixed v554 document boots and can update",{interrupt,modules});
  }finally{await ctx.close();}
}
(async()=>{
  for(const name of ["chromium","webkit"]){
    const browser=await pw[name].launch();
    try{await check(browser,name);await check(browser,name,true);}finally{await browser.close();}
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
