"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const {setup,seed,ready,anchorY}=require("./navigation-storage-browser.cjs");
async function pilotTest(browser,engine,base,folder){
  const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});
  try{
    await ctx.route("https://tile.openstreetmap.org/**",r=>r.abort());
    await ctx.route("https://tiles.openfreemap.org/**",r=>r.abort());
    const page=await ctx.newPage(),errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    await setup(page);
    await page.addInitScript(()=>{
      Object.defineProperty(window,"Pin2MapOpenFreeMapBasemap",{configurable:true,set(Type){
        Object.defineProperty(window,"Pin2MapOpenFreeMapBasemap",{value:class extends Type{
          constructor(...args){super(...args);window.renderer=this;}
        }});
      }});
      window.watches=0;
      Object.defineProperty(navigator,"geolocation",{value:{
        watchPosition(ok,fail){window.receive=ok;window.loss=fail;return ++watches;},
        clearWatch(){watches--;}
      }});
      Object.defineProperty(window,"Pin2MapNavigationPilot",{configurable:true,set(Type){
        Object.defineProperty(window,"Pin2MapNavigationPilot",{value:class extends Type{
          constructor(options){super(options);window.pilot=this;}
        }});
      }});
    });
    await page.goto(base,{waitUntil:"domcontentloaded"});
    await ready(page);
    await page.waitForFunction(()=>window.pilot);
    // At Z19 the old test path lay entirely in the blank margin of the
    // synthetic Z14 polygon. Keep the same distances within its painted part.
    const journey=await seed(page,48.771);
    await page.locator("#basemapButton").click();await page.locator('[data-basemap="openfreemap-bright"]').click();
    await page.evaluate(async journey=>{
      const s=pilot.session;
      const t=Date.now();
      window.now=t;
      s.now=()=>window.now;
      manager.map.setView({center:{lat:48.771,lng:9.179},zoom:16},{animate:false});
      await s.start({journey,style:"bright",seconds:60});
      pilot.show();
      window.send=(m,east=0)=>{
        now+=1000;
        receive({timestamp:now,coords:{latitude:48.771+m/111195,longitude:9.179+east/73200,accuracy:3,speed:1.4}});
      };
      send(0);send(0);
      // The next turn is at 111.2 m. The 85 m horizon is crossed at 83.2 m.
      for(let n=4;n<=28;n+=4)send(n);
    },journey);
    const shot=async label=>{
      if(!folder)return;
      await fs.mkdir(folder,{recursive:true});
      await page.screenshot({path:folder+"/"+engine+"-nav-"+label+".png"});
    };
    assert.equal(await page.evaluate(()=>watches),1);
    assert.equal(await page.evaluate(()=>pilot.session.state.state),"active");
    const mapReady=async()=>{
      await page.waitForFunction(()=>{
        const layer=window.renderer?.current?.layer,gl=layer?.getMaplibreMap();
        const scale=1+2*layer?.options.padding;
        return gl?.loaded()&&Math.abs(gl.getCanvas().clientWidth-innerWidth*scale)<2&&
          Math.abs(gl.getCanvas().clientHeight-innerHeight*scale)<2&&
          gl.queryRenderedFeatures().some(f=>f.layer.id==="feature");
      });
      // WebKit can report loaded geometry before compositing the resized canvas.
      await page.evaluate(()=>new Promise(resolve=>{
        const gl=renderer.current.layer.getMaplibreMap();
        gl.once("idle",()=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
        gl.triggerRepaint();
      }));
    };
    await mapReady();
    const meter=()=>page.evaluate(()=>{
      const view=pilot.view;
      return [view.distance.textContent,view.scale.textContent,view.meter.getAttribute("aria-valuenow"),
        view.meter.getAttribute("aria-valuetext"),view.fill.getBoundingClientRect().height];
    });
    const first=await meter();
    console.log(engine,"first approach",first);
    assert.deepEqual(first,["83 m","85 m","0","83 m verbleibend, Skala 85 m, Beginn bei 83 m",0]);
    await shot("approach-start");
    await page.evaluate(()=>{for(let n=32;n<=68;n+=4)send(n);});
    const middle=await meter();
    assert.deepEqual(middle.slice(0,4),["43 m","85 m","48","43 m verbleibend, Skala 85 m, Beginn bei 83 m"]);
    assert.ok(middle[4]>0);
    const sizes=[[320,568],[375,667],[390,844],[430,932],[1024,768],[1180,820],[1366,1024],[768,1024],[1280,800],[667,375]];
    for(const [width,height] of sizes){
      await page.setViewportSize({width,height});
      await mapReady();
      const measured=await page.evaluate(()=>{
        const rect=sel=>document.querySelector(sel).getBoundingClientRect();
        const meter=rect(".nav-meter"),fill=rect(".nav-fill"),track=rect(".nav-track");
        const visible=[".nav-head",".nav-meter",".nav-bottom",".nav-overview",".nav-options",".nav-voice",".nav-compass","#liveGpsButton","#basemapButton",
          ".pin-zoom-button[data-pin-icon=plus]",".pin-zoom-button[data-pin-icon=minus]",".leaflet-control-attribution"];
        const conflicts=[];
        for(const [i,name] of visible.entries()){
          const a=rect(name);
          if(a.width===0)continue;
          if(a.left<0||a.right>innerWidth+.5||a.top<0||a.bottom>innerHeight+.5)conflicts.push([name,"outside",a.toJSON()]);
          for(const other of visible.slice(i+1)){
            const b=rect(other);
            if(a.right>b.left&&a.left<b.right&&a.bottom>b.top&&a.top<b.bottom)
              conflicts.push([name,other,a.toJSON(),b.toJSON()]);
          }
        }
        const buttons=[...document.querySelectorAll(".nav-button")].map(b=>[b.offsetWidth,b.offsetHeight]);
        const font=sel=>parseFloat(getComputedStyle(document.querySelector(sel)).fontSize);
        const bars=[".nav-head",".nav-bottom"].map(sel=>{
          const {left,width,height}=rect(sel);
          return {left,width,height};
        });
        const marker=manager.map.livePoint.getElement().getBoundingClientRect();
        const point=[marker.x+marker.width/2,marker.y+marker.height/2];
        const bottom=rect(".nav-bottom");
        // Measure the actual credit lines, including wrapping on narrow screens.
        // N4 replaces the former fixed 29px inset with 8px above this area.
        const inset=visualViewport.offsetTop+visualViewport.height-bottom.bottom;
        const clearance=rect(".leaflet-control-attribution").top-bottom.bottom;
        const visibleBar=[...document.querySelectorAll(".nav-bottom *")].every(el=>{
          const box=el.getBoundingClientRect();
          return box.top>=bottom.top&&box.bottom<=bottom.bottom&&box.left>=bottom.left&&box.right<=bottom.right;
        })&&Math.abs(clearance-8)<.5&&inset>=19.5&&
          [...document.querySelectorAll(".nav-bottom button")].every(button=>{
            const r=button.getBoundingClientRect();
            return [.1,.5,.9].every(f=>button.contains(document.elementFromPoint(r.left+r.width/2,r.top+f*r.height)));
          });
        return {point,inset,clearance,visibleBar,conflicts,buttons,bars,fonts:[".nav-distance",".nav-cue",".nav-value",".nav-key"].map(font),
          zoomGap:rect(".nav-bottom").top-rect(".pin-zoom-button[data-pin-icon=minus]").bottom,
          meter:meter.height,fill:fill.height/track.height,gap:track.bottom-fill.bottom,
          span:track.height/rect(".nav-axis").height,offset:track.top-rect(".nav-axis").top,
          expected:Pin2MapNavigationProgress.display(pilot.session.stage,pilot.session.state).fraction};
      });
      console.log(engine,width,JSON.stringify(measured));await shot(String(width));
      assert.deepEqual(measured.conflicts,[]);
      assert.ok(measured.visibleBar,"Whole status bar and both controls must remain reachable");
      assert.ok(Math.abs(measured.point[0]-width/2)<2&&Math.abs(measured.point[1]-(await anchorY(page)))<2,
        "Follow position expected at the selected orientation anchor at "+width+"×"+height+" got "+measured.point);
      assert.ok(measured.meter>=97&&measured.buttons.every(b=>Math.min(...b)>=44));
      assert.ok(Math.abs(measured.fill-measured.expected)<.015&&Math.abs(measured.gap)<.1);
      assert.ok(Math.abs(measured.span-83.195/85)<.001&&Math.abs(measured.offset)<.1);
      const [head,bottom]=measured.bars;
      if(width>=700&&height>=700){
        assert.equal(bottom.left,head.left,"Tablet status and next instruction must align on the left");
        assert.equal(bottom.width,head.width);
        assert.ok(head.width>=500&&head.height>=110&&bottom.height>=80);
        assert.ok(measured.fonts.every((size,i)=>size>=[36,21,22,16][i]));
        assert.ok(measured.buttons.slice(0,2).every(b=>Math.min(...b)>=52));
        assert.ok(measured.zoomGap>=10);
      }else if(width<=430){
        assert.equal(bottom.left,10);
        assert.equal(bottom.width,width-20);
        assert.equal(head.width,Math.min(width-20,392));
        assert.ok(measured.buttons.every(b=>b[0]===44&&b[1]===44));
      }
    }
    for(const [width,height] of [[1024,768],[320,568]]){
      await page.setViewportSize({width,height});
      await mapReady();
      await page.evaluate(()=>{
        document.documentElement.style.fontSize="125%";
        pilot.view.render({cue:{kind:"right",text:"Rechts abbiegen und dem langen Straßenverlauf bis zur Kreuzung folgen",
          source:"Fahrrad · Altes Schloss am historischen Stadttor"},meters:13050,range:1050,
          remaining:1400000,seconds:143560,eta:Date.now(),fraction:0,simulation:true});
      });
      await shot(width===320?"long":"tablet-long");
      const stress=await page.evaluate(()=>{
        const rect=sel=>document.querySelector(sel).getBoundingClientRect();
        return {head:rect(".nav-head").bottom,rail:rect("#basemapButton").top,
          zoom:rect(".pin-zoom-button[data-pin-icon=minus]").bottom,bottom:rect(".nav-bottom").top};
      });
      console.log("large type",engine,width,stress);
      assert.ok(stress.head<=stress.rail&&stress.zoom<=stress.bottom);
      await page.evaluate(()=>{document.documentElement.style.fontSize="";pilot.render();});
    }
    await page.setViewportSize({width:390,height:844});
    await page.locator(".nav-overview").click();
    assert.equal(await page.evaluate(()=>pilot.gps.mode),"free");
    await page.locator("#liveGpsButton").click();
    assert.equal(await page.evaluate(()=>pilot.gps.mode),"follow");
    await page.getByRole("button",{name:"Pausieren",exact:true}).click();
    const before=await page.evaluate(()=>pilot.session.state.along);
    await page.evaluate(()=>send(70));
    assert.equal(await page.evaluate(()=>pilot.session.state.along),before);
    await page.getByRole("button",{name:"Fortsetzen",exact:true}).click();
    await page.evaluate(()=>{send(70);send(71);for(let m=4;m<=32;m+=4)send(71,m);});
    await page.locator(".nav-warning .nav-notice").waitFor();
    assert.ok(await page.locator("path.nav-deviation").isVisible()||await page.locator("path.nav-deviation").count());
    assert.match(await page.locator(".nav-notice").innerText(),/32 m/);
    await shot("off");
    await page.evaluate(()=>{loss({code:2});});
    await page.locator(".nav-notice").getByText(/GPS unterbrochen/).waitFor();
    await page.getByRole("button",{name:"Navigation beenden"}).click();
    await page.getByRole("button",{name:"Beenden",exact:true}).click();
    await page.locator(".nav-pilot").waitFor({state:"detached"});
    assert.equal(await page.evaluate(()=>watches),0);
    assert.equal(await page.evaluate(()=>pilot.session.saved()),null);
    assert.deepEqual(errors,[]);
  }finally{await ctx.close();}
}
module.exports=pilotTest;
if(require.main===module)(async()=>{
  for(const name of ["chromium","webkit"]){
    const browser=await require("playwright")[name].launch({args:name==="chromium"?["--enable-unsafe-swiftshader"]:[]});
    try{await pilotTest(browser,name,process.env.PIN2MAP_TEST_URL,process.env.PIN2MAP_NAV_ARTIFACTS);}
    finally{await browser.close();}
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
