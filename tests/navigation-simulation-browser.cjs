"use strict";
const assert=require("node:assert/strict");
const {ready,resizeViewport,anchorY}=require("./navigation-storage-browser.cjs");

async function simulation(ctx,engine,base,folder){
  const p=await ctx.newPage(),errors=[];
  p.on("pageerror",err=>errors.push(err.message));
  const shot=async label=>{if(folder)await p.screenshot({path:folder+"/"+engine+"-simulation-"+label+".png"});};
  const action=name=>p.getByRole("button",{name,exact:true}).click();
  await ctx.route("https://**/*",route=>new URL(route.request().url()).origin===new URL(base).origin?
    route.continue():route.abort());
  await p.addInitScript(()=>{
    window.watches=0;window.requests=0;window.audio=[];window.clock=Date.now();
    Object.defineProperty(navigator,"geolocation",{value:{watchPosition(){return ++watches;},getCurrentPosition(){watches++;}}});
    Object.defineProperty(window,"speechSynthesis",{value:{
      getVoices:()=>[{lang:"de-DE",localService:false},{lang:"de-DE",localService:true,name:"Lokal"}],
      speak(u){if(!u.voice.localService)throw Error("Remote");audio.push(u.text);u.onstart();u.onend();},cancel(){}
    }});
    Object.defineProperty(window,"SpeechSynthesisUtterance",{value:class{constructor(text){this.text=text;}}});
    Object.defineProperty(window,"Pin2MapNavigationPreparation",{configurable:true,set(Type){
      Object.defineProperty(window,"Pin2MapNavigationPreparation",{value:class extends Type{
        constructor(options){
          super(options);window.prep=this;window.pilot=this.pilot;window.s=this.session;
          s.calculate=()=>{requests++;throw Error("Provider");};s.now=()=>clock;
        }
      }});
    }});
    window.advance=count=>{
      for(let i=0;i<count;i++){clock+=1000;s.tick();}
      return {span:pilot.camera.target?.span,zoom:pilot.map.getViewport().zoom,angle:pilot.angle||0,along:s.state.along,audio:[...audio]};
    };
  });
  await p.goto(base,{waitUntil:"domcontentloaded",timeout:120000});await ready(p);
  await p.evaluate(()=>prep.open(()=>({name:"Testfahrt",chains:[[[48.777,9.179],[48.777,9.1824],[48.781,9.1824]]]})));
  await p.locator(".nav-prep").getByLabel("Modus").selectOption("bicycle");
  await action("Simulation ohne GPS");
  await p.locator(".nav-bottom").waitFor();
  const advanceAndSettle=async count=>{
    await p.evaluate(count=>advance(count),count);
    await p.waitForFunction(()=>pilot.camera.frame==null);
    return p.evaluate(()=>advance(0));
  };
  await p.evaluate(()=>clearInterval(pilot.timer));
  const start=await advanceAndSettle(2);
  await shot("start");
  console.log(engine,"start",start);
  assert.match(await p.locator(".nav-label").innerText(),/Simulation/);
  const check=async()=>{
    const result=await p.evaluate(anchor=>{
      const boxes=[".nav-compass",".nav-voice"].map(selector=>{
        const el=document.querySelector(selector),r=el.getBoundingClientRect();
        return [r.width,r.height,el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))];
      });
      const dot=document.querySelector(".nav-replay-dot").getBoundingClientRect();
      return {boxes,dx:dot.x+dot.width/2-innerWidth/2,dy:dot.y+dot.height/2-anchor};
    },await anchorY(p));
    console.log(engine,result);
    assert.ok(result.boxes.every(([w,h,hit])=>w>=44&&h>=44&&hit));
    assert.ok(Math.abs(result.dx)<2&&Math.abs(result.dy)<2);
  };
  await check();
  // North-up now has half of the free height ahead. Check the same
  // bicycle range in metres and the original zoom at equivalent height.
  const height=await p.evaluate(()=>pilot.view.bottom.getBoundingClientRect().top-
    pilot.view.head.getBoundingClientRect().bottom);
  const equivalent=start.zoom+Math.log2((height*5/6-12)/(height/2-12));
  assert.equal(start.span,125);
  assert.ok(Math.abs((height/2-12)*156543.03392*Math.cos(48.777*Math.PI/180)/2**start.zoom-125)<.1);
  assert.ok(equivalent>18&&equivalent<19);assert.equal(start.angle,0);
  assert.equal(start.audio.length,2);assert.equal(start.audio[0],"Simulation");assert.match(start.audio[1],/Links halten/);
  await action("Bewegungsrichtung oben");
  const near=await advanceAndSettle(42);
  console.log(engine,"turn",near);
  assert.ok(Math.abs(near.angle-90)<1&&near.zoom>start.zoom);
  await shot("turn");await check();
  await action("Pausieren");
  assert.deepEqual(await p.evaluate(()=>advance(3)),near);
  await action("Fortsetzen");
  await p.evaluate(()=>advance(5));
  assert.equal(await p.evaluate(()=>audio.filter(t=>t==="Links halten").length),1);
  await action("Sprachführung stummschalten");
  await p.evaluate(()=>{
    window.angles=[];
    const paint=pilot.camera.paint.bind(pilot.camera);
    pilot.camera.paint=frame=>{angles.push(frame.angle);paint(frame);};
  });
  const corner=await advanceAndSettle(5);
  assert.ok(Math.abs(corner.angle)<4&&await p.evaluate(()=>angles.some(a=>a>1&&a<89)));
  const north=await advanceAndSettle(8);
  assert.ok(Math.abs(north.angle)<4&&north.span===start.span&&north.zoom<near.zoom);
  await action("Streckenübersicht");
  const overview=await p.evaluate(()=>advance(0));
  const free=await p.evaluate(()=>advance(3));
  assert.equal(free.angle,0);assert.equal(free.zoom,overview.zoom);
  assert.ok(free.along>overview.along);
  await action("Simulierte Position zentrieren");
  const after=await advanceAndSettle(4);
  console.log(engine,"after",after);
  assert.ok(Math.abs(after.angle)<1&&after.span===start.span&&after.zoom<near.zoom);
  await check();
  await resizeViewport(p,1180,820,500);
  await check();await shot("tablet");
  await action("Nord oben");
  await p.evaluate(()=>advance(45));
  assert.equal(await p.evaluate(()=>audio.length),4);
  await action("Sprachführung einschalten");
  await p.evaluate(()=>advance(80));
  assert.equal(await p.evaluate(()=>s.state.state),"arrived");
  assert.deepEqual(await p.evaluate(()=>audio.slice(4)),["Sprachführung aktiviert","Ziel","Ziel erreicht"]);
  await action("Ankunft bestätigen");
  await p.locator(".nav-pilot").waitFor({state:"detached"});
  assert.deepEqual(await p.evaluate(async()=>[watches,requests,await s.saved(),pilot.angle]),[0,0,null,0]);
  assert.deepEqual(errors,[]);
  console.log(engine,"PASS simulation");
}
module.exports={simulation};
if(require.main===module)(async()=>{
  for(const name of ["chromium","webkit"]){
    const browser=await require("playwright")[name].launch();
    try{
      const ctx=await browser.newContext({hasTouch:true,viewport:{width:390,height:844}});
      await simulation(ctx,name,process.env.PIN2MAP_TEST_URL,process.env.PIN2MAP_NAV_ARTIFACTS);
    }catch(error){console.error(error);process.exitCode=1;}
    finally{await browser.close();}
  }
})();
