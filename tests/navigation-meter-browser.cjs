"use strict";
const assert=require("node:assert/strict");
const {ready}=require("./navigation-storage-browser.cjs");
async function measure(page,engine,folder){
  const shot=async label=>{if(folder)await page.screenshot({path:folder+"/"+engine+"-meter-"+label+".png"});};
  await page.evaluate(()=>{
    const view=new Pin2MapNavigationView({});
    const progress=Pin2MapNavigationProgress,geo=Pin2MapNavigationGeometry;
    view.show();
    window.meterCase=(length,done,mode="bicycle",seconds=60)=>{
      const start=[0,0],corner=[0,length*180/Math.PI/6371000];
      const stage=Pin2MapNavigationPlan.journey({chains:[[start,corner,[.005,corner[1]]]]},{mode}).stages[0];
      let s=progress.initial(stage,undefined,seconds),time=0;
      const fix=m=>{
        const [lat,lng]=geo.pointAt(stage.chains[0],m);
        time+=1000;
        s=progress.fix(stage,s,{lat,lng,accuracy:3,time,speed:s.speed},time);
      };
      fix(0);fix(0);
      for(let m=10;m<done;m+=10)fix(m);
      if(done)fix(done);
      view.render({...progress.display(stage,s),simulation:true});
      const box=el=>el.getBoundingClientRect();
      const track=box(document.querySelector(".nav-track"));
      const axis=box(document.querySelector(".nav-axis")||document.querySelector(".nav-track"));
      const fill=box(view.fill);
      const ticks=[...view.meter.querySelectorAll(".nav-tick")].map(el=>{
        const r=box(el);
        return [el.textContent,r.top,r.bottom,r.right<=box(view.meter).right];
      });
      return {label:view.scale.textContent,percent:view.meter.getAttribute("aria-valuenow"),
        height:axis.height,active:track.height,used:fill.height,remain:fill.top-axis.top,
        top:track.top-axis.top,bottom:track.bottom-fill.bottom,ticks};
    };
  });
  const sample=(...args)=>page.evaluate(args=>meterCase(...args),args);
  const close=(a,b)=>assert.ok(Math.abs(a-b)<.1,a+" vs "+b);
  const initial=await sample(150,0);await shot("150-start");
  console.log(engine,initial);
  assert.equal(initial.label,"300 m");assert.equal(initial.percent,"0");
  assert.deepEqual(initial.ticks.map(t=>t[0]),["50","100","150","200","250"]);
  for(const [w,h] of [[390,844],[320,568],[1180,820],[667,375]]){
    await page.setViewportSize({width:w,height:h});
    for(const start of [300,150,50]){
      for(const done of [0,start/2,start]){
        const v=await sample(start,done);
        assert.equal(v.label,"300 m");
        close(v.top,0);close(v.bottom,0);
        close(v.active,v.height*start/300);
        close(v.used,v.height*done/300);
        close(v.remain,v.height*(start-done)/300);
        assert.equal(Number(v.percent),100*done/start);
        if(w===390||w===1180||w===667&&start===150&&done===75)await shot(w+"-"+start+"-"+done);
      }
    }
    for(const mode of ["pedestrian","bicycle","car"])for(let sec=15;sec<=180;sec+=15){
      const {ticks}=await sample(50,0,mode,sec);
      for(const [i,t] of ticks.entries()){
        assert.ok(t[3],"Labels inside meter");
        if(i)assert.ok(t[1]>=ticks[i-1][2],"Tick labels must not overlap");
      }
    }
  }
  console.log(engine,"PASS fixed scale, first sample, midpoint, turn, all profiles and settings");
}
module.exports={measure};
if(require.main===module)(async()=>{
  for(const engine of ["chromium","webkit"]){
    const browser=await require("playwright")[engine].launch();
    try{
      const page=await browser.newPage({hasTouch:true,viewport:{width:390,height:844}});
      await page.goto(process.env.PIN2MAP_TEST_URL,{waitUntil:"domcontentloaded"});
      await ready(page);
      await measure(page,engine,process.env.PIN2MAP_NAV_ARTIFACTS);
    }catch(error){console.error(error);process.exitCode=1;}
    finally{await browser.close();}
  }
})();
