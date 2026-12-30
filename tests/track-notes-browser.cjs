"use strict";
const assert=require("node:assert/strict");
const path=require("node:path");
const { chromium,webkit }=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
const fixtures=path.join(__dirname,"fixtures/track-notes");
(async()=>{
 for(const engine of [chromium,webkit]){
  const browser=await engine.launch({headless:true});
  try{
   const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:"block",ignoreHTTPSErrors:true});
   const errors=[];page.on("pageerror",error=>errors.push(error.message));
   await page.addInitScript(()=>{
    navigator.geolocation.watchPosition=next=>{window.traceGps=next;return 0;};
    navigator.geolocation.clearWatch=()=>{};
   });
   await page.goto(base,{waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
   const capture=async name=>{
    if(process.env.PIN2MAP_TRACK_ARTIFACTS)await page.screenshot({path:path.join(
     process.env.PIN2MAP_TRACK_ARTIFACTS,engine.name()+"-"+name+".png")});
   };
   const showImport=async(files,folder=false)=>{
    await page.locator("#transferButton").click();
    await page.locator(folder?"#transferFolderInput":"#transferFileInput").setInputFiles(folder?
     path.join(fixtures,files):files.map(file=>path.join(fixtures,file)));
    await page.locator("#transferConfirm").waitFor();
    await page.locator("#transferAdd").click();await page.locator("#transferPanel").waitFor({state:"hidden"});
   };
   const red=page.locator('.project-track-path[stroke="#B91C1C"]');
   const editor=page.getByRole("dialog",{name:"Track bearbeiten"});
   await showImport(["Ordner/Kuestenwege/Jobourg.gpx"]);
   await red.waitFor();
   assert.equal(await editor.isVisible(),false);
   assert.equal(await page.locator(".active-track-waypoint").count(),2);
   await capture("03-aktiv");
   const end=page.getByRole("button",{name:"Jobourg · Start und Ziel",exact:true});
   const zoom=page.locator(".pin-zoom-level");
   const oldZoom=await zoom.textContent();
   await end.click();await editor.waitFor();
   assert.equal(await zoom.textContent(),oldZoom);
   const area=await editor.boundingBox(),handle=await end.boundingBox();
   assert.ok(handle.y+handle.height/2>area.y+area.height,
    "The pressed track point is visible below the dialog");
   await capture("02-dialog");
   await editor.locator("#geometryTagField").click();
   const tags=page.getByRole("dialog",{name:"Jobourg",exact:true});
   await tags.getByRole("button",{name:"Schließen",exact:true}).click();
   await editor.locator("#geometryNotes").click({position:{x:10,y:8}});
   const notes=page.locator("#geometryMobileNoteEditor");
   await notes.waitFor();
   const text=notes.locator("#geometryNoteEditorText");
   assert.equal(await notes.locator("header #geometryNoteEditorDone").getAttribute("aria-label"),"Speichern und schließen");
   assert.match(await text.textContent(),/\bkm\b/,"The import adds the track length to the note");
   assert.equal(await text.evaluate(node=>node===document.activeElement),false,
    "The imported track already has a note and opens without input focus");
   assert.equal(await text.getAttribute("contenteditable"),"true");
   await capture("05-importnotiz-ohne-fokus");
   await text.fill("Karte https://example.org/weg");
   await text.getByRole("link",{name:"https://example.org/weg"}).waitFor();
   await capture("06-bearbeiten");
   await notes.locator("#geometryNoteEditorDone").click();
   await editor.getByRole("button",{name:"Dialog schließen"}).click();
   assert.equal(await red.count(),1);
   const center=await end.boundingBox();
   const x=center.x+center.width/2,y=center.y+center.height/2;
   await page.mouse.move(x,y);await page.mouse.down();
   await page.waitForFunction(()=>document.querySelector(".pin-zoom-level").textContent==="18");
   await page.mouse.up();
   assert.equal(await editor.isVisible(),false);
   const held=await end.boundingBox();
   assert.ok(Math.hypot(center.x-held.x,center.y-held.y)<=2,"Held map pixel stays anchored");
   await page.mouse.move(held.x+held.width/2,held.y+held.height/2);await page.mouse.down();
   await page.waitForFunction(()=>document.querySelector(".pin-zoom-level").textContent==="14");
   await page.mouse.up();
   assert.equal(await editor.isVisible(),false);
   assert.equal(await red.count(),1);
   await showImport("Ordner/Kuestenwege",true);
   assert.equal(await page.locator(".project-track-path").count(),3);
   assert.equal(await red.count(),0);
   assert.equal(await editor.isVisible(),false);
   await capture("04-gruppe");
   await showImport(["Einzeln/Abschnitte.gpx","Einzeln/Nur-Wegpunkte.gpx"]);
   assert.equal(await red.count(),2);
   assert.equal(await editor.isVisible(),false);
   await page.evaluate(()=>{
    const original=L.Map.prototype.fitBounds;
    window.trackFits=[];
    L.Map.prototype.fitBounds=function(points,opts){
      window.trackFits.push(points);
      return original.call(this,points,opts);
    };
   });
   const gps=page.locator("#liveGpsButton");
   const fix=async lng=>page.evaluate(lng=>window.traceGps({
    coords:{latitude:48.78,longitude:lng,accuracy:6},timestamp:Date.now()
   }),lng);
   await gps.click();await fix(9.18);
   assert.equal(await gps.getAttribute("data-gps-mode"),"follow");
   const followingZoom=await zoom.textContent();
   await page.evaluate(()=>window.trackFits=[]);
   await showImport(["Einzeln/Doppelstrecke.gpx","Einzeln/Nur-Wegpunkte.gpx"]);
   assert.equal(await gps.getAttribute("data-gps-mode"),"free");
   assert.equal(await page.locator('.project-track-path[stroke="#B91C1C"]').count(),0);
   const fit=await page.evaluate(()=>window.trackFits);
   assert.equal(fit.length,1);
   assert.ok(fit[0].length>2);
   assert.equal(await page.getByRole("dialog",{name:"Track bearbeiten"}).isVisible(),false);
   const after=await zoom.textContent();
   await fix(9.22);
   assert.equal(await zoom.textContent(),after);
   await gps.click();
   assert.equal(await gps.getAttribute("data-gps-mode"),"follow");
   assert.equal(await zoom.textContent(),followingZoom);
   await gps.click();
   assert.equal(await gps.getAttribute("data-gps-mode"),"off");
   assert.deepEqual(errors,[]);
   console.log(engine.name(),"track import fit, activation, dialog pan, visual notes and anchored hold zoom");
  }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
