"use strict";

const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const {createServer}=require("node:http");
const path=require("node:path");
const {chromium,webkit}=require("playwright");

const files=[
  "/domain/offline-map-package.js","/adapters/storage/offline-map-library.js",
  "/application/offline-map-archive.js","/adapters/map/offline-map-protocol.js",
  "/assets/maplibre/maplibre-gl.mjs","/assets/maplibre/maplibre-gl-worker.mjs",
  "/assets/maplibre/maplibre-gl.css","/assets/maplibre/leaflet-maplibre-gl.js",
  "/pilot-leaflet.js","/pilot-leaflet.css","/styles.css",
  "/domain/offline-map-inventory.js","/ui/lucide-icons.js","/ui/object-dialog-core.js",
  "/ui/offline-map-library-view.js","/ui/offline-map-library.css"
];
const testPage='<!doctype html><meta charset="utf-8"><title>Offline pilot test</title>'+
  '<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/ui/offline-map-library.css">'+
  '<link rel="stylesheet" href="/pilot-leaflet.css">'+
  '<link rel="stylesheet" href="/assets/maplibre/maplibre-gl.css">'+
  '<div id="map" style="position:absolute;inset:0"></div>'+
  files.filter(file=>file.endsWith(".js")&&!file.endsWith("leaflet-maplibre-gl.js"))
    .map(src=>'<script src="'+src+'"></script>').join("");
const worker=`
const cacheName="offline-map-pilot-shell";
self.addEventListener("install",event=>event.waitUntil(caches.open(cacheName)
  .then(cache=>cache.addAll(${JSON.stringify(["/",...files])})).then(()=>self.skipWaiting())));
self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));
self.addEventListener("fetch",event=>event.respondWith(caches.match(event.request)
  .then(response=>response||Response.error())));
`;
const tile="GiMKBGFyZWESFggBGAMiEAnMCMwIGowuAACMLosuAA8ogCB4Ag==";
const varint=value=>{
  const bytes=[];
  while(value>=128){bytes.push((value%128)+128);value=Math.floor(value/128);}
  return [...bytes,value];
};
const field=(key,data)=>[key,...varint(data.length),...data];
const glyph=Buffer.from(field(10,[
  ...field(10,Buffer.from("Pilot")),...field(18,Buffer.from("0-255")),
  ...field(26,[8,65,...field(18,Array(100).fill(230)),24,4,32,4,40,0,48,8,56,6])
])).toString("base64");

async function setup(page,{archiveOnly=false}={}){
  return page.evaluate(async({tile:encoded,glyph:encodedGlyph,archiveOnly})=>{
    const library=await Pin2MapOfflineMapLibrary.open();
    const tile=new Blob([Uint8Array.from(atob(encoded),char=>char.charCodeAt(0))]);
    const createSprite=async scale=>{
      const canvas=document.createElement("canvas");
      canvas.width=12*scale;canvas.height=12*scale;
      const context=canvas.getContext("2d");
      context.fillStyle="#df5620";context.fillRect(0,0,canvas.width,canvas.height);
      return new Promise(resolve=>canvas.toBlob(resolve));
    };
    const spriteIndex=scale=>new Blob([JSON.stringify({pilot:{x:0,y:0,width:12*scale,height:12*scale,pixelRatio:scale}})]);
    const style=new Blob([JSON.stringify({version:8,
      glyphs:"glyph/{fontstack}/{range}",sprite:"sprite",
      sources:{world:{type:"vector",tiles:["tile/{z}/{x}/{y}"],bounds:[-180,-85,180,85],minzoom:0,maxzoom:0}},
      layers:[{id:"background",type:"background",paint:{"background-color":"#fff"}},
        {id:"feature",type:"fill",source:"world","source-layer":"area",paint:{"fill-color":"#3355df"}},
        {id:"label",type:"symbol",source:"world","source-layer":"area",layout:{
          "icon-image":"pilot","icon-allow-overlap":true,"text-allow-overlap":true,
          "text-field":"A","text-font":["Pilot"],"text-offset":[0,1.5]
        }}]})]);
    const resources=[],payloads=new Map();
    for(const [key,kind,blob] of [
      ["tile/0/0/0","tile",tile],["style","style",style],["license","license",new Blob(["Synthetische Prüfdaten"])],
      ["glyph/Pilot/0-255","glyph",new Blob([Uint8Array.from(atob(encodedGlyph),char=>char.charCodeAt(0))])],
      ["sprite.png","sprite",await createSprite(1)],["sprite.json","sprite-index",spriteIndex(1)],
      ["sprite@2x.png","sprite",await createSprite(2)],["sprite@2x.json","sprite-index",spriteIndex(2)]
    ]){
      const hash=await Pin2MapOfflineMapLibrary.digest(blob);
      resources.push({key,kind,hash,bytes:blob.size});
      payloads.set(hash,blob);
    }
    const manifest={id:"test",name:"Prüfkarte",version:1,origin:"licensed-fixture",revision:"pilot-1",
      date:"2026-12-31",style:"liberty",resources};
    try{
      const file=await Pin2MapOfflineMapArchive.write([manifest,{...manifest,id:"copy"}],
        hash=>payloads.get(hash));
      if(archiveOnly){
        const bytes=new Uint8Array(await file.arrayBuffer());
        return btoa(String.fromCharCode(...bytes));
      }
      const data=await Pin2MapOfflineMapArchive.read(file,Pin2MapOfflineMapLibrary.digest);
      await library.installBatch(data.manifests,data.payloads);
      await library.reserve("reservation",["test"]);
      let rejected=false;
      try{await library.delete(["test","copy"]);}catch{rejected=true;}
      if(!rejected)throw new Error("Reservation did not prevent the entire deletion");
      await library.delete(["copy"]);
      if((await library.list()).length!==1)throw new Error("Unexpected package count");
      await library.rename("test","Offline-Prüfkarte");
      return {uniqueBlobs:data.payloads.size,packages:data.manifests.length};
    }finally{library.close();}
  },{tile,glyph,archiveOnly});
}

