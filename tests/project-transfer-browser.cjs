"use strict";
/* Real Chromium integration: project transfer UI, IndexedDB and download.
 * Fresh ephemeral browser context only; never touches the user's project. */
const assert=require("node:assert/strict");
const {chromium}=require("playwright");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PIN2MAP_CHROMIUM_EXECUTABLE?
  {executablePath:process.env.PIN2MAP_CHROMIUM_EXECUTABLE}:{})});
 try{
  for(const view of [{name:"desktop",width:1100,height:780,mobile:false},
                     {name:"iphone",width:375,height:667,mobile:true}]){
   const context=await browser.newContext({viewport:{width:view.width,height:view.height},
     isMobile:view.mobile,hasTouch:view.mobile,timezoneId:"Europe/Berlin",acceptDownloads:true,serviceWorkers:"block"});
   try{
    await context.route("https://nominatim.openstreetmap.org/**",route=>route.fulfill({json:{}}));
    const page=await context.newPage(),errors=[];
    await page.addInitScript(()=>{
      Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{window.copiedPinTexts=text;},readText:async()=>{
          if(window.obsidianClipboard===undefined)throw new DOMException("Clipboard denied","NotAllowedError");
          return window.obsidianClipboard;
        }}});
    });
    if(view.mobile)await page.addInitScript(()=>{
      Object.defineProperty(navigator,"platform",{value:"MacIntel"});
      Object.defineProperty(navigator,"maxTouchPoints",{value:5});
    });
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(base,{waitUntil:"domcontentloaded",timeout:30000});
    await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true",null,{timeout:25000});
    const encoded=await page.evaluate(()=>{
      const project=window.Pin2MapProjectModel.defaultProject();
      project.pins=[{id:"imported-pin",name:"Transfervertrag",layerId:"private",
        lat:48.1,lng:9.2,note:"Beibehalten",url:"https://example.org/weg",createdAt:"2026-12-01T12:34:00Z"}];
      return window.Pin2MapProjectTransfer.encodeProject(project);
    });
    const upload=async(name,content)=>{
      await page.locator("#transferFileInput").setInputFiles({name,mimeType:"application/json",
        buffer:Buffer.from(content,"utf8")});
    };
    const snapshot=async()=>page.evaluate(async()=>{
      const db=await window.Pin2MapIndexedDBProjectStore.open();
      try{return await db.loadProject();}finally{db.close();}
    });
    const launcher=page.locator("#transferButton");
    assert.deepEqual(await launcher.evaluate(button=>({
      background:getComputedStyle(button).backgroundColor,
      icon:getComputedStyle(button.querySelector("svg")).stroke
    })),{background:"rgb(39, 131, 72)",icon:"rgb(255, 255, 255)"});
    await launcher.click();
    const panel=page.locator("#transferPanel");
    await panel.waitFor({state:"visible"});
    assert.equal(await panel.locator("h2").textContent(),"Importieren / Exportieren");
    assert.equal(await panel.evaluate(dialog=>dialog.matches(":modal")),true);
    const geometry=await panel.evaluate(dialog=>{
      const rect=dialog.getBoundingClientRect();
      return {x:Math.abs(rect.x+rect.width/2-innerWidth/2),
        y:Math.abs(rect.y+rect.height/2-innerHeight/2),
        backdrop:getComputedStyle(dialog,"::backdrop").backgroundColor};
    });
    assert.ok(geometry.x<2&&geometry.y<2,JSON.stringify(geometry));
    assert.equal(geometry.backdrop,"rgba(12, 22, 32, 0.32)");
    await page.locator("#transferOpenImport").click();
    await upload("RouteTest.pin2map",encoded);
    await page.locator("#transferConfirm").waitFor({state:"visible"});
    assert.match(await page.locator("#transferFileSummary").textContent(),/1 Pins/);
    await page.locator("#transferAdd").click();
    await page.waitForFunction(async()=>{
      const db=await window.Pin2MapIndexedDBProjectStore.open();
      try{return (await db.loadProject())?.pins?.some(p=>p.name==="Transfervertrag");}
      finally{db.close();}
    },null,{timeout:15000});
    let current=await snapshot();
    assert.equal(current.pins.length,1);
    const spotlight=page.locator(".p2m-import-spotlight");
    await spotlight.waitFor({state:"visible"});
    assert.equal(await spotlight.locator("mask circle").count(),1);
    await spotlight.waitFor({state:"hidden",timeout:11000});
    const addedLayer=current.layers.find(l=>l.id===current.pins[0].layerId);
    assert.ok(addedLayer&&addedLayer.name.includes("RouteTest"),"Import uses one file-named layer");
    await page.locator("#transferButton").click();
    await page.locator("#transferOpenExport").click();
    if(view.mobile){
      await page.evaluate(()=>{
        for(const [key,value] of Object.entries({pageTop:36,height:408}))
          Object.defineProperty(visualViewport,key,{configurable:true,value});
        visualViewport.dispatchEvent(new Event("resize"));
      });
      const exportBounds=await panel.boundingBox();
      const saveBounds=await page.locator("#transferExport").boundingBox();
      assert.ok(exportBounds.y>=36&&exportBounds.y+exportBounds.height<=444);
      assert.ok(saveBounds.y+saveBounds.height<=444);
      await page.evaluate(()=>{
        delete visualViewport.pageTop;
        delete visualViewport.height;
        visualViewport.dispatchEvent(new Event("resize"));
      });
    }
    await page.locator("#transferExportName").fill("Küstenreise.pin2map");
    await page.evaluate(()=>{
      const createObjectURL=URL.createObjectURL;
      URL.createObjectURL=blob=>{
        window.projectExportType=blob.type;
        return createObjectURL.call(URL,blob);
      };
    });
    const mapUrl=page.url();
    const downloadPromise=page.waitForEvent("download",{timeout:10000});
    await page.locator("#transferExport").click();
    const download=await downloadPromise;
    assert.equal(download.suggestedFilename(),"Küstenreise.pin2map");
    assert.match(download.url(),/^blob:/);
    assert.equal(await page.evaluate(()=>window.projectExportType),"application/octet-stream");
    const bytes=fs.readFileSync(await download.path(),"utf8");
    assert.ok(bytes.includes("Transfervertrag"),"Downloaded project contains imported pin");
    await panel.waitFor({state:"hidden"});
    if(view.mobile){
      await page.evaluate(()=>{
        window.projectExportType=null;
        Object.defineProperty(navigator,"canShare",{value:({files})=>files.length===1&&files[0] instanceof File});
        Object.defineProperty(navigator,"share",{value:async ({files:[file]})=>{
          window.projectHandoff={name:file.name,type:file.type,active:navigator.userActivation.isActive,
            content:await file.text()};
          if(!window.acceptProjectHandoff)throw new DOMException("Cancelled","AbortError");
        }});
      });
      await launcher.click();
      await page.locator("#transferOpenExport").click();
      await page.locator("#transferExport").click();
      await page.waitForFunction(()=>document.querySelector("#transferFeedback").textContent==="Speichern abgebrochen.");
      assert.equal(await panel.isVisible(),true);
      await page.evaluate(()=>{window.acceptProjectHandoff=true;});
      await page.locator("#transferExport").click();
      await panel.waitFor({state:"hidden"});
      const {content,...file}=await page.evaluate(()=>window.projectHandoff);
      assert.deepEqual(file,{name:"Küstenreise.pin2map",type:"application/json",active:true});
      const {created,...document}=JSON.parse(content);
      const {created:downloadCreated,...downloadDocument}=JSON.parse(bytes);
      assert.ok(Date.parse(created)>=Date.parse(downloadCreated));
      assert.deepEqual(document,downloadDocument);
      assert.equal(await page.evaluate(()=>window.projectExportType),null);
      assert.equal(page.url(),mapUrl);
    }
    await page.locator("#transferButton").click();
    await page.locator("#transferOpenExport").click();
    const name=page.locator("#transferExportName");
    assert.equal(await name.evaluate(field=>field.selectionEnd-field.selectionStart), (await name.inputValue()).length);
    await page.getByLabel("Nur Sichtbare",{exact:true}).check();
    await page.getByLabel("Pin-Notizen",{exact:true}).check();
    assert.equal(await page.locator("#transferScope").isVisible(),true);
    assert.equal(await page.getByLabel("Nur Sichtbare",{exact:true}).isChecked(),true);
    await page.locator("#transferExport").click();
    const notes=page.locator("#pinNotesExport");
    await notes.waitFor({state:"visible"});
    assert.equal(await notes.locator("h2").textContent(),"Objektnotizen");
    assert.equal(await notes.locator("h4").textContent(),"Transfervertrag");
    const note=notes.locator("textarea");
    assert.equal(await note.inputValue(),"Beibehalten");
    if(view.mobile){
      await note.fill("Erste Zeile\nZweite Zeile");
      await note.focus();
      await page.evaluate(()=>{
        Object.defineProperty(visualViewport,"height",{configurable:true,value:310});
        visualViewport.dispatchEvent(new Event("resize"));
      });
      const footer=await notes.locator("footer").boundingBox();
      const dialogBox=await notes.boundingBox();
      assert.equal(Math.round(dialogBox.y+dialogBox.height),310);
      const listBox=await notes.locator("#pinNotesExportList").boundingBox();
      const noteBox=await note.boundingBox();
      assert.ok(noteBox.y>=listBox.y&&noteBox.y+noteBox.height<=listBox.y+listBox.height);
      assert.ok(footer.y+footer.height<=310);
      await page.evaluate(()=>{
        delete visualViewport.height;
        visualViewport.dispatchEvent(new Event("resize"));
      });
    }
    await note.fill(Array.from({length:30},(_,i)=>"Lange Notiz – Zeile "+i).join("\n"));
    assert.ok(await note.evaluate(field=>field.scrollHeight<=field.clientHeight+1));
    assert.ok(await notes.locator("#pinNotesExportList").evaluate(list=>list.scrollHeight>list.clientHeight));
    await note.fill("Erweiterte Notiz");
    await page.locator("#pinNotesExportCopy").click();
    const plain="Transfervertrag\n48.1, 9.2\n01.12.2026 • 13:34\nhttps://example.org/weg\nErweiterte Notiz";
    await page.waitForFunction(expected=>window.copiedPinTexts===expected,plain);
    assert.equal(await notes.locator("a").getAttribute("href"),"https://example.org/weg");
    assert.equal(await notes.locator("a").getAttribute("target"),"_blank");
    await page.evaluate(()=>{
      const prototype=window.Pin2MapPinNotesExport.prototype;
      const send=prototype.send;
      prototype.send=function(){
        this.getObsidian=()=>({vault:"Test",folder:""});
        this.openObsidian=uri=>{window.obsidianUri=uri;};
        return send.call(this);
      };
    });
    await notes.getByRole("button",{name:"Obsidian",exact:true}).click();
    const uri=new URL(await page.evaluate(()=>window.obsidianUri));
    assert.equal(uri.searchParams.get("content"),"\n---\n#### "+plain+"\n\n");
    const textDownload=page.waitForEvent("download");
    await page.locator("#pinNotesExportSave").click();
    const textFile=await textDownload;
    assert.match(textFile.suggestedFilename(),/\.txt$/);
    assert.equal(fs.readFileSync(await textFile.path(),"utf8"),plain);
    await page.locator("#pinNotesExportDone").click();
    await page.waitForFunction(async()=>{
      const db=await window.Pin2MapIndexedDBProjectStore.open();
      try{return (await db.loadProject()).pins[0].note==="Erweiterte Notiz";}finally{db.close();}
    });
    await page.locator("#transferButton").click();
    await page.locator("#transferOpenImport").click();
    await upload("bad.pin2map",'{invalid');
    await page.waitForFunction(()=>document.querySelector("#transferFeedback")?.textContent.includes("Import nicht möglich"),null,{timeout:10000});
    const afterInvalid=await snapshot();
    assert.equal(afterInvalid.pins.length,1);
    assert.equal(afterInvalid.pins[0].name,"Transfervertrag");
    await upload("Replace.pin2map",encoded);
    await page.locator("#transferConfirm").waitFor({state:"visible"});
    await page.locator("#transferReplace").click();
    await page.locator("#transferReplaceProceed").click();
    await page.waitForFunction(async()=>{
      const db=await window.Pin2MapIndexedDBProjectStore.open();
      try{
        const p=await db.loadProject();
        return p?.pins?.length===1&&p.pins[0].id==="imported-pin"&&
          p.pins[0].layerId==="private";
      }finally{db.close();}
    },null,{timeout:15000});
    current=await snapshot();
    assert.equal(current.pins[0].note,"Beibehalten");
    const gpx='<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Testweg</name>'+
      '<trkseg><trkpt lat="48.1" lon="9.2"><ele>100</ele></trkpt><trkpt lat="48.2" lon="9.3"><ele>282</ele></trkpt></trkseg></trk></gpx>';
    await page.locator("#transferButton").click();
    await page.locator("#transferOpenImport").click();
    await upload("Einzelroute.gpx",gpx.replaceAll("48.1","48.5").replaceAll("48.2","48.6"));
    await page.locator("#transferConfirm").waitFor({state:"visible"});
    assert.match(await page.locator("#transferFileSummary").textContent(),/1 Pins, 0 Flächen, 0 Flüsse/);
    await page.locator("#transferAdd").click();
    await page.locator("#transferPanel").waitFor({state:"hidden"});
    const temporary=fs.mkdtempSync(path.join(os.tmpdir(),"pin2map-gpx-"));
    const folder=path.join(temporary,"Radtouren");
    try{
      fs.mkdirSync(path.join(folder,"Etappen"),{recursive:true});
      fs.writeFileSync(path.join(folder,"Ost.gpx"),gpx);
      fs.writeFileSync(path.join(folder,"Etappen","West.GPX"),
        '<gpx><rte><name>Weststrecke</name><rtept lat="47" lon="8"/><rtept lat="48" lon="9"/></rte></gpx>');
      fs.writeFileSync(path.join(folder,"Notizen.txt"),"Kein Track");
      fs.writeFileSync(path.join(folder,"._Ost.gpx"),"AppleDouble, kein XML");
      fs.mkdirSync(path.join(folder,"__MACOSX"));
      fs.writeFileSync(path.join(folder,"__MACOSX","Ost.gpx"),"Archivmetadaten, kein XML");
      await page.locator("#transferButton").click();
      await page.locator("#transferOpenImport").click();
      const folderInput=page.locator("#transferFolderInput");
      if(view.mobile&&process.env.PIN2MAP_CHROMIUM_EXECUTABLE){
       // A host Chrome directory dialog can block in the CI mobile emulation.
       // Deliver the same browser FileList to the actual change listener.
       const paths=["._Ost.gpx","__MACOSX/Ost.gpx","Ost.gpx","Etappen/West.GPX","Notizen.txt"];
       await folderInput.evaluate((input,entries)=>{
        const transfer=new DataTransfer();
        for(const [relative,content] of entries){
         const file=new File([content],relative.split("/").at(-1));
         Object.defineProperty(file,"webkitRelativePath",{value:"Radtouren/"+relative});
         transfer.items.add(file);
        }
        input.files=transfer.files;
        input.dispatchEvent(new Event("change",{bubbles:true}));
       },paths.map(relative=>[relative,fs.readFileSync(path.join(folder,relative),"utf8")]));
      }else await folderInput.setInputFiles(folder);
      await page.locator("#transferConfirm").waitFor({state:"visible"});
      assert.equal(await page.locator("#transferFileInfo").textContent(),"Radtouren");
      assert.match(await page.locator("#transferFileSummary").textContent(),/2 Pins, 0 Flächen, 0 Flüsse/);
      await page.locator("#transferAdd").click();
      await page.locator("#transferPanel").waitFor({state:"hidden"});
    }finally{fs.rmSync(temporary,{recursive:true,force:true});}
    current=await snapshot();
    assert.equal(current.rivers.length,0);
    const pins=current.pins.filter(pin=>pin.gpxAttachment);
    assert.deepEqual(pins.map(pin=>pin.name).sort(),["Einzelroute","Ost","West"]);
    const layer=current.layers.find(item=>item.name==="Radtouren");
    assert.equal(pins.filter(pin=>pin.layerId===layer.id).length,2);
    assert.deepEqual(pins.find(pin=>pin.name==="West").gpxAttachment.chains,[[[47,8],[48,9]]]);
    await page.waitForFunction(()=>document.querySelectorAll(".p2m-import-spotlight mask circle").length===2);
    assert.equal(await spotlight.evaluate(svg=>{
      const {width,height}=svg.viewBox.baseVal;
      return [...svg.querySelectorAll("mask circle")].every(circle=>{
        const {cx,cy}=circle;
        return cx.baseVal.value>0&&cx.baseVal.value<width&&cy.baseVal.value>0&&cy.baseVal.value<height;
      });
    }),true,"Both newly imported pins fit inside the map");
    assert.match(pins.find(pin=>pin.name==="Ost").gpxAttachment.summary,/^\(\d+,\d km, 182 Hm\)$/);
    const track=page.locator('.leaflet-overlay-pane path[stroke="#ed4035"]');
    const openTrackPin=async name=>{
      if(await page.locator("#pinPanel").isVisible())await page.locator("#closePin").dispatchEvent("click");
      await page.getByRole("button",{name:"Alle sichtbaren Pins anzeigen"}).click();
      await page.locator("#map .address-label").getByText(name+"\n"+pins.find(pin=>pin.name===name).gpxAttachment.summary,{exact:true}).dispatchEvent("click");
    };
    const showTrack=async name=>{
      await openTrackPin(name);
      await page.locator("#pinGpxRoute").dispatchEvent("click");
      await track.first().waitFor({state:"attached"});
      await page.locator("#pinPanel").waitFor({state:"hidden"});
    };
    await page.route(/api\.open-meteo\.com/,route=>route.fulfill({status:503,body:""}));
    await openTrackPin("Einzelroute");
    await page.locator("#pinWeather").dispatchEvent("click");
    assert.equal(await page.locator("#pinGpxActions").isVisible(),false);
    assert.equal(await page.locator("#favoritesButton").isVisible(),false);
    await page.locator("#pinWeather").dispatchEvent("click");
    assert.equal(await page.locator("#pinGpxActions").isVisible(),true);
    await showTrack("Einzelroute");
    await openTrackPin("Einzelroute");
    await page.locator("#deletePin").click();
    await page.locator('#deleteDialog button[value="confirm"]').click();
    await track.first().waitFor({state:"detached"});
    await showTrack("West");
    await openTrackPin("West");
    await page.locator("#map .pin-icon:has(.pin-marker.selected)").evaluate((marker,pointerType)=>{
      const init={pointerId:1,pointerType,isPrimary:true,button:0,bubbles:true,cancelable:true};
      marker.dispatchEvent(new PointerEvent("pointerdown",init));
      marker.dispatchEvent(new PointerEvent("pointerup",init));
    },view.mobile?"touch":"mouse");
    await page.locator("#pinPanel").waitFor({state:"hidden"});
    assert.ok(await track.count(),"Closing the pin preserves its track");
    await showTrack("Ost");
    assert.equal(await track.count(),2);
    await openTrackPin("Ost");
    await page.locator("#pinGpxHideAll").dispatchEvent("click");
    await track.first().waitFor({state:"detached"});
    await showTrack("West");
    await page.locator("#closePin").dispatchEvent("click");
    await page.locator("#layersButton").click();
    const folderLayer=page.locator("#layersList .list-dialog-row").filter({hasText:"Radtouren"});
    await folderLayer.getByRole("button",{name:"Ebene bearbeiten"}).click();
    await page.locator("#layersList .layer-inline-editor").getByRole("button",{name:"Löschen",exact:true}).click();
    await page.getByRole("button",{name:"Die Ebene als Ganzes"}).click();
    await track.first().waitFor({state:"detached"});
    await page.locator("#layersClose").click();
    const withEmpty=JSON.parse(encoded);
    withEmpty.project.layers.push({id:"hidden",name:"Ausgeblendet",color:"#326cc2",visible:false});
    withEmpty.project.pins.push({id:"empty",name:"Leerer Pin",layerId:"hidden",lat:49,lng:10});
    withEmpty.project.pins.push({id:"twin",name:"Deckungsgleich",layerId:"private",lat:48.1,lng:9.2});
    withEmpty.project.areas=[{id:"cover",name:"Überlagernde Fläche",kind:"area",layerId:"private",
      geometry:{type:"Polygon",coordinates:[[[9,48],[9.4,48],[9.4,48.4],[9,48]]]}}];
    await launcher.click();
    await page.locator("#transferOpenImport").click();
    await upload("Alle-Notizen.pin2map",JSON.stringify(withEmpty));
    await page.locator("#transferReplace").click();
    await page.locator("#transferReplaceProceed").click();
    await panel.waitFor({state:"hidden"});
    await launcher.click();
    await page.locator("#transferOpenExport").click();
    await page.getByLabel("Pin-Notizen",{exact:true}).check();
    await page.locator("#transferExport").click();
    await notes.waitFor({state:"visible"});
    assert.equal(await notes.getByRole("heading",{name:"Überlagernde Fläche"}).count(),1);
    assert.equal(await notes.getByRole("textbox",{name:"Notiz zu Leerer Pin"}).count(),0);
    await notes.getByRole("button",{name:"Transfervertrag",exact:true}).click();
    await page.locator("#notesMapReturnButton").click();
    await notes.waitFor({state:"visible"});
    assert.equal(await notes.getByRole("textbox",{name:"Notiz zu Leerer Pin"}).count(),0);
    await page.locator("#pinNotesExportCopy").click();
    assert.doesNotMatch(await page.evaluate(()=>window.copiedPinTexts),/Leerer Pin/);
    await page.locator("#pinNotesExportDone").click();
    await launcher.click();
    await page.locator("#transferOpenExport").click();
    await page.getByLabel("Alles",{exact:true}).check();
    await page.locator("#transferExport").click();
    const empty=notes.getByRole("textbox",{name:"Notiz zu Leerer Pin"});
    assert.equal(await empty.inputValue(),"");
    assert.ok(await empty.evaluate(field=>field.clientHeight<45));
    const hide=notes.getByRole("button",{name:"Leere ausblenden"});
    await hide.click();
    await empty.waitFor({state:"hidden"});
    await page.locator("#pinNotesExportCopy").click();
    const withoutEmpty=plain.replace("Erweiterte Notiz","Beibehalten");
    assert.equal(await page.evaluate(()=>window.copiedPinTexts),withoutEmpty);
    const filteredDownload=page.waitForEvent("download");
    await page.locator("#pinNotesExportSave").click();
    assert.equal(fs.readFileSync(await (await filteredDownload).path(),"utf8"),withoutEmpty);
    await notes.getByRole("button",{name:"Obsidian",exact:true}).click();
    const filteredUri=new URL(await page.evaluate(()=>window.obsidianUri));
    assert.equal(filteredUri.searchParams.get("content"),"\n---\n#### "+withoutEmpty+"\n\n");
    await notes.getByRole("button",{name:"Leere einblenden"}).click();
    await empty.waitFor({state:"visible"});
    await page.locator("#pinNotesExportCopy").click();
    const all=await page.evaluate(()=>window.copiedPinTexts);
    assert.ok(all.startsWith("Leerer Pin\n49, 10\n\nDeckungsgleich"));
    const longNote=notes.getByRole("textbox",{name:"Notiz zu Transfervertrag"});
    await longNote.fill("Lange Notiz ".repeat(240));
    await page.evaluate(()=>{window.obsidianUri=null;});
    await notes.getByRole("button",{name:"Obsidian",exact:true}).click();
    await page.waitForFunction(()=>window.obsidianUri!==null);
    const longUri=new URL(await page.evaluate(()=>window.obsidianUri));
    assert.equal(longUri.searchParams.get("clipboard"),"true");
    assert.equal(await notes.getByRole("link",{name:"Export in Obsidian öffnen"}).count(),0);
    const markdown=await page.evaluate(()=>window.copiedPinTexts);
    assert.ok(markdown.startsWith("\n---\n"));
    assert.ok(markdown.endsWith("\n\n"));
    const zoomLabel=page.locator(".pin-zoom-level");
    const startZoom=Number(await zoomLabel.textContent());
    assert.equal(await page.locator("#map .p2m-area-name-wrap").count(),1);
    const pinVisit=notes.getByRole("button",{name:"Transfervertrag",exact:true});
    await pinVisit.click();
    await notes.waitFor({state:"hidden"});
    assert.equal(await page.locator("#pinName").inputValue(),"Transfervertrag");
    const focus=page.locator(".p2m-notes-spotlight");
    await focus.waitFor({state:"visible"});
    await focus.locator("mask circle").waitFor({state:"attached"});
    assert.equal(await focus.locator("mask circle").count(),1);
    assert.ok(Number(await zoomLabel.textContent())>startZoom);
    assert.equal(await page.locator("#map .p2m-area-name-wrap").count(),0);
    assert.equal(await page.locator("#map .pin-marker").count(),1);
    await page.locator("#notesMapReturnButton").click();
    await notes.waitFor({state:"visible"});
    await page.locator(".p2m-notes-spotlight").waitFor({state:"hidden"});
    assert.equal(Number(await zoomLabel.textContent()),startZoom);
    assert.equal(await page.locator("#map .p2m-area-name-wrap").count(),1);
    await empty.fill("Neue Notiz");
    await page.locator("#pinNotesExportDone").click();
    const shapes=JSON.parse(encoded);
    shapes.project.pins=[];
    const notesPolygon={type:"Polygon",coordinates:[[[9,48],[9.1,48],[9.1,48.1],[9,48]]]};
    shapes.project.areas=[
      {id:"area",kind:"area",name:"Flächenname",layerId:"private",geometry:notesPolygon,note:"Flächennotiz"},
      {id:"lake",kind:"lake",name:"Seename",layerId:"private",geometry:notesPolygon,note:"Seenotiz"}
    ];
    shapes.project.rivers=[{id:"river",name:"Flussname",layerId:"private",chains:[[[48,9],[48.1,9.1]]],note:"Flussnotiz"}];
    await launcher.click();
    await page.locator("#transferOpenImport").click();
    await upload("Geometrien.pin2map",JSON.stringify(shapes));
    await page.locator("#transferReplace").click();
    await page.locator("#transferReplaceProceed").click();
    await panel.waitFor({state:"hidden"});
    await launcher.click();
    await page.locator("#transferOpenExport").click();
    await page.locator("#transferExport").click();
    await notes.waitFor({state:"visible"});
    await page.locator("#pinNotesExportCopy").click();
    assert.equal(await page.evaluate(()=>window.copiedPinTexts),
      "Flächenname\nFlächennotiz\n\nSeename\nSeenotiz\n\nFlussname\nFlussnotiz");
    await notes.getByRole("button",{name:"Flächenname",exact:true}).click();
    await page.locator("#geometryEditor").waitFor({state:"visible"});
    assert.equal(await page.locator("#map .p2m-area-name-wrap").count(),1);
    await page.locator("#notesMapReturnButton").click();
    assert.equal(await page.locator("#map .p2m-area-name-wrap").count(),2);
    await notes.getByRole("button",{name:"Flussname",exact:true}).click();
    await page.locator("#geometryEditor").waitFor({state:"visible"});
    await page.locator("#notesMapReturnButton").click();
    await notes.getByRole("textbox",{name:"Notiz zu Flussname"}).fill("Bearbeitet");
    await page.locator("#pinNotesExportDone").click();
    await page.waitForTimeout(350);
    assert.equal((await snapshot()).rivers[0].note,"Bearbeitet");
    await launcher.click();
    await page.locator("#transferOpenImport").click();
    await page.getByRole("button",{name:"Obsidian-Notiz",exact:true}).click();
    await page.waitForFunction(()=>document.querySelector("#transferFeedback").textContent.includes("direkt in das Feld"));
    const sourceLink="obsidian://open?vault=Reisen&file=Notizen%2FTour.md";
    await page.getByLabel("Obsidian-Link zur Notiz").fill(sourceLink);
    const source=page.getByLabel("Markdown-Quelltext");
    await source.fill("Einleitung ohne Pin");
    await page.getByRole("button",{name:"Pins prüfen"}).click();
    assert.match(await page.locator("#transferFeedback").textContent(),/Keine vollständigen Pin-Blöcke/);
    await page.evaluate(url=>{
      window.obsidianClipboard=JSON.stringify({
        format:"pin2map-obsidian-v1",url,
        markdown:"Einleitung\n#### Hafen\n48.1, 9.2\n03.12.2026 • 12:34\nhttps://example.org/alt\nAm Wasser\n\n---\nZwischentext\n#### Markt\n49, 9\n04.12.2026 • 10:11\nMarkttag\n\n---\nNachtrag"
      });
      const schedule=window.setTimeout;
      window.setTimeout=function(fn,delay,...args){
        if(delay===15000)window.obsidianHighlightDuration=delay;
        return schedule.call(this,fn,delay,...args);
      };
    },sourceLink);
    await page.locator("#transferObsidianBack").click();
    await page.getByRole("button",{name:"Obsidian-Notiz",exact:true}).click();
    await page.locator("#transferConfirm").waitFor();
    assert.equal((await snapshot()).pins.length,0);
    assert.match(await page.locator("#transferFileSummary").textContent(),/^2 Pins/);
    assert.equal(await page.locator("#transferReplace").isVisible(),false);
    await page.locator("#transferAdd").click();
    await panel.waitFor({state:"hidden"});
    const obsidianImport=await snapshot();
    assert.deepEqual(obsidianImport.pins.map(({name,note,url})=>({name,note,url})),[
      {name:"Hafen",note:"Am Wasser",url:sourceLink},
      {name:"Markt",note:"Markttag",url:sourceLink}
    ]);
    assert.deepEqual(obsidianImport.pins.map(pin=>pin.layerId),["private","private"]);
    assert.equal(obsidianImport.layers.length,shapes.project.layers.length);
    await spotlight.waitFor({state:"visible"});
    await page.waitForFunction(()=>document.querySelectorAll(".p2m-import-spotlight mask circle").length===2);
    assert.equal(await page.evaluate(()=>window.obsidianHighlightDuration),15000);
    assert.equal(obsidianImport.areas.length,2);
    assert.equal(obsidianImport.rivers.length,1);
    if(!view.mobile){
      const peer=await context.newPage();
      await peer.goto(base,{waitUntil:"domcontentloaded"});
      await peer.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
      const addPin=async(target,x)=>{
        await target.mouse.click(x,Math.round(view.height*.68));
        await target.locator('#mapActionChooser button[aria-label="Pin setzen"]').click();
        await target.locator(".p2m-temporary-pin").click();
        await target.locator("#plateAreaConfirm .plate-area-yes").click();
      };
      await addPin(page,330);
      await page.waitForFunction(async()=>{
        const db=await Pin2MapIndexedDBProjectStore.open();
        try{return (await db.loadProject()).pins.length===3;}finally{db.close();}
      });
      const committed=(await snapshot()).pins.map(pin=>pin.id);
      await addPin(peer,760);
      await peer.getByRole("alert").filter({hasText:"Ein anderer Tab hat dieses Projekt gespeichert"}).waitFor();
      assert.deepEqual((await snapshot()).pins.map(pin=>pin.id),committed);
      const recovery=peer.waitForEvent("download");
      await peer.getByRole("button",{name:"Sicherung exportieren"}).click();
      const backup=await recovery;
      const recovered=JSON.parse(fs.readFileSync(await backup.path(),"utf8")).project.pins;
      assert.equal(recovered.length,3);
      assert.equal(recovered.filter(pin=>!committed.includes(pin.id)).length,1);
      await peer.close();
    }
    assert.equal(errors.length,0,errors.join("; "));
    console.log("[project-transfer] PASS "+view.name+" add, download, invalid-input isolation, replace, GPX single file and folder");
   }finally{await context.close();}
  }
 }finally{await browser.close();}
})().catch(error=>{console.error("[project-transfer] FAIL",error);process.exitCode=1;});
