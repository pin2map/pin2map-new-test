"use strict";

const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const {createServer}=require("node:http");
const path=require("node:path");
const {setTimeout:delay}=require("node:timers/promises");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
const artifacts=process.env.PIN2MAP_OFM_ARTIFACTS;
const live=process.env.PIN2MAP_OFM_LIVE==="1";
const provider="https://tiles.openfreemap.org";
const styles=["liberty","bright","positron"];
const tile=Buffer.from("GiMKBGFyZWESFggBGAMiEAnMCMwIGowuAACMLosuAA8ogCB4Ag==","base64");
const ready=page=>page.locator('html[data-pin2map-ready="true"]').waitFor({state:"attached"});
const shade='<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="100%" height="100%" fill="#ddd"/><path d="M0 0h128v256H0z" fill="#222"/></svg>';

async function instrument(context){
  await context.addInitScript(()=>{
    Object.defineProperty(window,"Pin2MapOpenFreeMapBasemap",{configurable:true,set(Type){
      Object.defineProperty(window,"Pin2MapOpenFreeMapBasemap",{value:class extends Type{
        constructor(map){super(map);window.ofmBackground=this;}
      }});
    }});
  });
}
async function choose(page,id){
  const menu=page.locator("#basemapMenu");
  if(await menu.isHidden())await page.locator("#basemapButton").click();
  await menu.locator('[data-basemap="'+id+'"]').click();
  assert.equal(await menu.locator('[data-basemap="'+id+'"]').getAttribute("aria-pressed"),"true");
}
async function rendered(page){
  await page.waitForFunction(()=>{
    const renderer=window.ofmBackground?.current?.layer?.getMaplibreMap();
    return renderer?.isStyleLoaded()&&renderer.queryRenderedFeatures().some(f=>!!f.sourceLayer);
  },null,{timeout:35000});
}
async function waitForSavedBasemap(page,id){
  const until=Date.now()+10000;
  let saved;
  do{
    saved=await page.evaluate(async()=>{
      const store=await Pin2MapIndexedDBProjectStore.open();
      try{return (await store.loadProject())?.basemap;}finally{store.close();}
    });
    if(saved===id)return;
    await delay(50);
  }while(Date.now()<until);
  assert.equal(saved,id,"Persisted basemap before reload");
}
async function screenshot(page,tag){
  if(!artifacts)return;
  await fs.mkdir(artifacts,{recursive:true});
  await page.screenshot({path:path.join(artifacts,tag+".png")});
}
async function assertVisibleShadedFeatures(page){
  await page.waitForFunction(()=>[...document.querySelectorAll(".leaflet-p2mEsriRelief-pane img.leaflet-tile-loaded")]
    .some(image=>image.naturalWidth>0));
  const visibleShades=await page.evaluate(async png=>{
    const image=new Image();
    image.src="data:image/png;base64,"+png;
    await image.decode();
    const canvas=Object.assign(document.createElement("canvas"),{width:image.width,height:image.height});
    const context=canvas.getContext("2d");
    context.drawImage(image,0,0);
    const colors=context.getImageData(65,85,image.width-130,image.height-170).data;
    let dark=0,light=0;
    for(let i=0;i<colors.length;i+=4){
      const [r,g,b]=[colors[i],colors[i+1],colors[i+2]];
      if(b-r>42&&b-g>=17&&r>=48&&r<=76){
        if(r<60)dark++;else light++;
      }
    }
    const pixels=colors.length/4;
    return {dark:dark/pixels,light:light/pixels};
  },(await page.screenshot()).toString("base64"));
  assert.ok(visibleShades.dark>.01&&visibleShades.light>.01,
    "Vector polygons remain visible in both parts of the hillshade tiles "+JSON.stringify(visibleShades));
}
async function seedObjects(page){
  await page.evaluate(async()=>{
    const store=await Pin2MapIndexedDBProjectStore.open();
    const p=Pin2MapProjectModel.defaultProject();
    p.basemap="humanitarian";p.viewport={lat:48.7912,lng:9.2094,zoom:16};
    for(const [index,kind] of ["pin","area","lake","river","track"].entries()){
      const lat=48.7912+(index%2===0?.0012:-.0012),lng=9.2042+index*.0026;
      const item={id:"ofm-"+kind,name:"OFM "+kind,kind,lat,lng,layerId:"private",note:"**Prüfnotiz**"};
      if(kind==="pin")p.pins.push(item);
      else if(kind==="track"||kind==="river"){
        item.chains=[[[lat-.00025,lng-.00034],[lat,lng],[lat+.00025,lng+.00034]]];
        p.rivers.push(item);
      }else{
        item.geometry={type:"Polygon",coordinates:[[
          [lng-.00025,lat-.00017],[lng+.00025,lat-.00017],[lng+.00025,lat+.00017],
          [lng-.00025,lat+.00017],[lng-.00025,lat-.00017]
        ]]};
        p.areas.push(item);
      }
    }
    try{await store.saveProject(p);}finally{store.close();}
  });
  await page.reload({waitUntil:"domcontentloaded"});await ready(page);
  assert.equal(await page.locator('[data-basemap="street"]').getAttribute("aria-pressed"),"true");
}
async function hitObjects(page){
  const map=page.locator("#map");
  for(const [selector,kind] of [
    [".pin-icon","pin"],[".p2m-area-name-wrap","area"],[".p2m-area-name-wrap","lake"],
    [".p2m-river-name-wrap","river"],[".project-track-endpoint.is-start","track"]
  ]){
    const wrapper=map.locator(selector);
    const target=kind==="area"||kind==="lake"
      ?wrapper.nth(kind==="area"?0:1).locator(".p2m-feature-marker")
      :kind==="river"?wrapper.first().locator(".p2m-feature-marker"):wrapper.first();
    await target.click();
    const opened=page.locator(kind==="pin"?"#pinPanel":"#geometryEditor");
    await opened.waitFor();
    assert.equal(await page.locator(kind==="pin"?"#pinName":"#geometryName").inputValue(),"OFM "+kind);
    await page.locator(kind==="pin"?"#closePin":".geometry-ok").click();
    await opened.waitFor({state:"hidden"});
  }
}
async function mapPinStillWorks(page){
  await page.locator("#map .pin-icon").first().click();
  assert.equal(await page.locator("#pinName").inputValue(),"OFM pin");
  await page.locator("#closePin").click();
}
async function panWithBackground(page){
  const before=await page.evaluate(()=>ofmBackground.map.getCenter());
  await page.mouse.move(130,90);
  await page.mouse.down();
  await page.mouse.move(220,118,{steps:8});
  await page.mouse.up();
  await page.waitForFunction(initial=>Math.abs(ofmBackground.map.getCenter().lng-initial.lng)>.0001,before);
  await page.evaluate(initial=>ofmBackground.map.setView(initial,16,{animate:false}),before);
}
async function scenario(browser,engine,width,height){
  const context=await browser.newContext({viewport:{width,height},hasTouch:width<1000});
  await instrument(context);
  const external=[],hot=[],responses=new Map();
  let failStyle=false,failTiles=false;
  // Tile work may originate in the GL worker, which is outside WebKit's page route interception.
  const fixture=live?null:createServer((request,response)=>{
    const headers={"Access-Control-Allow-Origin":"*","Cache-Control":"no-store"};
    if(request.url.startsWith("/hillshade/")){
      response.writeHead(200,{...headers,"Content-Type":"image/svg+xml"});
      response.end(shade);
      return;
    }
    if(request.url.startsWith("/styles/")){
      const id=styles.indexOf(request.url.split("/").pop());
      response.writeHead(failStyle?503:200,{...headers,"Content-Type":"application/json"});
      response.end(failStyle?"Unavailable":JSON.stringify({version:8,
        sources:{fixture:{type:"vector",tiles:["http://127.0.0.1:"+fixture.address().port+"/{z}/{x}/{y}.pbf"],maxzoom:16}},
        layers:[{id:"background",type:"background",paint:{"background-color":"#eeddaa"}},
          {id:"fixture",source:"fixture","source-layer":"area",type:"fill",paint:{"fill-color":["#119988","#8844ba","#3676a5"][id]}}]}));
      return;
    }
    response.writeHead(failTiles?503:200,{...headers,"Content-Type":"application/vnd.mapbox-vector-tile"});
    response.end(failTiles?"Unavailable":tile);
  });
  if(fixture){
    await new Promise(resolve=>fixture.listen(0,"127.0.0.1",resolve));
    // The test server supplies real CORS responses to both page and worker.
    await context.addInitScript(({provider,origin})=>{
      const imageSource=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,"src");
      Object.defineProperty(HTMLImageElement.prototype,"src",{...imageSource,set(uri){
        const isHillshade=typeof uri==="string"&&uri.startsWith("https://services.arcgisonline.com/")&&uri.includes("/World_Hillshade/");
        imageSource.set.call(this,isHillshade?origin+"/hillshade"+new URL(uri).pathname:uri);
      }});
      const native=window.fetch;
      window.fetch=function(input,options){
        const uri=typeof input==="string"?input:input instanceof URL?input.href:input?.url;
        if(!uri?.startsWith(provider+"/styles/"))return native.call(this,input,options);
        const replacement=origin+new URL(uri).pathname;
        return native.call(this,input instanceof Request?new Request(replacement,input):replacement,options);
      };
    },{provider,origin:"http://127.0.0.1:"+fixture.address().port});
  }
  try{
    const page=await context.newPage();
    page.on("pageerror",error=>console.error(engine,width,error.message));
    page.on("request",r=>{
      if(r.url().startsWith(provider+"/"))external.push(r.url());
      if(r.url().includes("tile.openstreetmap.fr/hot"))hot.push(r.url());
    });
    if(live)page.on("response",response=>{
      if(response.url().startsWith(provider+"/"))responses.set(new URL(response.url()).pathname,response.status());
    });
    await page.goto(base,{waitUntil:"domcontentloaded"});await ready(page);
    if(!live&&width===1280)await seedObjects(page);
    const menu=page.locator("#basemapMenu");
    await page.locator("#basemapButton").click();
    assert.equal(await menu.locator("hr.basemap-group-divider").count(),3);
    assert.deepEqual(await menu.locator("[data-basemap]").evaluateAll(rows=>rows.map(r=>r.dataset.basemap)),
      ["street","osm-de","international","topo",...styles.map(id=>"openfreemap-"+id),"satellite"]);
    const menuBox=await menu.boundingBox();
    assert.ok(menuBox.y>=0&&menuBox.y+menuBox.height<=height);
    const menuScroll=await menu.evaluate(el=>({current:el.clientHeight,full:el.scrollHeight}));
    if(height===568)assert.ok(menuScroll.full>menuScroll.current);
    console.log(engine,width,height,"menu",JSON.stringify({box:menuBox,scroll:menuScroll,
      row:await menu.locator('[data-basemap="street"]').boundingBox()}));
    await screenshot(page,engine+"-"+width+"-menu-top");
    const relief=menu.locator("#esriReliefToggle");
    await relief.scrollIntoViewIfNeeded();
    assert.equal(await relief.evaluate(el=>document.elementFromPoint(el.getBoundingClientRect().x+2,el.getBoundingClientRect().y+2)===el),true);
    assert.deepEqual(await page.evaluate(()=>[window.scrollX,window.scrollY]),[0,0]);
    assert.equal(await page.locator("#favoritesButton").evaluate(el=>{
      const {x,y,width,height}=el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(x+width/2,y+height/2));
    }),true);
    await screenshot(page,engine+"-"+width+"-menu");
    await choose(page,"street");
    assert.equal(external.length,0);
    assert.equal(await page.locator("script[src*=leaflet-maplibre]").count(),0);

    for(const style of live||width===1280?styles:["positron"]){
      await choose(page,"openfreemap-"+style);
      await rendered(page);
      const credit=page.locator(".leaflet-control-attribution");
      assert.equal(await credit.getByRole("link",{name:"OpenFreeMap",exact:true}).count(),1);
      assert.equal(await credit.getByRole("link",{name:"OpenMapTiles",exact:true}).count(),1);
      assert.equal(await credit.getByRole("link",{name:"OpenStreetMap",exact:true}).count(),1);
      assert.equal(await page.locator(".maplibregl-canvas").count(),1);
      assert.equal(await page.locator(".maplibregl-map").evaluate(el=>getComputedStyle(el).pointerEvents),"none");
      for(const location of live?[[48.7912,9.2094,16,"Villa-Berg"],[48.7869,9.2144,19,"Wohngebiet"]]:[[48.7912,9.2094,16,"fixture"]]){
        const [lat,lng,zoom,label]=location;
        await page.evaluate(({lat,lng,zoom})=>ofmBackground.map.setView([lat,lng],zoom,{animate:false}),{lat,lng,zoom});
        await rendered(page);
        if(live)await page.waitForFunction(()=>ofmBackground.current.layer.getMaplibreMap().areTilesLoaded());
        const metrics=await page.evaluate(()=>{
          const layer=ofmBackground.current.layer, map=ofmBackground.map, gl=layer.getMaplibreMap();
          const c=map.getCenter(),v=gl.getCenter();
          return {difference:Math.abs(c.lat-v.lat)+Math.abs(c.lng-v.lng),zoom:map.getZoom()-gl.getZoom(),
            features:gl.queryRenderedFeatures().map(f=>f.sourceLayer).filter(Boolean)};
        });
        assert.ok(metrics.difference<1e-5);
        assert.equal(metrics.zoom,1);
        assert.ok(metrics.features.length);
        if(live)console.log(engine,style,label,[...new Set(metrics.features)].sort());
        await screenshot(page,engine+"-"+width+"-"+style+"-"+label);
      }
    }
    await page.locator("#basemapButton").click();
    await relief.check();
    await page.keyboard.press("Escape");
    await rendered(page);
    const composite=page.locator(".leaflet-p2mEsriRelief-pane .maplibregl-map");
    assert.equal(await composite.evaluate(el=>getComputedStyle(el).mixBlendMode),"multiply");
    assert.equal(await page.locator(".leaflet-control-attribution").getByText("Relief © Esri",{exact:false}).count(),1);
    for(const a of await page.locator(".leaflet-control-attribution a").all()){
      const box=await a.boundingBox();
      assert.ok(box.x>=0&&box.x+box.width<=width);
    }
    if(!live&&width===1280)await assertVisibleShadedFeatures(page);
    await screenshot(page,engine+"-"+width+"-positron-Schummerung");
    if(!live&&width===1280){
      await panWithBackground(page);
      await hitObjects(page);
    }
    await choose(page,"street");
    assert.equal(await page.locator(".maplibregl-canvas").count(),0);
    assert.equal(await page.locator(".leaflet-control-attribution").getByRole("link",{name:"OpenFreeMap",exact:true}).count(),0);
    if(live){
      await page.locator("#basemapButton").click();
      await relief.uncheck();
      await page.keyboard.press("Escape");
      for(const [lat,lng,zoom,label] of [[48.7912,9.2094,16,"Villa-Berg"],[48.7869,9.2144,19,"Wohngebiet"]]){
        await page.evaluate(({lat,lng,zoom})=>ofmBackground.map.setView([lat,lng],zoom,{animate:false}),{lat,lng,zoom});
        await page.waitForFunction(()=>[...document.querySelectorAll(".leaflet-tile-loaded")].some(i=>i.naturalWidth>0));
        await screenshot(page,engine+"-"+width+"-OSM-"+label);
      }
      for(const style of styles)assert.ok(responses.get("/styles/"+style)<400);
      for(const [kind,pattern] of [["Sprites",/sprite.*(?:png|json)$/i],["Glyphen",/font|glyph/i],
          ["Vektorkacheln",/\/(?:[0-9]+)\/(?:[0-9]+)\/(?:[0-9]+)(?:\.|$)/]]){
        const paths=[...responses].filter(([url,status])=>pattern.test(url)&&status<400);
        assert.ok(paths.length,kind+" wurden im Live-Browser geladen");
        console.log(engine,kind,paths.length,paths[0][0]);
      }
    }else if(width===1280){
      failStyle=true;
      await choose(page,"openfreemap-liberty");
      await page.locator("#notice").filter({hasText:"OpenFreeMap"}).waitFor();
      await choose(page,"street");
      failStyle=false;
      failTiles=true;
      await choose(page,"openfreemap-positron");
      await page.locator("#notice").filter({hasText:"OpenFreeMap"}).waitFor();
      await choose(page,"street");
      failTiles=false;
      await choose(page,"openfreemap-bright");
      await choose(page,"openfreemap-liberty");
      await choose(page,"street");
      assert.equal(await page.locator(".maplibregl-canvas").count(),0);
      // Start from a different saved selection so an earlier Bright write cannot satisfy the reload check.
      await waitForSavedBasemap(page,"street");
      await choose(page,"openfreemap-bright");
      await rendered(page);
      await waitForSavedBasemap(page,"openfreemap-bright");
      await page.reload({waitUntil:"domcontentloaded"});await ready(page);
      const restored=menu.locator('[data-basemap][aria-pressed="true"]');
      assert.equal(await restored.getAttribute("data-basemap"),"openfreemap-bright","Basemap selection after reload");
      await rendered(page);
      if(engine==="chromium"){
        await page.waitForFunction(()=>navigator.serviceWorker.controller,null,{timeout:25000});
        failStyle=true;
        await context.setOffline(true);
        await page.reload({waitUntil:"domcontentloaded"});
        await ready(page);
        assert.equal(await menu.locator('[data-basemap="openfreemap-bright"]').getAttribute("aria-pressed"),"true");
        await page.locator("#notice").filter({hasText:"OpenFreeMap"}).waitFor();
        await mapPinStillWorks(page);
        await choose(page,"street");
        assert.equal(await page.locator(".maplibregl-canvas").count(),0);
        await context.setOffline(false);
        failStyle=false;
      }
      await choose(page,"street");
      await page.evaluate(()=>{
        const get=HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext=function(type,...args){
          if(type==="webgl"||type==="webgl2")return null;
          return get.call(this,type,...args);
        };
        window.restoreGL=()=>{HTMLCanvasElement.prototype.getContext=get;};
      });
      await choose(page,"openfreemap-liberty");
      await page.locator("#notice").filter({hasText:"OpenFreeMap"}).waitFor();
      await choose(page,"street");
      assert.equal(await page.locator(".maplibregl-canvas").count(),0);
      await page.evaluate(()=>window.restoreGL());
      await choose(page,"openfreemap-liberty");
      await rendered(page);
    }
    assert.deepEqual(hot,[]);
    console.log(engine,width,height,"OpenFreeMap",live?"live":"controlled","passed");
  }finally{await context.close();fixture?.close();}
}
(async()=>{
  for(const [engine,browserType] of [["chromium",chromium],["webkit",webkit]]){
    const browser=await browserType.launch(engine==="chromium"?{args:["--enable-unsafe-swiftshader"]}:{});
    try{
      for(const [width,height] of live?[[960,720]]:[[320,568],[768,1024],[1280,800]])
        await scenario(browser,engine,width,height);
      await require("./offline-map-library-browser.cjs")(browser,engine,base,artifacts);
      if(!live){
        await require("./offline-map-upgrade-browser.cjs")(browser,engine,base);
        await require("./offline-map-grid-browser.cjs")(browser,engine,base,artifacts);
      }
    }finally{await browser.close();}
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