async function render(page){
  await page.evaluate(async()=>{
    const renderer=await import("/assets/maplibre/maplibre-gl.mjs");
    renderer.setWorkerUrl("/assets/maplibre/maplibre-gl-worker.mjs");
    window.maplibregl=renderer;
    await new Promise((resolve,reject)=>{
      const script=document.createElement("script");
      script.src="/assets/maplibre/leaflet-maplibre-gl.js";
      script.onload=resolve;
      script.onerror=reject;
      document.head.append(script);
    });
    const library=await Pin2MapOfflineMapLibrary.open();
    const [manifest]=await library.list();
    if(manifest.name!=="Offline-Prüfkarte"||!manifest.reserved)throw new Error("Persistent state missing");
    const lease=await Pin2MapOfflineMapProtocol.prepare(renderer,manifest,library);
    const leaflet=L.map("map").setView([0,0],1);
    const layer=MaplibreGLLeaflet.maplibreGL({style:lease.style,attributionControl:false,fadeDuration:0});
    layer.addTo(leaflet);
    const map=layer.getMaplibreMap();
    window.testLeaflet=leaflet;
    window.testMap=map;
    window.testErrors=[];
    map.on("error",event=>window.testErrors.push(String(event.error)));
  });
  await page.waitForFunction(()=>window.testErrors.length||window.testMap.queryRenderedFeatures({layers:["label"]}).length,
    null,{timeout:15000});
  assert.deepEqual(await page.evaluate(()=>window.testErrors),[]);
  assert.ok(await page.evaluate(()=>window.testMap.queryRenderedFeatures({layers:["feature"]}).length));
  assert.ok(await page.evaluate(()=>window.testMap.queryRenderedFeatures({layers:["label"]}).length));
  assert.ok(await page.evaluate(()=>window.testMap.hasImage("pilot")),"Sprite was decoded by MapLibre");
}

async function exerciseLibrary(page,engine){
  await page.evaluate(async()=>{
    const library=await Pin2MapOfflineMapLibrary.open();
    const [existing]=await library.list();
    library.close();
    const dialog=document.body.appendChild(document.createElement("dialog"));
    dialog.id="pilot-library";
    const view=new Pin2MapOfflineMapLibraryView({dialog,inventory:Pin2MapOfflineMapInventory,
      onImport:()=>{},onExport:()=>{},onDelete:()=>{},onRename:()=>{},onShow:()=>{}});
    view.setPackages([existing,...Array.from({length:500},(_,index)=>({...existing,id:"sample-"+index,
      name:"Testregion "+index,reserved:false}))]);
    dialog.showModal();
  });
  const search=page.getByRole("searchbox",{name:"Kartenpakete suchen"});
  const rows=page.locator("#pilot-library li");
  assert.equal(await rows.count(),501);
  await search.fill("Offline-Prüfkarte");
  assert.equal(await rows.count(),1);
  await page.getByRole("checkbox",{name:"Offline-Prüfkarte auswählen"}).check();
  assert.equal(await page.getByRole("button",{name:"Ausgewählte Karten löschen"}).isDisabled(),true);
  await search.fill("Testregion 299");
  assert.equal(await rows.count(),1);
  assert.equal(await page.locator(".offline-map-footer span").innerText(),"1 ausgewählt");
  await page.getByRole("combobox",{name:"Sortierung"}).selectOption("name");
  await search.fill("");
  assert.equal(await rows.count(),501);
  for(const [width,height] of [[320,568],[390,844],[1024,768],[1280,800]]){
    await page.setViewportSize({width,height});
    const bounds=await page.locator("#pilot-library").boundingBox();
    const footer=await page.locator(".offline-map-footer").boundingBox();
    assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=width&&bounds.y+bounds.height<=height);
    assert.ok(footer.y+footer.height<=height);
    if(process.env.OFM02_PILOT_ARTIFACTS){
      await page.screenshot({path:path.join(process.env.OFM02_PILOT_ARTIFACTS,engine+"-library-"+width+".png")});
    }
  }
  await page.getByRole("button",{name:"Schließen",exact:true}).click();
  assert.equal(await page.locator("#pilot-library").isVisible(),false);
}

