"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {execFileSync}=require("node:child_process");
const {createHash}=require("node:crypto");
const {createServer}=require("node:https");
const {crc32,deflateSync}=require("node:zlib");
const {chromium,webkit}=require("playwright");

const artifacts=process.env.PIN2MAP_NOTE_IMAGE_ARTIFACTS;
const site=process.env.PIN2MAP_NOTE_IMAGE_SITE||path.resolve(__dirname,"..");
const live=process.env.PIN2MAP_NOTE_IMAGE_LIVE;
const resources=new Map();
const counts=new Map();
let conditionalHits=0;
let nextWorker=false,offlineApp=false;
function png(width,height,green){
  function chunk(name,data){
    const type=Buffer.from(name),head=Buffer.alloc(4),end=Buffer.alloc(4);
    head.writeUInt32BE(data.length);end.writeUInt32BE(crc32(Buffer.concat([type,data])));
    return Buffer.concat([head,type,data,end]);
  }
  const header=Buffer.alloc(13);
  header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
  const pixels=Buffer.alloc((width*3+1)*height);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const offset=y*(width*3+1)+1+x*3;
    pixels[offset]=x%165;pixels[offset+1]=green;pixels[offset+2]=Math.floor(y/3)%255;
  }
  return Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),chunk("IHDR",header),
    chunk("IDAT",deflateSync(pixels)),chunk("IEND",Buffer.alloc(0))]);
}
const wide=png(1000,380,100),tall=png(450,900,165),tiny=png(29,17,210);
function type(filename){
  switch(path.extname(filename)){
    case ".mjs":case ".js":return "text/javascript";
    case ".html":return "text/html";
    case ".svg":return "image/svg+xml";
    case ".css":return "text/css";
    case ".json":return "application/json";
    case ".png":return "image/png";
    default:return "application/octet-stream";
  }
}
async function server(tls,handler){
  const instance=createServer(tls,handler);
  await new Promise(resolve=>instance.listen(0,"127.0.0.1",resolve));
  return {instance,origin:`https://127.0.0.1:${instance.address().port}/`};
}
async function screenshot(page,name){
  if(!artifacts)return;
  fs.mkdirSync(artifacts,{recursive:true});
  await page.screenshot({path:path.join(artifacts,name+".png"),animations:"disabled"});
}
async function initialize(page,url){
  await page.goto(url,{waitUntil:"domcontentloaded"});
  await page.locator('html[data-pin2map-ready="true"]').waitFor({state:"attached"});
  await page.waitForFunction(()=>navigator.serviceWorker.controller?.state==="activated",null,{timeout:35000});
}
async function fixture(page,note){
  await page.evaluate(note=>{
    const holder=document.body.appendChild(document.createElement("section"));
    holder.style.cssText="position:fixed;inset:30px 14px;z-index:5000;background:white;overflow:hidden;padding:0;";
    const field=holder.appendChild(document.createElement("div"));
    field.className="note-link-field";field.id="nb01-test-note";
    field.style.cssText="height:100%;overflow:auto;";
    window.fixtureChanges=0;
    window.fixture=new window.Pin2MapNoteRichText(field,{onChange:()=>window.fixtureChanges++});
    fixture.setContent(note,[]);
  },note);
  return page.locator("#nb01-test-note");
}
const catalog=page=>page.evaluate(async()=>{
  const scope=(await navigator.serviceWorker.getRegistration()).scope;
  const cache=await caches.open("pin2map-note-images-v1:"+scope);
  return (await (await cache.match(new URL("./__note_image_catalog",scope).href))?.json())||[];
});
async function waited(action,description){
  for(let n=0;n<100;n++){
    if(await action())return;
    await new Promise(resolve=>setTimeout(resolve,75));
  }
  throw Error(description);
}
async function objectNotes(page,engine,width,url){
  for(const kind of width===390?["pin"]:["pin","area","lake","river","track"]){
    await page.evaluate(async({kind,url})=>{
      const store=await Pin2MapIndexedDBProjectStore.open();
      const project=Pin2MapProjectModel.defaultProject();
      project.viewport={lat:49,lng:8,zoom:12};
      const item={id:"image-note",name:"Notizprobe "+kind,note:`Vorher [Kartenbild](${url}) danach`,
        kind,lat:49,lng:8,layerId:"private"};
      if(kind==="pin")project.pins.push(item);
      else if(kind==="track"||kind==="river"){
        item.chains=[[[49,8],[49.004,8.005],[49.007,8.011],[49.015,8.021]]];
        project.rivers.push(item);
      }else{
        item.geometry={type:"Polygon",coordinates:[[[7.996,48.998],[8.013,48.998],[8.013,49.015],[7.996,49.015],[7.996,48.998]]]};
        project.areas.push(item);
      }
      try{await store.saveProject(project);}finally{store.close();}
    },{kind,url});
    await page.reload({waitUntil:"domcontentloaded"});
    await page.locator('html[data-pin2map-ready="true"]').waitFor({state:"attached"});
    async function record(){
      return page.evaluate(async()=>{
        const store=await Pin2MapIndexedDBProjectStore.open();
        try{
          const project=await store.loadProject({trackRevision:true});
          const item=[...project.pins,...project.areas,...project.rivers].find(row=>row.id==="image-note");
          return {note:item.note,noteLinks:item.noteLinks||[],revision:store.revision};
        }finally{store.close();}
      });
    }
    const before=await record(),pin=kind==="pin";
    const target=pin?".pin-marker":kind==="track"?".project-track-endpoint.is-start":
      (kind==="river"?".p2m-river-name-wrap":".p2m-area-name-wrap")+" .p2m-feature-marker";
    await page.locator(target).first().click();
    const compact=page.locator(pin?"#pinNotes":"#geometryNotes");
    const panel=page.locator(pin?"#pinMobileNoteEditor":"#geometryMobileNoteEditor");
    const viewer=page.getByRole("dialog",{name:"Kartenbild",exact:true});
    const imageButton=parent=>parent.getByRole("button",{name:"Kartenbild vergrößern"});
    await imageButton(compact).waitFor();
    await screenshot(page,engine+"-"+width+"-"+kind+"-compact");
    if(width<1000)await imageButton(compact).tap();else await imageButton(compact).click();
    await viewer.waitFor();
    assert.equal(await panel.isVisible(),false);
    await viewer.getByRole("button",{name:"Bild schließen"}).click();
    await viewer.waitFor({state:"detached"});
    await compact.press("Enter");
    await panel.waitFor();
    const image=imageButton(panel);
    await image.waitFor();
    const inlineStyle=await image.evaluate(el=>({
      background:getComputedStyle(el).backgroundColor,
      border:getComputedStyle(el).borderTopWidth,
      height:el.getBoundingClientRect().height,
      imageHeight:el.querySelector("img").getBoundingClientRect().height
    }));
    assert.equal(inlineStyle.background,"rgba(0, 0, 0, 0)");
    assert.equal(inlineStyle.border,"0px");
    assert.equal(inlineStyle.height,inlineStyle.imageHeight,"The image is the only visible control");
    await screenshot(page,engine+"-"+width+"-"+kind+"-editor");
    await image.click();
    await viewer.waitFor();
    assert.equal(await panel.isVisible(),true);
    await page.keyboard.press("Escape");
    await viewer.waitFor({state:"detached"});
    assert.equal(await panel.isVisible(),true);
    const box=await image.boundingBox();
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
    await page.mouse.down();
    const link=page.getByRole("dialog",{name:"Hyperlink bearbeiten"});
    await link.waitFor();
    await page.mouse.up();
    assert.equal(await link.getByRole("textbox",{name:"Internetadresse"}).inputValue(),url);
    await screenshot(page,engine+"-"+width+"-"+kind+"-link");
    const close=link.getByRole("button",{name:"Schließen",exact:true});
    await close.click();
    await panel.getByRole("button",{name:"Speichern und schließen"}).click();
    await panel.waitFor({state:"hidden"});
    assert.deepEqual(await record(),before,kind);
    if(pin){
      await compact.press("Enter");
      await panel.waitFor();
      await image.waitFor();
      const target=await image.boundingBox();
      await page.mouse.move(target.x+target.width/2,target.y+target.height/2);
      await page.mouse.down();
      await link.waitFor();
      await page.mouse.up();
      await link.getByRole("button",{name:"Verknüpfung entfernen"}).click();
      await image.waitFor({state:"hidden"});
      await panel.getByRole("button",{name:"Rückgängig",exact:true}).click();
      await image.waitFor();
      await panel.getByRole("button",{name:"Speichern und schließen"}).click();
    }
    console.log(engine,kind,"NB01 compact, full-size, link and unchanged revision passed");
  }
}
async function scenario(browser,engine,width,height,url,origin){
  const context=await browser.newContext({viewport:{width,height},hasTouch:width<1000,
    ignoreHTTPSErrors:true,serviceWorkers:"allow"});
  try{
    const page=await context.newPage();
    await context.route("https://tile.openstreetmap.org/**",route=>route.fulfill({contentType:"image/png",body:tiny}));
    await initialize(page,url);
    const id=engine+"-"+width;
    const names=["wide","opaque","tiny","bad.jpg","no-store","redirect"];
    const links=Object.fromEntries(names.map(name=>[name,origin+id+"/"+name+"?case=NB01"]));
    const note=`Vorne [Panorama](${links.wide})\n\n[Opakes Bild](${links.opaque})\n\n[Webseite](${links["bad.jpg"]})\n\n[Klein](${links.tiny}) [No-store](${links["no-store"]}) [Weiter](${links.redirect})`;
    assert.equal([...counts.keys()].some(url=>url.includes(id)),false,"No image requests during application startup");
    const field=await fixture(page,note);
    const state=await page.evaluate(()=>fixture.view.state.doc.toJSON());
    const htmlLink=field.getByRole("link",{name:"Webseite",exact:true});
    assert.equal(await htmlLink.evaluate(el=>el.parentElement.innerText),"Webseite");
    const wideImage=field.getByRole("button",{name:"Panorama vergrößern"});
    await wideImage.waitFor({timeout:26000});
    await field.getByRole("button",{name:"Opakes Bild vergrößern"}).waitFor();
    const box=await wideImage.locator("img").boundingBox();
    assert.ok(box.width<=Math.min(width<700?width:480,width-28)+.5);
    assert.ok(box.height<=(width<700?240:300)+.5);
    assert.ok(Math.abs(box.width/box.height-1000/380)<.035);
    await screenshot(page,id+"-note");
    if(width<1000)await wideImage.tap();else await wideImage.click();
    const viewer=page.getByRole("dialog",{name:"Panorama"});
    await viewer.waitFor();
    const cover=await viewer.boundingBox();
    assert.equal(Math.round(cover.width),width);
    assert.equal(Math.round(cover.height),height);
    assert.equal(await viewer.evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(0, 0, 0)");
    assert.equal(await viewer.locator("img").evaluate(el=>el.naturalWidth),1000);
    await screenshot(page,id+"-viewer");
    if(width===390){
      const stage=viewer.locator(".note-image-viewer-stage");
      await stage.evaluate(el=>{
        el.setPointerCapture=()=>{};
        const dispatch=(type,id,x)=>el.dispatchEvent(new PointerEvent(type,{pointerType:"touch",pointerId:id,clientX:x,clientY:120,button:0}));
        dispatch("pointerdown",1,100);dispatch("pointerdown",2,180);
        dispatch("pointermove",2,240);dispatch("pointerup",1,100);dispatch("pointerup",2,240);
      });
      assert.match(await viewer.locator("img").evaluate(el=>el.style.transform),/scale\(1\.75\)/);
      await screenshot(page,id+"-zoom");
      await page.setViewportSize({width:height,height:width});
      const close=viewer.getByRole("button",{name:"Bild schließen"});
      const hit=await close.evaluate(el=>{
        const {x,y,width,height}=el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(x+width/2,y+height/2));
      });
      assert.equal(hit,true);
      await page.setViewportSize({width,height});
    }
    await page.keyboard.press("Escape");
    await viewer.waitFor({state:"detached"});
    assert.equal(await page.evaluate(()=>fixtureChanges),0);
    assert.deepEqual(await page.evaluate(()=>fixture.view.state.doc.toJSON()),state);
    assert.equal(await field.getByRole("link",{name:"Webseite"}).count(),1);
    await field.getByRole("button",{name:"Weiter vergrößern"}).scrollIntoViewIfNeeded();
    await field.getByRole("button",{name:"Weiter vergrößern"}).waitFor();
    const tinyBox=await field.getByRole("button",{name:"Klein vergrößern"}).locator("img").boundingBox();
    assert.equal(Math.round(tinyBox.width),29);assert.equal(Math.round(tinyBox.height),17);
    await waited(async()=>(await catalog(page)).some(item=>item.url===links.opaque),"Opaque image was not persisted after decode");
    assert.equal((await catalog(page)).some(item=>item.url===links["no-store"]),false);
    assert.equal((await catalog(page)).some(item=>item.url===links["bad.jpg"]),false);
    assert.equal(counts.get(new URL(links.wide).pathname),1,"Viewer uses the loaded image without new provider requests");
    if(width===1280){
      resources.set(new URL(links.wide).pathname,{status:503});
      resources.set(new URL(links.opaque).pathname,{status:503});
      try{
        const workerVersion=async()=>page.evaluate(async()=>{
          const controller=navigator.serviceWorker.controller;
          if(!controller)return null;
          return new Promise(resolve=>{
            const channel=new MessageChannel();
            const timer=setTimeout(()=>{channel.port1.close();resolve(null);},1000);
            channel.port1.onmessage=event=>{
              clearTimeout(timer);channel.port1.close();resolve(event.data.version);
            };
            controller.postMessage({type:"GET_VERSION"},[channel.port2]);
          });
        });
        const before=await workerVersion();
        const expected=before.replace(/v\d+$/,"v1544");
        nextWorker=true;
        await page.evaluate(async()=>{
          const registration=await navigator.serviceWorker.register("./sw.js?nb01-update=1",{updateViaCache:"none"});
          await registration.update();
        });
        await waited(async()=>(await workerVersion())===expected,"NB01 worker update never took control");
        console.log(engine,"NB01 version-independent image cache",before,"→",expected);
        const reads=names=>names.map(name=>counts.get(new URL(links[name]).pathname));
        const beforeReload=reads(["wide","opaque"]);
        offlineApp=true;
        await page.reload({waitUntil:"domcontentloaded"});
        await page.locator('html[data-pin2map-ready="true"]').waitFor({state:"attached"});
        const offlineField=await fixture(page,note);
        for(const name of ["Panorama","Opakes Bild"]){
          const image=offlineField.getByRole("button",{name:name+" vergrößern"}).locator("img");
          await image.waitFor();
          assert.ok(await image.evaluate(el=>el.complete&&el.naturalWidth>0));
        }
        assert.deepEqual(reads(["wide","opaque"]),beforeReload);
        await screenshot(page,id+"-reopened");
      }finally{
        offlineApp=false;
        resources.delete(new URL(links.wide).pathname);
        resources.delete(new URL(links.opaque).pathname);
      }
    }
    if(width===390||width===1280)await objectNotes(page,engine,width,links.tiny);
    console.log(engine,width,height,"NB01 actual image and worker cache passed",JSON.stringify(box));
  }finally{await context.close();nextWorker=false;offlineApp=false;}
}
async function publishedScenario(browser,engine,width,height,revision){
  const context=await browser.newContext({viewport:{width,height},hasTouch:width<1000});
  try{
    const page=await context.newPage();
    await initialize(page,live);
    const root=revision+"/tests/fixtures/";
    const file=root+"note-image-nb01.png";
    const direct="https://raw.githubusercontent.com/pin2map/pin2map-new-test/"+file;
    const opaque="https://github.com/pin2map/pin2map-new-test/raw/"+file;
    const note=`Vorher [Panorama](${direct})\n\n[Opakes Bild](${opaque}) danach`;
    const id=engine+"-"+width;
    const field=await fixture(page,note);
    const image=(parent,label)=>parent.getByRole("button",{name:label+" vergrößern",exact:true});
    const panorama=image(field,"Panorama");
    await panorama.waitFor({timeout:26000});
    await image(field,"Opakes Bild").waitFor();
    const dimensions=await panorama.locator("img").evaluate(el=>[el.naturalWidth,el.naturalHeight]);
    assert.deepEqual(dimensions,[1000,380]);
    await screenshot(page,id+"-published-note");
    if(width<1000)await panorama.tap();else await panorama.click();
    const viewer=page.getByRole("dialog",{name:"Panorama",exact:true});
    await viewer.waitFor();
    assert.equal(await viewer.evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(0, 0, 0)");
    await screenshot(page,id+"-published-viewer");
    await viewer.getByRole("button",{name:"Bild schließen"}).click();
    await viewer.waitFor({state:"detached"});
    await waited(async()=>(await catalog(page)).filter(row=>[direct,opaque].includes(row.url)).length===2,
      "The HTTPS images did not reach the durable cache");
    const entries=(await catalog(page)).filter(row=>[direct,opaque].includes(row.url));
    const redirects=entries.find(row=>row.url===opaque);
    assert.ok(redirects.size>8_000_000,"Published redirect should exercise the opaque response path");
    assert.ok(entries.find(row=>row.url===direct).size<8_000_000);
    await context.setOffline(true);
    assert.equal(await page.evaluate(()=>navigator.onLine),false);
    if(engine==="chromium"){
      await page.reload({waitUntil:"domcontentloaded"});
      await page.locator('html[data-pin2map-ready="true"]').waitFor({state:"attached"});
    }else{
      await field.evaluate(el=>{
        fixture.view.destroy();
        el.parentElement.remove();
      });
    }
    const reopened=await fixture(page,note);
    for(const [label,url] of [["Panorama",direct],["Opakes Bild",opaque]]){
      const img=image(reopened,label).locator("img");
      await img.waitFor();
      assert.equal(await img.getAttribute("src"),entries.find(row=>row.url===url).src);
      assert.equal(await img.evaluate(el=>el.complete&&el.naturalWidth===1000),true);
    }
    await screenshot(page,id+"-published-offline");
    await context.setOffline(false);
    await objectNotes(page,engine,width,
      "https://raw.githubusercontent.com/pin2map/pin2map-new-test/"+root+"note-image-nb01-small.png");
    console.log(engine,width,height,"NB01 published HTTPS direct, opaque redirect and offline cache passed",
      JSON.stringify({dimensions,offline:engine==="chromium"?"complete reload":"reopened note"}));
  }finally{await context.close();}
}
async function refreshAndFailureCases(browser,engine,url,provider){
  const c=await browser.newContext({viewport:{width:1280,height:800},ignoreHTTPSErrors:true});
  try {
    const page=await c.newPage();
    await initialize(page,url);
    const origin=provider+engine+"/revalidation/";
    const note=(...parts)=>parts.map(name=>`[${name}](${origin}${name})`).join("\n\n");
    const render=async(...parts)=>{
      await page.evaluate(()=>{if(window.fixture){fixture.destroy?.();document.querySelector("#nb01-test-note")?.parentElement.remove();}});
      return fixture(page,note(...parts));
    };
    const f=await render("refresh","svg","corrupt","forbidden","not-found","aborted","opaque","tall");
    const img=name=>f.getByRole("button",{name:name+" vergrößern"}).locator("img");
    await img("refresh").waitFor();
    await img("svg").waitFor();
    await img("tall").scrollIntoViewIfNeeded();
    assert.equal(await img("svg").evaluate(el=>el.naturalWidth),48);
    assert.equal(await page.evaluate(()=>window.nb01Executed),undefined);
    const tallBox=await img("tall").boundingBox();
    assert.ok(Math.abs((tallBox.width/tallBox.height)-.5)<.02);
    await waited(()=>["corrupt","forbidden","not-found","aborted"].every(name=>counts.has(new URL(origin+name).pathname)),
      "Not every broken fixture was requested");
    for(const name of ["corrupt","forbidden","not-found","aborted"]){
      assert.equal(await f.getByRole("link",{name,exact:true}).count(),1);
      assert.equal(await img(name).count(),0);
    }
    const current=async()=>(await catalog(page)).find(row=>row.url===origin+"refresh");
    await waited(current,"The original image never reached the durable cache");
    const before=await current();
    const forceDue=()=>page.evaluate(async url=>{
      const scope=(await navigator.serviceWorker.getRegistration()).scope;
      const cache=await caches.open("pin2map-note-images-v1:"+scope);
      const key=new URL("./__note_image_catalog",scope).href;
      const rows=await (await cache.match(key)).json();
      for(const row of rows)if(row.url===url)row.nextCheck=0;
      await cache.put(key,new Response(JSON.stringify(rows)));
    },origin+"refresh");
    const oldConditionals=conditionalHits;
    await forceDue();
    await render("refresh");
    await waited(()=>conditionalHits>oldConditionals,"provider never observed ETag or returned genuine 304");
    await waited(async()=>(await current()).src!==before.src,"304 cached response replacement did not decode");
    assert.equal(await img("refresh").evaluate(el=>el.naturalWidth),29);
    const valid=await current();
    resources.set(new URL(origin+"refresh").pathname,{etag:'"v2"',body:Buffer.from("broken replacement")});
    await forceDue();
    await render("refresh");
    await img("refresh").waitFor();
    await page.waitForTimeout(1000);
    assert.equal((await current()).src,valid.src);
    resources.set(new URL(origin+"refresh").pathname,{etag:'"v3"',body:tall});
    await forceDue();
    await render("refresh");
    await waited(async()=>(await current()).src!==valid.src,"decoded replacement was not persisted");
    await waited(async()=>(await img("refresh").evaluate(el=>el.naturalWidth))===450,"new image was not visible");
    const all=await catalog(page);
    assert.equal(all.filter(row=>row.src&&["corrupt","forbidden","not-found","aborted"].some(n=>row.url===origin+n)).length,0);
    console.log(JSON.stringify({engine,status:"PASS",format:["PNG","SVG"],svgScript:false,tall:tallBox,
      badResponses:[403,404,"aborted","corrupt bytes"],realHTTP304:conditionalHits-oldConditionals,
      retainedAfterBadReplacement:true,newNaturalWidth:450,durableImageEntries:all.length}));
  } finally {await c.close();}
}

(async()=>{
  if(live){
    const revision=process.env.GITHUB_SHA||execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim();
    assert.match(revision,/^[a-f0-9]{40}$/);
    for(const [name,type] of [["chromium",chromium],["webkit",webkit]]){
      const browser=await type.launch();
      try{
        for(const [width,height] of [[390,844],[1280,800]])
          await publishedScenario(browser,name,width,height,revision);
      }finally{await browser.close();}
    }
    return;
  }
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"p2m-nb01-"));
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=localhost",
    "-addext","subjectAltName=DNS:localhost,IP:127.0.0.1","-keyout",path.join(directory,"key.pem"),
    "-out",path.join(directory,"cert.pem")],{stdio:"ignore"});
  const tls={key:fs.readFileSync(path.join(directory,"key.pem")),cert:fs.readFileSync(path.join(directory,"cert.pem"))};
  // Match Pages: both service worker installations must see the same pinned
  // Leaflet bytes, even if the public CDN goes away during the update.
  const cdn="https://unpkg.com/leaflet@1.9.4/dist/";
  const vendor="vendor/leaflet/";
  const dist=path.join(directory,"dist");
  if(fs.readFileSync(path.join(site,"index.html"),"utf8").includes(cdn)){
    const archive=execFileSync("curl",["-fsSL","--retry","3","--max-time","30",
      "https://registry.npmjs.org/leaflet/-/leaflet-1.9.4.tgz"],{maxBuffer:2*1024*1024});
    assert.equal(createHash("sha256").update(archive).digest("hex"),
      "84c65a256e50657896f54c33bd857b6849ebe94c817803be818bf32a3dde0b77");
    execFileSync("tar",["-xzf","-","-C",directory,"--strip-components=1","package/dist"],{input:archive});
  }
  const app=await server(tls,(req,res)=>{
    if(offlineApp){res.writeHead(503);res.end("Offline fixture");return;}
    const route=new URL(req.url,"https://localhost").pathname.replace(/^\/+/,"");
    const vendored=route.startsWith(vendor)&&fs.existsSync(dist);
    const base=vendored?dist:path.resolve(site);
    const file=path.resolve(base,vendored?route.slice(vendor.length):route||"index.html");
    if(!file.startsWith(base+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){
      res.writeHead(404);res.end();return;
    }
    res.writeHead(200,{"Content-Type":type(file)});
    if(!route||route==="index.html"||route==="sw.js"){
      let body=fs.readFileSync(file,"utf8").replaceAll(cdn,"./"+vendor);
      if(route==="sw.js"&&nextWorker)body=body.replace(/(const CACHE='[^']*-v)\d+/,(_,prefix)=>prefix+"1544");
      res.end(body);
      return;
    }
    fs.createReadStream(file).pipe(res);
  });
  const provider=await server(tls,(req,res)=>{
    const uri=new URL(req.url,"https://localhost"),name=uri.pathname.split("/").at(-1);
    counts.set(uri.pathname,(counts.get(uri.pathname)||0)+1);
    const fixture=resources.get(uri.pathname)||{};
    const headers={"Access-Control-Allow-Private-Network":"true","Access-Control-Allow-Methods":"GET, OPTIONS",
      "Access-Control-Allow-Headers":"If-None-Match, If-Modified-Since",
      "Cache-Control":name==="no-store"?"no-store":"public, max-age=600"};
    if(name!=="opaque")headers["Access-Control-Allow-Origin"]="*";
    if(req.method==="OPTIONS"){res.writeHead(204,headers);res.end();return;}
    if(name==="redirect"){
      res.writeHead(302,{...headers,Location:uri.pathname.replace(/redirect$/,"tall")});res.end();return;
    }
    if(name==="aborted"){res.destroy();return;}
    if(name==="forbidden"||name==="not-found"){res.writeHead(name==="forbidden"?403:404,headers);res.end("denied");return;}
    if(name==="corrupt"){res.writeHead(200,{...headers,"Content-Type":"image/png"});res.end("invalid png");return;}
    if(name==="svg"){
      res.writeHead(200,{...headers,"Content-Type":"image/svg+xml"});
      res.end('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="24"><script>window.nb01Executed=true</script><rect width="48" height="24" fill="green"/></svg>');return;
    }
    if(name==="refresh"){
      const etag=fixture.etag||'"v1"';
      const responseHeaders={...headers,ETag:etag,"Access-Control-Expose-Headers":"ETag","Content-Type":"image/png"};
      if(req.headers["if-none-match"]===etag){conditionalHits++;res.writeHead(304,responseHeaders);res.end();return;}
      res.writeHead(200,responseHeaders);res.end(fixture.body||tiny);return;
    }
    const html=name==="bad.jpg";
    res.writeHead(fixture.status||200,{...headers,"Content-Type":html?"text/html":"image/png"});
    res.end(html?"<!doctype html><title>Seite</title>":fixture.body||({wide,tall,tiny,opaque:tall}[name]||tiny));
  });
  try{
    for(const [name,type] of [["chromium",chromium],["webkit",webkit]]){
      const browser=await type.launch(type===chromium?{args:["--ignore-certificate-errors"]}:{});
      try{
        for(const [w,h] of [[320,568],[375,667],[390,844],[768,1024],[1280,800]])
          await scenario(browser,name,w,h,app.origin,provider.origin);
        await refreshAndFailureCases(browser,name,app.origin,provider.origin);
      }finally{await browser.close();}
    }
  }finally{app.instance.close();provider.instance.close();fs.rmSync(directory,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
