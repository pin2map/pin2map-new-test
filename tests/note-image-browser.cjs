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
// The link text remains a normal note. Only explicit, separate slot records
// feed the image fixtures. A group of more than three uses independent owners.
async function fixture(page,note,refs){
  await page.evaluate(({note,refs})=>{
    const holder=document.body.appendChild(document.createElement("section"));
    holder.style.cssText="position:fixed;inset:30px 14px;z-index:5000;background:white;overflow:auto;padding:0;";
    const field=holder.appendChild(document.createElement("div"));
    field.className="note-link-field";holder.id="nb01-test-note";
    window.fixtureChanges=0;
    window.fixture=new window.Pin2MapNoteRichText(field,{onChange:()=>window.fixtureChanges++});
    fixture.setContent(note,[]);
    const galleries=[];
    for(let i=0;i<refs.length;i+=3){
      const region=holder.appendChild(document.createElement("fieldset"));
      const target=region.appendChild(document.createElement("div"));
      region.style.cssText="border:none;min-width:0;padding:0;margin:6px";
      const item={id:"test-"+i,noteImages:[null,null,null]};
      refs.slice(i,i+3).forEach(([label,href],j)=>item.noteImages[j]={label,href,at:new Date().toISOString()});
      const editor={open:true,el:()=>target};
      const images=new Pin2MapNoteImages({editor,textarea:target,getObject:()=>item,closeTransient:()=>{}});
      images.status.hidden=true;
      galleries.push(images);
    }
    window.clearFixture=()=>{
      galleries.forEach(view=>view.hide());
      fixture.view.destroy();holder.remove();
    };
  },{note,refs});
  const container=page.locator("#nb01-test-note");
  assert.equal(await container.locator(".note-link-field img,.note-image-slot").count(),0);
  return container;
}
function thumbnail(parent,label){
  return parent.locator(".note-image-thumbnail").filter({has:parent.page().getByRole("img",{name:label,exact:true})});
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
async function checkLegend(compact,hitHeight){
  const values=await compact.evaluate(el=>{
    const group=el.closest("fieldset"),legend=group.querySelector("legend").getBoundingClientRect();
    const text=el.getBoundingClientRect();
    const previous=document.querySelector(el.id==="pinNotes"?
      "#pinGpxActions:not(.hidden) #pinGpxExport":"#geometryTagField")||document.querySelector("#pinTagField");
    const green=getComputedStyle(document.querySelector(".transfer-map-button")).backgroundColor;
    return Array.from(group.querySelectorAll(".note-image-status"),(button,i)=>{
      const box=button.getBoundingClientRect(),bar=button.firstElementChild;
      const rect=bar.getBoundingClientRect();
      const hit=[1,box.width/2,box.width-1].every(x=>[1,box.height/2,box.height-1].every(y=>
        button.contains(document.elementFromPoint(box.x+x,box.y+y))));
      const full=button.classList.contains("is-filled");
      const color=getComputedStyle(bar).backgroundColor;
      return [box.width,box.height,rect.width,rect.height,text.height,
        hit,box.y>=previous.getBoundingClientRect().bottom-.01,box.bottom<=text.y+.01,
        box.x>=legend.right,Math.abs(rect.y+rect.height/2-legend.y-legend.height/2)<=1.1,
        color===(full?green:"rgb(232, 237, 242)"),
        button.getAttribute("aria-label").startsWith("Bildplatz "+(i+1)+", "+(full?"belegt":"leer"))];
    });
  });
  assert.equal(values.length,3);
  for(const row of values)assert.deepEqual(row,[44,hitHeight,32,13,145,true,true,true,true,true,true,true]);
}
async function manageGallery(page,id,url,compact,panel,record,pin,width){
  const badges=compact.locator("xpath=ancestor::fieldset[1]").locator(".note-image-status");
  const flags=async()=>badges.evaluateAll(els=>els.map(el=>el.classList.contains("is-filled")));
  const color=async full=>{
    if(!pin)return;
    const green=await page.locator(".transfer-map-button").first().evaluate(n=>getComputedStyle(n).backgroundColor);
    assert.equal(green,"rgb(39, 131, 72)");
    const sector=page.locator(".pin-sector-image").first();
    assert.equal(await sector.evaluate(n=>getComputedStyle(n).fill),full?green:"rgb(232, 237, 242)");
  };
  const old=await record(),gallery=page.locator(".note-image-viewer");
  const at=async index=>{
    await gallery.waitFor();
    assert.equal(await gallery.locator(".gallery-index").innerText(),index+"/3");
  };
  const cancel=async()=>{
    await page.keyboard.press("Escape");
    await form.waitFor({state:"detached"});
    assert.equal(await gallery.isVisible(),true);
  };
  const close=async()=>{
    await page.keyboard.press("Escape");
    await gallery.waitFor({state:"detached"});
  };
  const form=gallery.locator(".note-link-dialog");
  const enter=async (href,label,fail=false)=>{
    await form.getByLabel("Internetadresse").fill(href);
    await form.getByLabel("Anzeigetext").fill(label);
    const submit=form.getByRole("button",{name:"Bestätigen",exact:true});
    await submit.click();
    if(fail){
      await waited(()=>submit.isEnabled(),"retry unavailable");
      assert.ok(await form.isVisible());
      await form.getByRole("alert").waitFor();
      return;
    }
    await form.waitFor({state:"detached"});
    await gallery.locator("img").waitFor();
  };
  const remove=async()=>{
    await gallery.getByRole("button",{name:"Bild entfernen"}).click();
    await form.getByRole("button",{name:"Entfernen bestätigen"}).click();
    await form.waitFor({state:"detached"});
    await gallery.locator(".gallery-empty").waitFor();
  };
  const add=()=>gallery.locator(".gallery-add").click();
  const edit=()=>gallery.getByRole("button",{name:"Bildadresse bearbeiten"}).click();
  const base=url.slice(0,url.lastIndexOf("/")+1),hits=()=>counts.get(new URL(url).pathname)||0;
  assert.deepEqual(await flags(),[false,false,false]);await color(false);
  await checkLegend(compact,pin?28:36);
  assert.equal(hits(),0);
  await screenshot(page,id+"-empty");
  if(width<1000)await badges.nth(1).tap();else await badges.nth(1).press("Enter");
  await at(2);await screenshot(page,id+"-blank");
  const stage=gallery.locator(".note-image-viewer-stage");
  const box=await stage.boundingBox();
  await page.mouse.move(box.width*.7,box.height*.4);await page.mouse.down();
  await page.mouse.move(box.width*.3,box.height*.4,{steps:5});await page.mouse.up();
  await at(3);
  await page.keyboard.press("ArrowLeft");await at(2);
  await add();await screenshot(page,id+"-address");
  await enter("http://invalid.example/image","Fehler",true);await cancel();
  assert.deepEqual(await record(),old);
  await add();await enter(url,"Zwei");
  assert.deepEqual(await flags(),[false,true,false]);await color(true);
  await edit();await enter(base+"corrupt","Kaputt",true);await cancel();
  assert.equal(await gallery.locator("img").getAttribute("alt"),"Zwei");
  await edit();await enter(base+"tall","Hochformat");
  await page.keyboard.press("ArrowRight");await at(3);
  await add();await enter(url,"Drei");
  await gallery.locator(".gallery-next").click();await at(1);
  await add();await enter(base+"tiny","");
  assert.deepEqual(await flags(),[true,true,true]);await color(true);
  await close();await checkLegend(compact,pin?28:36);
  await screenshot(page,id+"-three");
  await compact.press("Enter");await panel.waitFor();
  const field=panel.locator(".note-link-field"),thumbs=panel.locator(".note-image-thumbnail");
  await thumbs.nth(2).locator("img").waitFor();
  await screenshot(page,id+"-editor-full");
  await field.evaluate(el=>{
    el.focus();getSelection().collapse(el.querySelector("p").firstChild,1);
    window.thirdImage=el.parentNode.querySelectorAll(".note-image-thumbnail")[2].querySelector("img");
  });
  const first=hits();
  const geometry=()=>thumbs.evaluateAll(buttons=>buttons.map(button=>{
    const {x,y,width,height}=button.getBoundingClientRect();
    return [x,y,width,height];
  }));
  const start=await geometry();
  await field.evaluate(el=>{
    window.rebuiltImages=0;
    new MutationObserver(list=>{window.rebuiltImages+=list.length;})
      .observe(el.parentNode.querySelector(".note-image-strip"),{subtree:true,childList:true});
  });
  await page.keyboard.type("abcde",{delay:75});
  const state=()=>field.evaluate(el=>[el.innerText,getSelection().anchorOffset,el.scrollTop,document.activeElement===el]);
  const draft=await state();
  assert.equal(await page.evaluate(()=>window.rebuiltImages),0);
  assert.deepEqual(await geometry(),start);
  assert.equal(await field.locator("img").count(),0);
  assert.equal(hits(),first);
  assert.match(draft[0],/abcde/);
  assert.equal(draft[3],true);
  await thumbs.nth(1).click();await at(2);
  await gallery.getByRole("button",{name:"Bild entfernen"}).click();await cancel();
  await remove();await close();
  assert.deepEqual(await state(),draft);
  assert.deepEqual(await flags(),[true,false,true]);
  assert.ok(await thumbs.nth(2).locator("img").evaluate(el=>el===window.thirdImage));
  assert.equal(hits(),first);
  await panel.getByRole("button",{name:"Rückgängig",exact:true}).click();
  assert.doesNotMatch((await state())[0],/abcde/);
  await screenshot(page,id+"-editor-gap");
  await panel.getByRole("button",{name:"Speichern und schließen"}).click();
  await panel.waitFor({state:"hidden"});
  await screenshot(page,id+"-gap");
  await waited(async()=>(await record()).noteImages?.[2]?.label==="Drei"&&!(await record()).noteImages[1]?.href,"missing persisted gap");
  const stored=await record();
  assert.equal(stored.note,old.note);
  assert.deepEqual(stored.noteLinks,old.noteLinks);
  assert.equal(stored.noteImages[0].href,base+"tiny");
  assert.equal(stored.noteImages[2].href,url);
  await page.reload({waitUntil:"domcontentloaded"});
  await page.locator('html[data-pin2map-ready="true"]').waitFor({state:"attached"});
  await page.locator(pin?".pin-marker":".p2m-area-name-wrap .p2m-feature-marker").first().click();
  assert.deepEqual(await flags(),[true,false,true]);
  await badges.nth(0).click();await at(1);await remove();
  await page.keyboard.press("ArrowLeft");await at(3);await remove();
  await close();await color(false);
  assert.deepEqual(await flags(),[false,false,false]);
  assert.ok((await catalog(page)).some(row=>row.url===url));
  console.log(id,"0→1→3→gap→0, validation, cancel, edit, selection, text undo, persistence, retained cache passed");
}
async function objectNotes(page,engine,width,url,management=null){
  const kinds=management?[management]:width===390?["pin"]:["pin","area","lake","river","track"];
  for(const kind of kinds){
    await page.evaluate(async({kind,url,management})=>{
      const store=await Pin2MapIndexedDBProjectStore.open();
      const project=Pin2MapProjectModel.defaultProject();
      project.viewport={lat:49,lng:8,zoom:12};
      const item={id:"image-note",name:"Notizprobe "+kind,note:`Vorher [Kartenbild](${url}) danach`,
        kind,lat:49,lng:8,layerId:"private",noteImages:[null,{href:url,label:"Kartenbild",at:"2026-12-31T12:00:00.000Z"},null]};
      if(management)delete item.noteImages;
      if(management&&kind==="pin")item.gpxKey="historical-test";
      if(kind==="pin")project.pins.push(item);
      else if(kind==="track"||kind==="river"){
        item.chains=[[[49,8],[49.004,8.005],[49.007,8.011],[49.015,8.021]]];
        project.rivers.push(item);
      }else{
        item.geometry={type:"Polygon",coordinates:[[[7.996,48.998],[8.013,48.998],[8.013,49.015],[7.996,49.015],[7.996,48.998]]]};
        project.areas.push(item);
      }
      try{await store.saveProject(project);}finally{store.close();}
    },{kind,url,management});
    await page.reload({waitUntil:"domcontentloaded"});
    await page.locator('html[data-pin2map-ready="true"]').waitFor({state:"attached"});
    async function record(){
      return page.evaluate(async()=>{
        const store=await Pin2MapIndexedDBProjectStore.open();
        try{
          const project=await store.loadProject({trackRevision:true});
          const item=[...project.pins,...project.areas,...project.rivers].find(row=>row.id==="image-note");
          return {note:item.note,noteImages:item.noteImages,noteLinks:item.noteLinks||[],revision:store.revision};
        }finally{store.close();}
      });
    }
    const before=await record(),pin=kind==="pin";
    const target=pin?".pin-marker":kind==="track"?".project-track-endpoint.is-start":
      (kind==="river"?".p2m-river-name-wrap":".p2m-area-name-wrap")+" .p2m-feature-marker";
    await page.locator(target).first().click();
    const compact=page.locator(pin?"#pinNotes":"#geometryNotes");
    const panel=page.locator(pin?"#pinMobileNoteEditor":"#geometryMobileNoteEditor");
    if(management){
      await manageGallery(page,engine+"-"+width+"-"+kind,url,compact,panel,record,pin,width);
      continue;
    }
    const viewer=page.getByRole("dialog",{name:"Kartenbild",exact:true});
    const status=compact.locator("xpath=ancestor::fieldset[1]").locator(".note-image-status");
    const badge=status.nth(1);
    assert.equal(await status.count(),3);
    assert.equal(await compact.locator("img").count(),0);
    assert.equal(await compact.getByRole("link",{name:"Kartenbild"}).count(),1);
    assert.deepEqual(await status.evaluateAll(nodes=>nodes.map(el=>el.classList.contains("is-filled"))),[false,true,false]);
    await checkLegend(compact,pin?38:36);
    await screenshot(page,engine+"-"+width+"-"+kind+"-compact");
    if(width<1000)await badge.tap();else await badge.press("Enter");
    await viewer.waitFor();
    assert.equal(await viewer.locator(".gallery-index").textContent(),"2/3");
    await viewer.locator("img").waitFor();
    assert.equal(await panel.isVisible(),false);
    await viewer.getByRole("button",{name:"Bild schließen"}).click();
    await viewer.waitFor({state:"detached"});
    assert.ok(await badge.evaluate(node=>document.activeElement===node));
    // Exercise immediate keyboard continuation in the same frame as close.
    await badge.press("Enter");
    await viewer.waitFor();
    assert.ok(await badge.evaluate(node=>{
      const dialog=document.querySelector(".note-image-viewer");
      dialog.querySelector(".gallery-close").click();
      return !dialog.isConnected&&document.activeElement===node;
    }));
    await compact.press("Enter");
    await panel.waitFor();
    const image=thumbnail(panel,"Kartenbild");
    await image.waitFor();
    assert.equal(await panel.locator(".note-link-field img").count(),0);
    assert.equal(await panel.locator(".note-image-thumbnail").count(),3);
    const box=await image.boundingBox();
    assert.equal(box.width,width<701?56:64);
    assert.equal(box.height,box.width);
    assert.equal(await image.locator("img").evaluate(el=>getComputedStyle(el).objectFit),"contain");
    await screenshot(page,engine+"-"+width+"-"+kind+"-editor");
    await image.click();
    await viewer.waitFor();
    assert.equal(await panel.isVisible(),true);
    await page.keyboard.press("Escape");
    await viewer.waitFor({state:"detached"});
    assert.equal(await panel.isVisible(),true);
    const link=page.getByRole("dialog",{name:"Hyperlink bearbeiten"});
    const hyperlink=panel.getByRole("link",{name:"Kartenbild",exact:true});
    const hold=async()=>{
      const target=await hyperlink.boundingBox();
      await page.mouse.move(target.x+target.width/2,target.y+target.height/2);
      await page.mouse.down();
      await link.waitFor();
      await page.mouse.up();
    };
    await hold();
    assert.equal(await link.getByRole("textbox",{name:"Internetadresse"}).inputValue(),url);
    await screenshot(page,engine+"-"+width+"-"+kind+"-link");
    await link.getByRole("button",{name:"Schließen",exact:true}).click();
    await panel.getByRole("button",{name:"Speichern und schließen"}).click();
    await panel.waitFor({state:"hidden"});
    assert.deepEqual(await record(),before,kind);
    if(pin){
      await compact.press("Enter");
      await panel.waitFor();
      await image.waitFor();
      await hold();
      await link.getByRole("button",{name:"Verknüpfung entfernen"}).click();
      await hyperlink.waitFor({state:"hidden"});
      assert.ok(await image.isVisible());
      await panel.getByRole("button",{name:"Rückgängig",exact:true}).click();
      await hyperlink.waitFor();
      await panel.getByRole("button",{name:"Speichern und schließen"}).click();
    }
    console.log(engine,kind,"NB02 compact, full-size, text link and unchanged revision passed");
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
    const refs=["Panorama","Opakes Bild","Klein","Webseite","No-store","Weiter"].map((label,i)=>[label,links[names[i]]]);
    const field=await fixture(page,note,refs);
    const state=await page.evaluate(()=>fixture.view.state.doc.toJSON());
    const htmlLink=field.getByRole("link",{name:"Webseite",exact:true});
    assert.equal(await htmlLink.evaluate(el=>el.parentElement.innerText),"Webseite");
    const wideImage=thumbnail(field,"Panorama");
    await wideImage.waitFor({timeout:26000});
    await thumbnail(field,"Opakes Bild").waitFor();
    const box=await wideImage.locator("img").boundingBox();
    assert.ok(box.width<=Math.min(width<700?width:480,width-28)+.5);
    assert.ok(box.height<=(width<700?240:300)+.5);
    assert.equal(box.width,box.height);
    assert.deepEqual(await wideImage.locator("img").evaluate(el=>[el.naturalWidth,el.naturalHeight,getComputedStyle(el).objectFit]),[1000,380,"contain"]);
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
      await stage.evaluate(el=>{
        const drag=(type,x)=>el.dispatchEvent(new PointerEvent(type,{pointerType:"touch",pointerId:3,clientX:x,clientY:120,button:0}));
        drag("pointerdown",190);drag("pointermove",65);drag("pointerup",65);
      });
      assert.equal(await viewer.locator(".gallery-index").innerText(),"1/3");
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
    await thumbnail(field,"Weiter").scrollIntoViewIfNeeded();
    await thumbnail(field,"Weiter").waitFor();
    const tinyBox=await thumbnail(field,"Klein").locator("img").boundingBox();
    assert.equal(tinyBox.width,tinyBox.height);
    assert.deepEqual(await thumbnail(field,"Klein").locator("img").evaluate(el=>[el.naturalWidth,el.naturalHeight,getComputedStyle(el).objectFit]),[29,17,"contain"]);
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
        // The entire shell must install before the controller can change. Use
        // the same versioned registration as PWA refresh and the initialization
        // deadline for activation, then check control and GET_VERSION separately.
        const scriptURL=new URL("./sw.js",page.url());
        scriptURL.searchParams.set("__p2m_release",expected);
        await page.evaluate(async url=>{
          const registration=await navigator.serviceWorker.register(url,{scope:"./",updateViaCache:"none"});
          await registration.update();
        },scriptURL.href);
        try{
          await page.waitForFunction(async url=>{
            const {active}=await navigator.serviceWorker.getRegistration();
            return active?.scriptURL===url&&active.state==="activated";
          },scriptURL.href,{timeout:35000});
          await waited(async()=>(await workerVersion())===expected,"NB01 worker update never took control");
          assert.equal(await page.evaluate(async()=>
            (await navigator.serviceWorker.getRegistration()).active===navigator.serviceWorker.controller),true);
        }catch(error){
          console.error(engine,expected,await page.evaluate(async()=>{
            const {installing,waiting,active}=await navigator.serviceWorker.getRegistration();
            return [installing,waiting,active,navigator.serviceWorker.controller].map(w=>w&&[w.scriptURL,w.state]);
          }));
          throw error;
        }
        console.log(engine,"NB01 version-independent image cache",before,"→",expected);
        const reads=names=>names.map(name=>counts.get(new URL(links[name]).pathname));
        const beforeReload=reads(["wide","opaque"]);
        offlineApp=true;
        await page.reload({waitUntil:"domcontentloaded"});
        await page.locator('html[data-pin2map-ready="true"]').waitFor({state:"attached"});
        const offlineField=await fixture(page,note,refs);
        for(const name of ["Panorama","Opakes Bild"]){
          const image=thumbnail(offlineField,name).locator("img");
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
    if(width===320||width===1280)
      await objectNotes(page,engine,width,origin+engine+width+"/manage/wide",width===320?"pin":"area");
    console.log(engine,width,height,"NB02 actual image and worker cache passed",JSON.stringify(box));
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
    const refs=[["Panorama",direct],["Opakes Bild",opaque]];
    const field=await fixture(page,note,refs);
    const image=thumbnail;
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
      await page.evaluate(()=>clearFixture());
    }
    const reopened=await fixture(page,note,refs);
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
    console.log(engine,width,height,"NB02 published HTTPS direct, opaque redirect and offline cache passed",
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
      await page.evaluate(()=>{window.clearFixture?.();});
      return fixture(page,note(...parts),parts.map(name=>[name,origin+name]));
    };
    const f=await render("refresh","svg","corrupt","forbidden","not-found","aborted","opaque","tall");
    const img=name=>thumbnail(f,name).locator("img");
    await img("refresh").waitFor();
    await img("svg").waitFor();
    await img("tall").scrollIntoViewIfNeeded();
    // WebKit reports the CSS viewport for SVG inside a sized <img>.
    // Check intrinsic dimensions on the actual decoded resource before layout.
    assert.deepEqual(await img("svg").evaluate(async el=>{
      const source=new Image();
      source.src=el.src;await source.decode();
      return [source.naturalWidth,source.naturalHeight,getComputedStyle(el).objectFit];
    }),[48,24,"contain"]);
    assert.equal(await page.evaluate(()=>window.nb01Executed),undefined);
    const tallBox=await img("tall").boundingBox();
    assert.equal(tallBox.width,tallBox.height);
    assert.deepEqual(await img("tall").evaluate(el=>[el.naturalWidth,el.naturalHeight,getComputedStyle(el).objectFit]),[450,900,"contain"]);
    await waited(()=>["corrupt","forbidden","not-found","aborted"].every(name=>counts.has(new URL(origin+name).pathname)),
      "Not every broken fixture was requested");
    for(const name of ["corrupt","forbidden","not-found","aborted"]){
      assert.equal(await f.getByRole("link",{name,exact:true}).count(),1);
      assert.equal(await img(name).count(),0);
    }
    const failed=f.getByRole("button",{name:"Bildplatz 3, belegt, corrupt",exact:true});
    await failed.click();
    const gallery=page.locator(".note-image-viewer");
    const fallback=gallery.getByRole("link",{name:"corrupt",exact:true});
    await fallback.waitFor();
    assert.equal(await fallback.getAttribute("href"),origin+"corrupt");
    assert.equal(await fallback.getAttribute("rel"),"noopener noreferrer");
    await screenshot(page,engine+"-retry");
    const path=new URL(origin+"corrupt").pathname;
    const attempts=counts.get(path);
    await gallery.getByRole("button",{name:"Erneut versuchen"}).click();
    await waited(()=>counts.get(path)>attempts,"No provider retry");
    await fallback.waitFor();
    await page.keyboard.press("Escape");
    await gallery.waitFor({state:"detached"});
    assert.ok(await failed.isVisible());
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