async function run(){
  let unavailable=false;
  const requests=[];
  const server=createServer(async(req,res)=>{
    requests.push(req.url);
    if(unavailable){req.socket.destroy();return;}
    if(req.url==="/lock-probe"){
      res.writeHead(200,{"Content-Type":"text/html"});
      res.end('<!doctype html><script src="/adapters/storage/offline-map-library.js"></script>');
      return;
    }
    if(req.url.startsWith("/app/")){
      const local=new URL(req.url,"http://localhost").pathname.slice("/app/".length)||"index.html";
      const extension=path.extname(local);
      const media={".html":"text/html",".css":"text/css",".js":"text/javascript",".mjs":"text/javascript",
        ".webmanifest":"application/manifest+json",".png":"image/png",".svg":"image/svg+xml"};
      try{
        const bytes=local==="leaflet.js"||local==="leaflet.css"
          ?await fs.readFile(require.resolve("leaflet/dist/"+local))
          :await fs.readFile(path.join(__dirname,"..",local));
        const content=local==="index.html"||local==="sw.js"?bytes.toString()
          .replaceAll("https://unpkg.com/leaflet@1.9.4/dist/leaflet","./leaflet"):bytes;
        res.writeHead(200,{"Content-Type":media[extension]||"application/octet-stream"});
        // A v544 worker can return its old HTML with the new network app.js.
        if(req.url==="/app/?previous-shell"){
          res.end(content.split("\n").filter(line=>
            !/offline-map-|settingsOfflineMaps|transferOffline(Import|Export)|offlineMapLibrary/.test(line)).join("\n"));
        }else res.end(content);
      }catch{res.writeHead(404);res.end();}
      return;
    }
    if(req.url==="/"){res.writeHead(200,{"Content-Type":"text/html"});res.end(testPage);return;}
    if(req.url==="/worker.js"){res.writeHead(200,{"Content-Type":"text/javascript"});res.end(worker);return;}
    if(!files.includes(req.url)){res.writeHead(404);res.end();return;}
    const file=req.url==="/pilot-leaflet.js"?require.resolve("leaflet/dist/leaflet.js"):
      req.url==="/pilot-leaflet.css"?require.resolve("leaflet/dist/leaflet.css"):path.join(__dirname,"..",req.url);
    const contents=await fs.readFile(file);
    res.writeHead(200,{"Content-Type":req.url.endsWith(".css")?"text/css":"text/javascript"});
    res.end(contents);
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  try{
    const url="http://127.0.0.1:"+server.address().port;
    for(const type of [chromium,webkit]){
      unavailable=false;
      const browser=await type.launch(type===chromium?{args:["--enable-unsafe-swiftshader"]}:{});
      try{
        const previous=await browser.newPage({serviceWorkers:"block"});
        const errors=[];
        previous.on("pageerror",error=>errors.push(error.message));
        await previous.route("**/*",route=>route.request().url().startsWith(url+"/")?route.continue():route.abort());
        await previous.goto(url+"/app/?previous-shell");
        assert.equal(await previous.locator("#offlineMapLibrary").count(),0);
        await previous.locator('html[data-pin2map-ready="true"]').waitFor({state:"attached",timeout:10000})
          .catch(error=>{throw new Error(errors.join(", ")||error.message);});
        assert.deepEqual(errors,[]);
        assert.ok(await previous.locator("#refreshButton").isEnabled());
        await previous.locator("#settingsButton").click();
        assert.ok(await previous.locator("#settingsPanel").isVisible());
        await previous.close();
        console.log(type.name()+": previous shell remains usable during update");
        const page=await browser.newPage({viewport:{width:390,height:560}});
        await page.goto(url);
        await page.evaluate(()=>navigator.serviceWorker.register("/worker.js"));
        await page.waitForFunction(()=>navigator.serviceWorker.controller);
        assert.deepEqual(await setup(page),{uniqueBlobs:8,packages:2});
        requests.length=0;
        unavailable=true;
        await page.reload();
        await render(page);
        if(process.env.OFM02_PILOT_ARTIFACTS){
          const folder=process.env.OFM02_PILOT_ARTIFACTS;
          await fs.mkdir(folder,{recursive:true});
          await page.screenshot({path:path.join(folder,type.name()+"-offline-detail.png")});
        }
        await page.evaluate(()=>window.testLeaflet.setZoom(3,{animate:false}));
        await page.waitForFunction(()=>window.testMap.getZoom()===2&&
          window.testMap.queryRenderedFeatures({layers:["feature"]}).length);
        if(process.env.OFM02_PILOT_ARTIFACTS){
          const folder=process.env.OFM02_PILOT_ARTIFACTS;
          await fs.mkdir(folder,{recursive:true});
          await page.screenshot({path:path.join(folder,type.name()+"-offline.png")});
        }
        await exerciseLibrary(page,type.name());
        assert.ok(!requests.some(url=>url.includes("openfreemap")));
        console.log(type.name()+": Leaflet-Reload ohne erreichbaren Testursprung, lokale Kachel, Symbole, Glyphen, Overzoom, Archiv, Deduplikation und Reservierung OK");
        unavailable=false;
        const appContext=await browser.newContext({viewport:{width:390,height:650}});
        const app=await appContext.newPage();
        await app.addInitScript(()=>{
          Object.defineProperty(window,"Pin2MapOpenFreeMapBasemap",{configurable:true,set(Type){
            Object.defineProperty(window,"Pin2MapOpenFreeMapBasemap",{value:class extends Type{
              constructor(map){super(map);window.ofmBackground=this;}
            }});
          }});
        });
        await appContext.route("**/*",route=>route.request().url().startsWith(url)?route.continue():route.abort());
        const ready=()=>app.locator('html[data-pin2map-ready="true"]').waitFor({state:"attached"});
        const library=app.locator("#offlineMapLibrary");
        const localMap=()=>app.waitForFunction(()=>{
          const map=window.ofmBackground?.current?.layer?.getMaplibreMap();
          return map?.getStyle()?.sources?.world?.tiles?.[0]?.startsWith("p2mofm://")&&
            map.queryRenderedFeatures({layers:["feature"]}).length>0;
        });
        await app.goto(url+"/app/");await ready();
        await app.waitForFunction(()=>navigator.serviceWorker.controller);
        const archive=Buffer.from(await setup(app,{archiveOnly:true}),"base64");
        await app.locator("#transferButton").click();
        await app.locator("#transferOfflineImport").click();
        await library.locator('input[type="file"]').setInputFiles({
          name:"pruefkarte.p2mmap",mimeType:"application/octet-stream",buffer:archive
        });
        await library.getByText("2 Pakete",{exact:false}).waitFor();
        await library.getByRole("checkbox",{name:"Prüfkarte auswählen",exact:true}).first().check();
        const downloaded=app.waitForEvent("download");
        await library.getByRole("button",{name:"Ausgewählte Karten exportieren",exact:true}).click();
        const exported=await downloaded;
        assert.equal(exported.suggestedFilename(),"Prüfkarte.p2mmap");
        await library.locator('input[type="file"]').setInputFiles(await exported.path());
        await library.locator('p[role="status"]').waitFor({state:"hidden"});
        if(process.env.OFM02_PILOT_ARTIFACTS)
          await app.screenshot({path:path.join(process.env.OFM02_PILOT_ARTIFACTS,type.name()+"-app-library.png")});
        await library.getByRole("button",{name:"Prüfkarte auf Karte anzeigen",exact:true}).first().click();
        await localMap();
        const secondTab=await app.context().newPage();
        await secondTab.goto(url+"/lock-probe",{waitUntil:"domcontentloaded"});
        try{
          assert.equal(await secondTab.evaluate(async()=>{
            const store=await Pin2MapOfflineMapLibrary.open({scope:"/app/"});
            try{
              await store.delete(["test","copy"]);
              return false;
            }catch(error){return error.message.includes("wird gerade angezeigt");}
            finally{store.close();}
          }),true,"A second tab must not be able to delete a displayed map");
        }finally{await secondTab.close();}
        unavailable=true;
        await app.reload();await ready();await localMap();
        if(process.env.OFM02_PILOT_ARTIFACTS)
          await app.screenshot({path:path.join(process.env.OFM02_PILOT_ARTIFACTS,type.name()+"-app-offline.png")});
        await app.locator("#settingsButton").click();
        await app.locator("#settingsOfflineMaps").click();
        await library.getByRole("button",{name:"Importierte Karte schließen",exact:true}).click();
        await app.waitForFunction(()=>!window.ofmBackground?.current);
        console.log(type.name()+": App-Dateirundlauf, Kartenauswahl, Offline-Neustart und Rückkehr zur vorherigen Kartenart OK");
      }finally{await browser.close();}
    }
  }finally{await new Promise(resolve=>server.close(resolve));}
}

module.exports={setup};
if(require.main===module)run().catch(error=>{console.error(error);process.exitCode=1;});
