"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const path=require("node:path");
const {setup}=require("./offline-map-pilot-browser.cjs");

async function scenario(browser,engine,base,folder){
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:"block"});
  try{
    const page=await context.newPage();
    const errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    await context.route("https://tile.openstreetmap.org/**",r=>r.abort());
    await context.route("https://tiles.openfreemap.org/**",r=>r.abort());
    await page.addInitScript(()=>{
      Object.defineProperty(window,"Pin2MapOfflineMapManager",{configurable:true,set(Type){
        Object.defineProperty(window,"Pin2MapOfflineMapManager",{value:class extends Type{
          constructor(...args){super(...args);window.manager=this;}
        }});
      }});
      Object.defineProperty(window,"Pin2MapOpenFreeMapBasemap",{configurable:true,set(Type){
        Object.defineProperty(window,"Pin2MapOpenFreeMapBasemap",{value:class extends Type{
          constructor(...args){super(...args);window.renderer=this;}
        }});
      }});
    });
    const shot=async label=>{
      if(!folder)return;
      await fs.mkdir(folder,{recursive:true});
      await page.screenshot({path:path.join(folder,engine+"-grid-"+label+".png")});
    };
    await page.goto(base,{waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
    const unsupported=await syntheticMap(page);
    console.log(engine,"transport",unsupported);
    const menu=page.locator("#basemapButton"),open=page.locator("#basemapOffline");
    const close=page.locator(".offline-grid-head button:last-child"),cells=page.locator(".offline-grid-cell:not(.clipped)");
    await menu.click();await open.scrollIntoViewIfNeeded();await shot("menu");await open.click();await close.waitFor();
    assert.match(await page.locator(".offline-grid-message").innerText(),/OpenFreeMap/);
    await close.click();
    await menu.click();await page.locator('[data-basemap="openfreemap-bright"]').click();
    await page.waitForFunction(()=>window.renderer?.current?.layer);
    await page.evaluate(()=>{window.before=manager.map.getViewport();manager.connection.transport=()=>"unknown";});
    await menu.click();await open.click();await cells.first().waitFor();
    await page.waitForFunction(()=>manager.packages&&!manager.packages.length);
    assert.equal(await page.locator("#basemapMenu").isVisible(),false);
    assert.ok(await page.evaluate(()=>JSON.stringify(before)===JSON.stringify(manager.map.getViewport())));
    const action=page.locator(".offline-grid-action");
    assert.equal(await page.locator(".offline-grid-head button").count(),2);
    assert.ok(await action.isDisabled());
    const first=cells.first();
    assert.deepEqual(await first.evaluate(e=>[e.field.z,e.field.width,e.field.part.detail.length]),[13,256,4]);
    await shot("initial");
    await page.evaluate(()=>{manager.connection.mode="wifi";});
    await first.tap();
    await page.waitForFunction(()=>manager.queue.plans.get("bright").selection.size===1);
    assert.equal(await page.locator(".offline-detail").count(),0);
    assert.equal(await page.evaluate(()=>calls.length),0);
    await shot("selected");
    await action.click();
    await page.getByText(/WLAN nicht sicher erkannt/).waitFor();
    assert.equal(await page.evaluate(()=>calls.length),0);
    await page.evaluate(()=>{manager.connection.mode="ask";manager.grid.notice("");});
    await page.waitForTimeout(360);
    await first.tap();
    await page.waitForFunction(()=>!manager.queue.plans.get("bright").selection.size);
    assert.equal(await page.locator(".offline-detail").count(),0);
    assert.equal(await page.evaluate(()=>calls.length),0);
    await page.evaluate(()=>{window.hold=true;});
    const point=await first.boundingBox();
    await page.mouse.move(point.x+40,point.y+40);
    await page.mouse.down();await page.waitForTimeout(540);await page.mouse.up();
    await page.mouse.down();await page.mouse.move(point.x+84,point.y+60,{steps:10});await page.mouse.up();
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(()=>calls.length),0);
    await page.evaluate(()=>manager.map.setView({center:{lat:48.777,lng:9.179},zoom:13},{animate:false}));
    await page.waitForTimeout(250);
    await first.dblclick();
    await page.waitForTimeout(430);
    assert.equal(await page.evaluate(()=>calls.length),0);
    await page.mouse.move(203,431);
    await page.mouse.wheel(0,-390);
    await page.waitForTimeout(900);
    const wheel=await page.evaluate(()=>[manager.map.getViewport().zoom,calls.length]);
    console.log(engine,"wheel",wheel);assert.equal(wheel[1],0);
    if(engine==="chromium"){
      const cdp=await context.newCDPSession(page);
      const touch=(type,delta)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:delta?[{x:190,y:400-delta,id:1},{x:190,y:400+delta,id:2}]:[]});
      await touch("touchStart",60);await touch("touchMove",88);await touch("touchMove",133);await touch("touchEnd",0);
    }else{
      await first.evaluate(el=>{
        const send=(type,id)=>el.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:"touch",pointerId:id,
          isPrimary:id===1,clientX:el.getBoundingClientRect().x+40,clientY:el.getBoundingClientRect().y+40}));
        send("pointerdown",1);send("pointerdown",2);send("pointerup",2);send("pointerup",1);
      });
    }
    await page.waitForTimeout(700);
    const pinch=await page.evaluate(()=>[manager.map.getViewport().zoom,calls.length]);
    console.log(engine,"pinch / two pointers",pinch);assert.equal(pinch[1],0);
    assert.ok(await action.isDisabled());
    await page.evaluate(()=>manager.map.setView({center:{lat:48.777,lng:9.179},zoom:14},{animate:false}));
    await page.waitForFunction(()=>manager.map.offlineCamera().zoom===14);
    await page.waitForTimeout(320);
    const at=y=>page.locator('.offline-grid-cell[data-id="ofm_planet_bright_14_8609_'+y+'"]');
    const primary=at(5641),second=at(5642);
    await primary.tap();await second.tap();
    await page.waitForFunction(()=>manager.queue.plans.get("bright").selection.size===2);
    assert.equal(await page.evaluate(()=>calls.length),0);
    await shot("queue");
    await action.dblclick();
    await page.waitForFunction(()=>manager.queue.active?.status);
    await page.waitForFunction(()=>calls.some(c=>c.endsWith(".pbf")));
    await shot("active");
    const secondary=await context.newPage();
    await secondary.goto(base,{waitUntil:"domcontentloaded"});
    await secondary.waitForFunction(()=>window.Pin2MapOfflineMapService);
    const problem=await secondary.evaluate(async()=>{
      try{await new Pin2MapOfflineMapService({}).lock(()=>{throw Error("lock bypassed");});}
      catch(e){return e.message;}
    });
    console.log(engine,"two windows",problem);
    assert.ok(problem.includes("anderen Fenster"));
    await secondary.close();

    await page.waitForTimeout(450);
    await action.click();
    await page.waitForFunction(()=>manager.queue.paused.size===1&&!manager.queue.active);
    const stopped=await page.evaluate(()=>calls.length);
    await page.evaluate(()=>window.dispatchEvent(new Event("online")));
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(()=>calls.length),stopped);
    assert.equal(await action.innerText(),"Weiter");
    await shot("paused");
    assert.ok(await page.evaluate(async()=>{
      const store=manager.queue.store;
      const recovered=new Pin2MapOfflineMapQueue({store,connection:{watch(){}},change(){}});
      await recovered.restore();
      return recovered.paused.has([...manager.queue.paused.keys()][0])&&!recovered.active&&
        recovered.plans.get("bright").selection.size===2;
    }));
    await second.tap();
    await page.waitForFunction(()=>manager.queue.plans.get("bright").selection.size===1);
    await action.click();
    await page.waitForFunction(()=>manager.queue.active?.status);
    await close.click();
    await page.evaluate(()=>{
      window.hold=false;window.blankFrames=0;
      const check=()=>{
        if(!Array.from(document.querySelectorAll(".maplibregl-canvas")).some(canvas=>{
          for(let n=canvas;n;n=n.parentElement)if(getComputedStyle(n).opacity==="0")return false;
          return true;
        }))blankFrames++;
        window.frame=requestAnimationFrame(check);
      };
      check();
    });
    await page.waitForFunction(()=>!manager.queue.active&&manager.packages.length===1);
    await page.locator("#settingsButton").click();await page.locator("#settingsOfflineMaps").click();
    await page.locator(".offline-entry").click();
    await page.waitForFunction(()=>manager.queue.paused.size===0);
    await second.focus();await page.keyboard.press("Enter");
    await action.click();
    await page.waitForFunction(()=>!manager.queue.active&&manager.packages.length===2);
    await page.waitForFunction(()=>renderer.current?.lease?.group.packages.length===2);
    await page.waitForFunction(()=>!renderer.current.previous);
    assert.equal(await page.evaluate(()=>{cancelAnimationFrame(frame);return blankFrames;}),0);
    assert.equal(await page.locator('.offline-grid-cell[data-state="complete"]').count(),2);
    await primary.tap();
    await page.getByText("Kartenfeld verfügbar",{exact:true}).waitFor();
    await shot("details");
    await page.getByRole("button",{name:"Abbrechen",exact:true}).click();
    for(const [width,height] of [[320,568],[375,667],[390,844],[430,932],[1024,768],[1180,820],[1366,1024],[1280,800]]){
      await page.setViewportSize({width,height});
      await page.waitForFunction(()=>manager.map.offlineCamera().width===innerWidth);
      await page.waitForFunction(()=>{
        const gl=renderer.current.layer.getMaplibreMap();
        return gl.loaded()&&gl.queryRenderedFeatures().some(f=>f.layer.id==="feature");
      });
      await page.waitForTimeout(180);
      const result=await page.locator(".offline-grid-head").evaluate(head=>{
        const [info,action,close]=Array.from(head.children,n=>n.getBoundingClientRect());
        const h=head.getBoundingClientRect();
        const badges=[...document.querySelectorAll(".offline-grid-cell:not(.clipped) .offline-grid-badge")];
        return {width:innerWidth,height:h.height,cells:badges.length,ok:h.left>=0&&h.right<=innerWidth&&
          info.right<=action.left&&action.right<=close.left&&action.width>=44&&action.height>=44&&
          head.children[1].contains(document.elementFromPoint(action.x+22,action.y+22))&&
          head.scrollWidth<=head.clientWidth&&close.width>=44&&close.height>=44&&
          head.lastChild.contains(document.elementFromPoint(close.x+22,close.y+22))&&badges.every(b=>{
            const r=b.getBoundingClientRect();
            return r.top>=h.bottom&&r.bottom<innerHeight&&b.parentNode.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
          })};
      });
      console.log(engine,result);assert.ok(result.ok&&result.cells);
      await shot(String(width));
      // A loaded GL map with queryable features can still composite a blank
      // canvas after resizing. Measure the fixture polygons on the final page.
      const painted=await page.evaluate(async png=>{
        const image=new Image();
        image.src="data:image/png;base64,"+png;
        await image.decode();
        const canvas=document.createElement("canvas");
        canvas.width=image.width;canvas.height=image.height;
        const ctx=canvas.getContext("2d");
        ctx.drawImage(image,0,0);
        const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        let blue=0;
        for(let i=0;i<pixels.length;i+=4)
          if(pixels[i+2]-pixels[i]>84&&pixels[i+2]-pixels[i+1]>68)blue++;
        return blue/(canvas.width*canvas.height);
      },(await page.screenshot()).toString("base64"));
      console.log(engine,"visible fixture after resize",width,painted);
      assert.ok(painted>0.15,"Missing blue map polygons after resize to "+width);
    }
    await close.click();
    await page.waitForFunction(()=>renderer.current.layer.getMaplibreMap().queryRenderedFeatures().some(f=>f.layer.id==="feature"));
    await shot("rendered");
    const local=await page.evaluate(async()=>{
      const active=renderer.current,gl=active.layer.getMaplibreMap(),group=active.lease.group;
      const keys=group.packages.map(p=>p.detail[0]);
      const local=keys.map(key=>group.keys.has("tile/"+key));
      return {local,sprites:gl.listImages(),layers:[...new Set(gl.queryRenderedFeatures().map(f=>f.layer.id))]};
    });
    assert.deepEqual(local.local,[true,true]);
    assert.ok(local.sprites.includes("pilot")&&local.layers.includes("label"));
    await page.setViewportSize({width:950,height:900});
    await page.evaluate(()=>{
      const {group}=renderer.current.lease;
      const [a,b]=group.packages.map(p=>p.center);
      window.detailKeys=group.packages.map(p=>p.detail[0]);
      window.reads=[];calls.length=0;
      const db=manager.queue.store;
      const payload=db.payload.bind(db);
      db.payload=async hash=>{reads.push(hash);return payload(hash);};
      manager.map.setView({center:{lat:(a[0]+b[0])/2,lng:(a[1]+b[1])/2},zoom:15},{animate:false});
    });
    await page.waitForFunction(()=>calls.some(c=>c.includes("/14/"))&&reads.length>=2&&renderer.current.layer.getMaplibreMap().loaded());
    const detail=await page.evaluate(()=>{
      const gl=renderer.current.layer.getMaplibreMap();
      const p=detailKeys.map(k=>k.split("/").map(Number));
      const fromNetwork=calls.filter(url=>detailKeys.some(k=>url.endsWith("/"+k+".pbf")));
      const boxes=manager.packages.map(({center:[lat,lng]})=>{
        const pt=gl.project([lng,lat]);
        return gl.queryRenderedFeatures(pt).map(f=>f.layer.id);
      });
      return {p,boxes,fromNetwork,external:calls.length,reads:reads.length};
    });
    console.log(engine,"detail",detail);
    assert.deepEqual(detail.fromNetwork,[]);
    const [[,ax,ay],[,bx,by]]=detail.p;
    assert.equal(Math.abs(ax-bx)+Math.abs(ay-by),1);
    assert.ok(detail.boxes.every(ids=>ids.includes("feature")));
    await shot("adjacent");
    await page.evaluate(()=>{
      window.broken=true;calls.length=0;
      renderer.current.layer.getMaplibreMap().refreshTiles("openmaptiles");
    });
    await page.waitForFunction(()=>renderer.current.reported&&renderer.current.layer.getMaplibreMap().loaded());
    await page.locator(".offline-gap-mask").waitFor();
    await shot("interrupted");
    const interrupted=await page.evaluate(()=>{
      const gl=renderer.current.layer.getMaplibreMap();
      return {calls:calls.length,parents:reads.length,features:gl.queryRenderedFeatures().length,
        missing:calls.filter(url=>detailKeys.some(k=>url.endsWith("/"+k+".pbf")))};
    });
    console.log(engine,"interrupted",interrupted);
    assert.ok(interrupted.features>0);assert.deepEqual(interrupted.missing,[]);
    await page.evaluate(()=>{window.broken=false;calls.length=0;window.dispatchEvent(new Event("online"));});
    await page.waitForFunction(()=>calls.length&&!renderer.current.reported&&renderer.current.layer.getMaplibreMap().loaded());
    await page.locator(".offline-gap-mask").waitFor({state:"detached"});
    await shot("reconnected");
    await menu.click();await open.click();
    const available=page.locator('.offline-grid-cell[data-state="complete"]:not(.clipped)');
    await available.first().focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button",{name:"Paket löschen",exact:true}).click();
    await page.getByText("Ganzes Paket löschen?",{exact:true}).waitFor();
    await shot("delete");
    await page.getByRole("button",{name:"Abbrechen",exact:true}).click();
    assert.equal(await available.count(),2);
    await available.first().click();
    await page.getByRole("button",{name:"Paket löschen",exact:true}).click();
    await page.evaluate(()=>{
      const previous=manager.grid.notice.bind(manager.grid);
      window.notices=[];manager.grid.notice=text=>{notices.push(text);previous(text);};
    });
    await page.getByRole("button",{name:"Löschen",exact:true}).click();
    await page.waitForFunction(()=>notices.length||manager.packages.length===1);
    console.log("delete",await page.evaluate(async()=>({notices,count:manager.packages.length,stored:(await manager.queue.store.list()).length,
      locks:(await navigator.locks.query()).held.map(l=>l.name),renderer:renderer.current?.lease?.group.packages.length})));
    assert.deepEqual(await page.evaluate(()=>notices),[]);
    await page.waitForFunction(()=>manager.packages.length===1&&renderer.current?.lease?.group.packages.length===1);
    assert.equal(await available.count(),1);
    await page.keyboard.press("Escape");await close.waitFor({state:"detached"});
    await page.evaluate(async()=>{
      const [lat,lng]=manager.packages[0].center;
      window.count=calls.filter(url=>url==="/planet").length;
      await manager.open([{kind:"corridor",radiusMeters:1000,chains:[[[lat,lng]],[[lat+2,lng+2]]]}]);
    });
    await page.locator(".offline-grid-cell.suggested").first().waitFor();
    assert.ok(await page.evaluate(()=>window.count===calls.filter(url=>url==="/planet").length));
    await shot("corridor");
    const damaged=await page.evaluate(async()=>{
      const [pkg]=manager.packages;
      const store=manager.queue.store;
      const row=pkg.resources.find(r=>r.kind==="tile");
      await store.transaction(["blobs"],"readwrite",({blobs})=>blobs.put({hash:row.hash,data:new ArrayBuffer(row.bytes)}));
      await manager.reload();return pkg.id;
    });
    assert.equal(await available.count(),0,"Damaged data cannot be presented as complete");
    await page.evaluate(()=>{manager.connection.transport=()=>"cellular";});
    await page.locator('.offline-grid-cell.suggested[data-id="'+damaged+'"]:not(.clipped)').tap();
    await action.click();
    assert.equal(await page.locator(".offline-detail").count(),0);
    await page.waitForFunction(()=>!manager.queue.active&&manager.packages[0].available);
    assert.equal(await available.count(),1);
    assert.deepEqual(await page.evaluate(()=>manager.packages.map(pkg=>pkg.id)),[damaged]);
    assert.ok(await page.evaluate(()=>manager.connection.mode==="always"&&!manager.connection.session));
    await close.click();
    await page.waitForFunction(()=>renderer.current?.layer?.getMaplibreMap().loaded());
    await largeField(page,engine,shot,menu,open,action,close);
    await menu.click();await page.locator('[data-basemap="street"]').click();
    await page.waitForFunction(()=>!renderer.current);
    await page.reload({waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
    assert.equal(await page.evaluate(()=>manager.connection.session??null),null);
    await page.evaluate(()=>{
      manager.map.setView({center:{lat:39,lng:8},zoom:3},{animate:false});
      Object.defineProperty(navigator,"onLine",{value:false,configurable:true});
    });
    await menu.click();await page.locator('[data-basemap="openfreemap-positron"]').click();
    const world=page.locator('.offline-gap-mask[data-overview="true"]');
    await world.waitFor();
    await page.locator(".leaflet-control-attribution").getByText("Natural Earth",{exact:true}).waitFor();
    const colors=await world.evaluate(c=>{
      const pixels=c.getContext("2d").getImageData(0,0,c.width,c.height).data;
      return new Set(new Uint32Array(pixels.buffer)).size;
    });
    assert.ok(colors>40);
    await shot("world");
    console.log(engine,"OFM03 multi-package",local,"world",colors);
    assert.deepEqual(errors,[]);
  }finally{await context.close();}
}
// Account a synthetic Content-Length larger than the decoded test vector.
// Only the download port sees this fixture. Normal renderer traffic is separate.
async function largeField(page,engine,shot,menu,open,action,close){
  await page.setViewportSize({width:320,height:568});
  const id=await page.evaluate(()=>{
    const f=Pin2MapOfflineMapGrid.cell("bright",10,513,514);
    manager.map.setView({center:{lat:f.center[0],lng:f.center[1]},zoom:10},{animate:false});
    window.downloads=[];
    manager.queue.request=async(url,options)=>{
      const response=await fetch(url,options);
      downloads.push(new URL(url).pathname);
      if(url.includes("/planet/"))response.headers.set("Content-Length","200000");
      return response;
    };
    return f.id;
  });
  await menu.click();await open.click();
  const field=page.locator('.offline-grid-cell[data-id="'+id+'"]');
  await field.tap();
  await page.waitForFunction(()=>manager.queue.plans.get("bright").selection.size===1);
  assert.equal(await page.evaluate(()=>downloads.length),0);
  await action.dblclick();
  await page.waitForFunction(()=>manager.queue.active?.budget.tiles>3);
  await shot("block-active");
  await close.click();
  await menu.click();await open.click();
  await page.waitForFunction(()=>!manager.queue.active&&manager.queue.paused.size===1,null,{timeout:100000});
  const first=await page.evaluate(async()=>{
    const [state]=await manager.queue.store.unfinished();
    return {budget:state.budget,count:downloads.length,installed:manager.packages.length,partial:state.resources.length};
  });
  console.log(engine,"block 1",first);
  assert.equal(first.installed,3);
  assert.ok(first.budget.bytes>48000000&&first.budget.bytes<=50000000&&first.partial>8);
  assert.equal(await field.evaluate(e=>e.coverage.state),"partial");
  assert.equal(await action.innerText(),"Weiter");
  await shot("block-end");
  await page.evaluate(()=>window.dispatchEvent(new Event("online")));
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(()=>downloads.length),first.count);
  await action.click();
  await page.waitForFunction(()=>!manager.queue.active&&manager.packages.length===5,null,{timeout:100000});
  const result=await page.evaluate(async()=>{
    const tiles=downloads.filter(path=>path.startsWith("/planet/"));
    const db=manager.queue.store;
    for(const pkg of manager.packages)await db.verify(pkg);
    return {tiles:tiles.length,different:new Set(tiles).size,unfinished:(await db.unfinished()).length,
      sizes:manager.packages.map(p=>p.detail.length).sort((a,b)=>a-b)};
  });
  console.log(engine,"block 2",result);
  assert.deepEqual(result,{tiles:344,different:344,unfinished:0,sizes:[1,64,64,64,64]});
  assert.equal(await field.evaluate(e=>e.coverage.state),"complete");
  assert.ok(await action.isDisabled());
  assert.equal(await page.locator(".offline-grid-message").textContent(),"");
  await shot("block-complete");
  await close.click();
}
async function syntheticMap(page){
    const archive=await setup(page,{archiveOnly:true});
    return page.evaluate(async archive=>{
      const {manifests,payloads}=await Pin2MapOfflineMapArchive.read(
        new Blob([Uint8Array.from(atob(archive),c=>c.charCodeAt(0))]),Pin2MapOfflineMapLibrary.digest);
      const data=key=>payloads.get(manifests[0].resources.find(row=>row.key===key).hash);
      const plan=Pin2MapOfflineMapPlan;
      const style=JSON.parse(await data("style").text());
      style.sources={openmaptiles:{type:"vector",url:plan.host+"/planet"}};
      style.sprite=plan.host+"/sprites/ofm_test/ofm";
      style.glyphs=plan.host+"/fonts/{fontstack}/{range}.pbf";
      for(const layer of style.layers){
        if(layer.source)layer.source="openmaptiles";
        if(layer.layout)layer.layout["text-font"]=["Noto Sans Regular"];
      }
      window.calls=[];window.hold=false;window.broken=false;
      const original=window.fetch;
      window.fetch=async (input,options={})=>{
        const url=input.url||String(input);
        if(!url.startsWith(plan.host+"/"))return original(input,options);
        const key=new URL(url).pathname;
        if(!options.referrerPolicy&&key.startsWith("/styles/"))
          return new Response(JSON.stringify({version:8,sources:{},layers:[style.layers[0]]}));
        calls.push(key);
        if(window.hold&&key.endsWith(".pbf")){
          while(window.hold){options.signal?.throwIfAborted();await new Promise(r=>setTimeout(r,20));}
        }
        if(window.broken)throw new TypeError("fixture offline");
        if(key==="/planet")return new Response(JSON.stringify({minzoom:0,maxzoom:14,
          tiles:[plan.host+"/planet/20261227_080001_pt/{z}/{x}/{y}.pbf"]}));
        if(key.startsWith("/styles/"))return new Response(JSON.stringify(style));
        if(key.startsWith("/sprites/"))return new Response(data("sprite"+key.split("/").pop().slice(3)));
        if(key.startsWith("/fonts/"))return new Response(data("glyph/Pilot/0-255"));
        if(!key.startsWith("/planet/"))throw Error("unexpected "+key);
        const response=new Response(data("tile/0/0/0"),{headers:{
          "Cache-Control":"max-age=315360000, public","Content-Type":"application/vnd.mapbox-vector-tile"}});
        Object.defineProperty(response,"url",{value:url});
        return response;
      };
      manager.map.setView({center:{lat:48.777,lng:9.179},zoom:13},{animate:false});
      return manager.connection.transport();
    },archive);
}
module.exports=scenario;
module.exports.syntheticMap=syntheticMap;
if(require.main===module)(async()=>{
  for(const name of process.argv.slice(2).length?process.argv.slice(2):["chromium","webkit"]){
    const browser=await require("playwright")[name].launch(name==="chromium"?{args:["--enable-unsafe-swiftshader"]}:{});
    try{await scenario(browser,name,process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8769/",process.env.PIN2MAP_OFM_ARTIFACTS);}
    finally{await browser.close();}
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
