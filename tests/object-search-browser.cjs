"use strict";
/* v275 live gate: predecessor-style compact object-search and immediate filtering. */
const assert=require("node:assert/strict");
const {chromium}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||
 "https://pin2map.github.io/pin2map-new-test/preview/";
const previewOrigin=new URL(base).origin;
const releaseAssets=new Map();
const isReleaseAsset=url=>url.origin===previewOrigin&&/\.(?:js|css)$/.test(url.pathname)&&
  /^pin2map-preview-v\d+$/.test(url.searchParams.get("__p2m_release")||"");
async function shareReleaseAssets(context){
 context.on("response",async response=>{
  const url=response.url();
  if(!response.ok()||releaseAssets.has(url)||!isReleaseAsset(new URL(url)))return;
  try{
   const body=await response.body();
   const headers=response.headers();
   delete headers["content-encoding"];
   delete headers["content-length"];
   delete headers["transfer-encoding"];
   releaseAssets.set(url,{status:response.status(),headers,body});
  }catch{
   // An interrupted download cannot supply a cache entry.
  }
 });
 await context.route(isReleaseAsset,route=>{
  const payload=releaseAssets.get(route.request().url());
  return payload?route.fulfill(payload):route.continue();
 });
}
(async()=>{
 const browser=await chromium.launch({headless:true,
  executablePath:process.env.PIN2MAP_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox"]});
 try{
  for(const width of [320,375,390,768,1280]){
   const height=width===320?568:width===375?667:width===390?844:width===768?1024:800;
   const context=await browser.newContext({viewport:{width,height},serviceWorkers:"block"});
   // Exercise the same live release in independent project databases while
   // reusing its immutable, release-keyed HTTP assets across viewports.
   await shareReleaseAssets(context);
   const page=await context.newPage(),errors=[];
   page.on("pageerror",err=>errors.push(err.message));
   const failedScripts=[];
   const isPageScript=request=>request.resourceType()==="script"&&
     new URL(request.url()).origin===new URL(base).origin;
   page.on("requestfailed",request=>{
    const reason=request.failure()?.errorText;
    if(isPageScript(request)&&reason!=="net::ERR_ABORTED")failedScripts.push([request.url(),reason]);
   });
   page.on("response",response=>{
    if(response.status()>=400&&isPageScript(response.request()))
     failedScripts.push([response.url(),response.status()]);
   });
   const start=async navigate=>{
    failedScripts.length=0;
    const initialErrorCount=errors.length;
    await navigate();
    const ready=()=>page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true",null,{timeout:30000});
    try{
     await ready();
    }catch(error){
     const browser=await page.evaluate(()=>({
      state:document.readyState,leaflet:typeof window.L,notice:document.querySelector("#notice")?.textContent
     }));
     console.error("Preview startup failed",JSON.stringify({
      width,url:page.url(),browser,failedScripts,errors:errors.slice(initialErrorCount)
     }));
     if(!failedScripts.length)throw error;
     // Keep every assertion on the recovered page. Only retry an observed
     // transport failure, never an unexplained application startup timeout.
     errors.splice(initialErrorCount);
     failedScripts.length=0;
     await page.reload({waitUntil:"domcontentloaded"});
     await ready();
    }
   };
   try{
    await start(()=>page.goto(base,{waitUntil:"domcontentloaded",timeout:35000}));
    await page.evaluate(async()=>{
     const dbName=location.pathname.includes("/preview/")?"pin2map-new-preview-v1":"pin2map-new-v1";
     const state=window.Pin2MapProjectModel.defaultProject();
     state.layers[1].visible=false;
     // Keep the test marker in the unobstructed map centre when the original
     // viewport is restored after search; never force-click through map buttons.
     state.viewport={lat:49.01,lng:8.405,zoom:8};
     const d=new Date(),y=new Date(d.getFullYear(),d.getMonth(),d.getDate()-1,12).toISOString();
     const today=new Date(d.getFullYear(),d.getMonth(),d.getDate(),12).toISOString();
     state.pins=[
      {id:"search-today",name:"Karlsruhe Bahnhof",lat:49.01,lng:8.405,layerId:"layer-1",note:"",url:"",createdAt:today,updatedAt:today},
      {id:"search-yesterday",name:"Berlin Mitte",lat:52.52,lng:13.4,layerId:"layer-1",note:"Notizprobe",url:"https://example.com/karlsruhe",createdAt:y,updatedAt:today,gpxAttachment:{filename:"tour.gpx",chains:[[[52.52,13.4],[52.53,13.41]]]}}
     ];
     // Repeated legacy records with one ID must not inflate the visible marker count.
     state.pins.push(...Array.from({length:6},()=>({...state.pins[0]})));
     state.areas=[{id:"search-area",name:"Karlsruhe Testgebiet",layerId:"layer-1",kind:"area",createdAt:today,
      geometry:{type:"Polygon",coordinates:[[[8.4,49],[8.41,49],[8.41,49.01],[8.4,49]]]},note:"Notizprobe",url:""}];
     const db=await new Promise((resolve,reject)=>{
      const req=indexedDB.open(dbName,1);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
     });
     await new Promise((resolve,reject)=>{
      const tx=db.transaction("kv","readwrite");
      tx.objectStore("kv").put(state,"appState");tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
     });db.close();
    });
    await start(()=>page.reload({waitUntil:"domcontentloaded"}));
    assert.equal(await page.locator(".pin-marker").count(),0,"hidden layer baseline");
    await page.locator("#searchInput").click();
    assert.equal(await page.locator("#searchInput").evaluate(el=>document.activeElement===el),true,
      "first tap must retain focus for typing");
    await page.keyboard.type("Karlsruhe");
    assert.equal(await page.locator("#searchInput").inputValue(),"Karlsruhe");
    await page.locator("#searchTypeMenu").waitFor({state:"visible"});
    assert.equal(await page.locator(".search-type-choice:visible").count(),4,"three geographic choices plus saved marker search");
    const assertSingleColumn=async label=>{
      const layout=await page.locator("#searchTypeMenu").evaluate(menu=>{
        const choices=[...menu.querySelectorAll(".search-type-choice")].map(el=>{
          const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom};
        });
        const list=menu.querySelector(".search-creation-choices"),style=getComputedStyle(list);
        return {display:style.display,direction:style.flexDirection,choices,
          hint:!!menu.querySelector(".search-creation-scroll-hint")};
      });
      assert.equal(layout.display,"flex",label+" must be a flex list");
      assert.equal(layout.direction,"column",label+" must be one column");
      assert.equal(layout.hint,false,label+" must not insert an unapproved compact bar");
      assert.equal(layout.choices.length,4,label+" must show all four entries");
      assert.ok(layout.choices.every(r=>Math.abs(r.left-layout.choices[0].left)<2),
        label+" every choice must start at the same x coordinate: "+JSON.stringify(layout));
      assert.ok(layout.choices.every((r,i)=>i===0||r.top>=layout.choices[i-1].bottom-1),
        label+" choices may never form two columns or overlap");
    };
    await assertSingleColumn("standard viewport "+width);
    const full=await page.locator("#searchTypeMenu").evaluate(menu=>{
      const m=menu.getBoundingClientRect(),s=document.querySelector("#searchForm").getBoundingClientRect();
      const last=menu.querySelector(".search-type-choice:last-child").getBoundingClientRect();
      return {menu:{left:m.left,right:m.right,top:m.top,bottom:m.bottom},
        search:{left:s.left,right:s.right,bottom:s.bottom},
        lastBottom:last.bottom,scroll:menu.scrollHeight,client:menu.clientHeight};
    });
    assert.ok(Math.abs((full.menu.left+full.menu.right-full.search.left-full.search.right)/2)<9,
      "dialog horizontally centered under search: "+JSON.stringify(full));
    assert.ok(full.menu.top>=full.search.bottom+7,"dialog immediately under search");
    assert.ok(full.menu.bottom<=height+1,"menu fits visible viewport");
    if(height-full.search.bottom>full.scroll+20){
      assert.ok(full.client>=full.scroll-2,"all four choices visible when there is room");
      assert.ok(full.lastBottom<=full.menu.bottom+1,"last choice must be fully visible");
    }
    // Layout contract is also exercised in dedicated Chromium + WebKit
    // tests with a truly constrained visualViewport and keyboard transitions.
    assert.equal(await page.locator(".object-search-options:visible").count(),0,"specialized options are not yet visible");
    const launcherPriority=await page.evaluate(()=>{
     const button=document.querySelector("#basemapButton"),b=button.getBoundingClientRect();
     const menu=document.querySelector("#searchTypeMenu"),m=menu.getBoundingClientRect();
     const x=(b.left+b.right)/2,y=(b.top+b.bottom)/2;
     const overlap=x>=m.left&&x<=m.right&&y>=m.top&&y<=m.bottom;
     const hit=document.elementFromPoint(x,y);
     return {overlap,isMenu:!!hit?.closest("#searchTypeMenu"),isButton:!!hit?.closest("#basemapButton")};
    });
    assert.equal(launcherPriority.overlap?launcherPriority.isMenu:launcherPriority.isButton,true,
      "open dialog must never be under a map launcher");
    await page.locator('.search-type-choice[data-search-type="objects"]').click();
    assert.equal(await page.locator(".search-type-choice:visible").count(),0,"creation options replaced");
    assert.equal(await page.locator(".object-search-options:visible").count(),1);
    assert.equal(await page.locator("#searchButton").count(),0,"magnifier is removed");
    assert.equal(await page.locator("#searchInput").inputValue(),"Karlsruhe");
    assert.equal(await page.locator(".pin-marker").count(),0,
      "hidden-layer matches excluded until checkbox enabled");
    assert.equal(await page.locator("#objectSearchCount").innerText(),
      "0 Pins · 0 Flächen · 0 Gewässer");
    const captionGeometry=await page.locator("#objectSearchCount").evaluate(el=>{
      const r=el.getBoundingClientRect(),form=document.querySelector("#searchForm"),
        f=form.getBoundingClientRect();
      return {top:r.top,bottom:r.bottom,height:r.height,formTop:f.top,
        overflow:getComputedStyle(form).overflow};
    });
    assert.equal(captionGeometry.overflow,"visible","counter may not be clipped");
    assert.ok(captionGeometry.height>=10&&captionGeometry.top<captionGeometry.formTop&&
      captionGeometry.bottom>captionGeometry.formTop,
      "counter must straddle the upper border: "+JSON.stringify(captionGeometry));
    assert.equal(await page.locator("#searchInput").evaluate(el=>document.activeElement===el),false);
    const checks=page.locator(".object-search-flags input");
    assert.equal(await checks.count(),4);
    assert.deepEqual(await page.locator(".object-search-flags label").allInnerTexts(),
      ["Mit Track","Mit Link","Mit Notiz","Nur Treffer"]);
    const kind=page.locator(".object-search-kind");
    assert.equal(await kind.inputValue(),"all");
    assert.deepEqual(await kind.locator("option").allTextContents(),[
      "Alle Objekte (Name + Notiz)","Alle Objekte (nur Name)","Nur Pins",
      "Flächen und Seen","Nur Seen","Nur Flüsse"
    ],"search options must keep user-approved order and omit the redundant text entry");
    assert.equal((await page.locator(".object-search-toprow .object-search-check").textContent()).trim(),
      "Auch Ausgeblendete");
    const hidden=page.locator('[data-search-flag="hidden"]');
    await hidden.check();
    assert.equal(await page.locator("#objectSearchCount").innerText(),"1 Pin · 1 Fläche · 0 Gewässer",
      "Name + Notiz must exclude the URL-only match");
    assert.equal(await page.locator(".pin-marker").count(),1,
      "only one hidden-layer pin matches Name + Notiz despite legacy duplicate records");
    await page.locator("#searchInput").fill("Karlsruher");
    assert.equal(await page.locator("#objectSearchCount").innerText(),
      "0 Pins · 0 Flächen · 0 Gewässer",
      "each text edit re-runs the active search without Enter");
    await page.locator("#searchInput").fill("Karlsruhe");
    assert.equal(await page.locator("#objectSearchCount").innerText(),
      "1 Pin · 1 Fläche · 0 Gewässer",
      "deleting a suffix restores the Name + Notiz matches immediately");
    await kind.selectOption("all-name");
    assert.equal(await page.locator("#objectSearchCount").innerText(),"1 Pin · 1 Fläche · 0 Gewässer",
      "name-only excludes the pin found via URL text");
    await kind.selectOption("pins");
    assert.equal(await page.locator("#objectSearchCount").innerText(),"2 Pins · 0 Flächen · 0 Gewässer");
    assert.equal(await page.locator(".pin-marker").count(),2,
      "nonmatching existing objects remain visible");
    await page.locator("#searchInput").fill("");
    await checks.nth(2).check();
    assert.equal(await page.locator("#objectSearchCount").innerText(),"1 Pin · 0 Flächen · 0 Gewässer",
      "empty query and Mit Notiz finds all noted pins");
    await checks.nth(0).check();
    assert.equal(await page.locator("#objectSearchCount").innerText(),"1 Pin · 0 Flächen · 0 Gewässer",
      "Mit Track and Mit Notiz must both hold");
    await checks.nth(1).check();
    assert.equal(await page.locator("#objectSearchCount").innerText(),"1 Pin · 0 Flächen · 0 Gewässer",
      "all three conditions must hold");
    await hidden.uncheck();
    assert.equal(await page.locator("#objectSearchCount").innerText(),"0 Pins · 0 Flächen · 0 Gewässer",
      "hidden matches excluded while nonmatching visible markers stay");
    await hidden.check();
    await checks.nth(0).uncheck();await checks.nth(1).uncheck();await checks.nth(2).uncheck();
    await page.locator("#searchInput").fill("Karlsruhe");
    await kind.selectOption("all");
    assert.equal(await page.locator("#objectSearchCount").innerText(),"1 Pin · 1 Fläche · 0 Gewässer");
    await page.keyboard.press("Meta+f");
    assert.equal(await page.locator("body").evaluate(el=>el.classList.contains("object-search-mode")),true,
      "hardware Find must not end search");
    assert.equal(await page.locator("#searchInput").evaluate(el=>document.activeElement===el),true,
      "hardware Find focuses the existing search field");
    const layout=await page.locator(".object-search-options").evaluate(panel=>{
      const row=panel.querySelector(".object-search-toprow").getBoundingClientRect();
      const flagNodes=[...panel.querySelectorAll(".object-search-flags label")];
      const flags=flagNodes.map(x=>x.getBoundingClientRect());
      const p=panel.getBoundingClientRect();
      const bottom=panel.querySelector(".object-search-flags").getBoundingClientRect();
      const topChildren=[...panel.querySelector(".object-search-toprow").children].map(el=>el.getBoundingClientRect());
      const hiddenLabel=panel.querySelector(".object-search-toprow .object-search-check");
      const hiddenRect=hiddenLabel.getBoundingClientRect();
      const hiddenStyle=getComputedStyle(hiddenLabel);
      const dialog=panel.closest("#searchTypeMenu");
      const dialogStyle=getComputedStyle(dialog);
      return {singleLine:hiddenStyle.whiteSpace==="nowrap"&&
          hiddenLabel.scrollHeight<=hiddenLabel.clientHeight+1,
        redBorder:dialogStyle.borderTopStyle==="solid"&&
          parseFloat(dialogStyle.borderTopWidth)>=2&&
          dialogStyle.borderTopColor==="rgb(201, 47, 57)",
        hiddenLabelInBounds:hiddenRect.left>=p.left-1&&hiddenRect.right<=p.right+1,
        sameLine:flags.length===4&&flags.every(r=>Math.abs(r.top-flags[0].top)<2),
        flagTextFits:flagNodes.every(el=>el.scrollWidth<=el.clientWidth+1),
        inBounds:flags.every(r=>r.left>=p.left-1&&r.right<=p.right+1),
        rowWidth:row.width,bottomWidth:bottom.width,
        topChildrenInBounds:topChildren.every(r=>r.left>=p.left-1&&r.right<=p.right+1),
        overflow:panel.scrollWidth>panel.clientWidth+1};
    });
    const dialogWidth=await page.locator("#searchTypeMenu").evaluate(el=>el.getBoundingClientRect().width);
    assert.ok(dialogWidth<=340.5,"active search chooser must not exceed normal 340px chooser: "+dialogWidth);
    assert.ok(layout.singleLine&&layout.redBorder&&layout.hiddenLabelInBounds&&
      layout.sameLine&&layout.flagTextFits&&layout.inBounds&&layout.topChildrenInBounds&&
      Math.abs(layout.rowWidth-layout.bottomWidth)<2&&!layout.overflow,
      "compact controls must fit 320px and wider without clipping: "+JSON.stringify(layout));
    await page.waitForTimeout(300);
    const viewportBeforeExit=await page.locator("#map .leaflet-map-pane").evaluate(el=>el.style.transform);
    const before=await page.locator("#searchClear").boundingBox();
    await page.locator("#searchClear").click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator("#map .leaflet-map-pane").evaluate(el=>el.style.transform),
      viewportBeforeExit,"red X must not restore the pre-search viewport");
    assert.equal(await page.locator("#searchInput").inputValue(),"Karlsruhe","red X preserves query");
    assert.equal(await page.locator(".search-type-choice:visible").count(),0,
      "red X closes the search without opening creation choices");
    assert.equal(await page.locator(".object-search-options:visible").count(),0);
    assert.equal(await page.locator(".pin-marker").count(),0,"red X restores normal layer visibility");
    assert.equal(await page.locator("#searchClear span").evaluate(el=>getComputedStyle(el).backgroundColor),
      "rgb(111, 115, 120)","X turns gray again");
    const after=await page.locator("#searchClear").boundingBox();
    assert.ok(Math.abs(before.width-after.width)<1&&Math.abs(before.height-after.height)<1,
      "X does not change dimensions");
    await page.locator("#searchClear").click();
    assert.equal(await page.locator("#searchInput").inputValue(),"","gray X clears field");
    await page.keyboard.press("Meta+f");
    assert.equal(await page.locator("#searchInput").evaluate(el=>document.activeElement===el),true);
    await page.locator("#searchInput").fill("Karlsruhe");
    await page.locator('.search-type-choice[data-search-type="objects"]').click();
    await hidden.check();
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("body").evaluate(el=>el.classList.contains("object-search-mode")),true);
    assert.equal(await page.locator("#searchInput").inputValue(),"Karlsruhe","Escape keeps query");
    await page.locator("#searchInput").click();
    await page.locator("#settingsButton").click();
    assert.equal(await page.locator("#searchTypeMenu").isHidden(),true,"opening settings closes search chooser");
    assert.equal(await page.locator("#settingsPanel").isVisible(),true,"newly opened dialog remains visible");
    // A previous search must never prevent opening and using Pin's layer and URL dialogs.
    await page.reload({waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true",null,{timeout:30000});
    await page.locator("#searchInput").fill("Karlsruhe");
    await page.locator('.search-type-choice[data-search-type="objects"]').click();
    await page.locator('[data-search-flag="hidden"]').check();
    // A tap outside the dialog closes only the chooser. Matching markers
    // stay visible and are fitted to the map; only then can they be clicked.
    const mapBounds=await page.locator("#map").boundingBox();
    await page.locator("#map").click({position:{
      x:Math.round(mapBounds.width*.82),y:Math.round(mapBounds.height*.7)
    }});
    assert.equal(await page.locator("#searchTypeMenu").isHidden(),true,
      "outside tap closes the search chooser");
    assert.equal(await page.locator(".pin-marker").count(),1,
      "the single Name + Notiz matching pin remains visible with chooser closed");
    // A matching marker can legitimately sit beneath fixed map chrome after
    // fitting distant search results. Pan the map normally to bring the marker
    // into the usable centre; never force-click through an unrelated control.
    const matchingPin=page.locator(".pin-marker").first();
    const markerCanReceiveClick=()=>matchingPin.evaluate(el=>{
      const r=el.getBoundingClientRect(),x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
      const hit=document.elementFromPoint(x,y),owner=el.closest(".leaflet-marker-icon");
      return !!(hit&&(hit===el||el.contains(hit)||
        (owner&&hit.closest(".leaflet-marker-icon")===owner)));
    });
    if(!await markerCanReceiveClick()){
      const iconRect=await matchingPin.boundingBox();
      const centerX=mapBounds.x+mapBounds.width*.5;
      const centerY=mapBounds.y+mapBounds.height*.55;
      const dx=centerX-(iconRect.x+iconRect.width/2);
      const dy=centerY-(iconRect.y+iconRect.height/2);
      await page.mouse.move(centerX,centerY);
      await page.mouse.down();
      await page.mouse.move(centerX+dx,centerY+dy,{steps:18});
      await page.mouse.up();
      await page.waitForTimeout(320);
    }
    assert.equal(await markerCanReceiveClick(),true,
      "search marker must be reachable by a real click after panning");
    await matchingPin.click();
    await page.locator("#pinPanel").waitFor({state:"visible"});
    assert.equal(await page.locator("body").evaluate(el=>el.classList.contains("object-search-mode")),true,
      "opening a matching pin editor must preserve search mode");
    assert.equal(await page.locator("#searchClear").getAttribute("aria-label"),
      "Markierungssuche verlassen","only red X ends search");
    assert.equal(await page.locator("body").evaluate(el=>el.classList.contains("object-search-active")),true,
      "spotlight remains active behind the editor");
    assert.match(await page.locator("#pinName").inputValue(),/Karlsruhe/,
      "a matching named pin was opened for live edit regression");
    await page.locator("#pinName").fill("Anderer Name");
    await page.waitForFunction(()=>document.querySelector("#objectSearchCount")?.textContent?.startsWith("0 Pins"));
    assert.equal(await page.locator("#objectSearchCount").innerText(),
      "0 Pins · 1 Fläche · 0 Gewässer",
      "edited pin immediately leaves an active search when it ceases to match");
    await page.locator("#pinName").fill("Karlsruhe Bahnhof");
    await page.waitForFunction(()=>document.querySelector("#objectSearchCount")?.textContent?.startsWith("1 Pin"));
    assert.equal(await page.locator("#objectSearchCount").innerText(),
      "1 Pin · 1 Fläche · 0 Gewässer",
      "edited pin immediately rejoins an active search when it matches again");
    await page.locator("#pinLayerTrigger").click();
    await page.locator("#pinLayerMenu").waitFor({state:"visible"});
    assert.ok(await page.locator("#pinLayerMenu .pin-layer-option").count()>=2,"layer choices available after search");
    const layerBox=await page.locator("#pinLayerMenu").boundingBox();
    assert.ok(layerBox.height>=40&&layerBox.width>=100,"layer chooser has usable dimensions");
    await page.locator("#pinLayerMenu .pin-layer-option").first().click();
    await page.locator("#pinUrlButton").click();
    await page.locator("#pinUrlBlock").waitFor({state:"visible"});
    const urlBox=await page.locator("#pinUrlBlock").boundingBox();
    assert.ok(urlBox.height>=140&&urlBox.width>=120,"URL editor remains a coherent panel");
    const actionsBox=await page.locator("#pinUrlBlock .pin-url-actions").boundingBox();
    const fieldBox=await page.locator("#pinUrlBlock .pin-url-field").boundingBox();
    const textBox=await page.locator("#pinUrl").boundingBox();
    assert.ok(fieldBox.y>=urlBox.y&&fieldBox.y+fieldBox.height<=urlBox.y+urlBox.height,
      "URL fieldset stays within popup");
    assert.ok(textBox.y>=fieldBox.y&&textBox.y+textBox.height<=fieldBox.y+fieldBox.height+2,
      "URL textarea stays within fieldset");
    assert.ok(fieldBox.y+fieldBox.height<=actionsBox.y+2,"URL buttons do not overlay input/fieldset");
    assert.ok(actionsBox.y+actionsBox.height<=urlBox.y+urlBox.height+2,"URL actions fit inside popup");
    assert.equal(await page.locator("#pinUrlBlock").evaluate(el=>getComputedStyle(el).backgroundColor),
      "rgb(255, 255, 255)","URL popup is opaque");
    // Fresh live fixture: one visible nonmatch, hidden matching pin + area.
    // "Nur Treffer" must exclude context without touching persistent layers
    // or altering the current map transform.
    await page.evaluate(async()=>{
      const dbName=location.pathname.includes("/preview/")?
        "pin2map-new-preview-v1":"pin2map-new-v1";
      const db=await new Promise((resolve,reject)=>{
        const req=indexedDB.open(dbName,1);
        req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
      });
      await new Promise((resolve,reject)=>{
        const tx=db.transaction("kv","readwrite"),store=tx.objectStore("kv");
        const get=store.get("appState");
        get.onsuccess=()=>{
          const state=get.result;
          state.pins.push({id:"visible-context",name:"Nichttreffer Hamburg",
            lat:49.02,lng:8.42,layerId:state.layers[0].id,note:""});
          state.areas.push({id:"visible-context-area",name:"Nichttreffergebiet",
            layerId:state.layers[0].id,kind:"area",
            geometry:{type:"Polygon",coordinates:[[[8.45,49],[8.46,49],
              [8.46,49.01],[8.45,49]]]}})
          store.put(state,"appState");
        };
        tx.oncomplete=resolve;tx.onerror=reject;
      });db.close();
    });
    await page.reload({waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true",null,{timeout:30000});
    assert.equal(await page.locator(".pin-marker").count(),1,
      "nonmatching visible context pin is initially rendered");
    await page.locator("#searchInput").fill("Karlsruhe");
    await page.locator('.search-type-choice[data-search-type="objects"]').click();
    await page.locator('[data-search-flag="hidden"]').check();
    assert.equal(await page.locator("#objectSearchCount").innerText(),"1 Pin · 1 Fläche · 0 Gewässer");
    assert.equal(await page.locator(".pin-marker").count(),2,
      "spotlight mode keeps the visible nonmatch as context");
    assert.equal((await page.locator("#map .p2m-area-name-label").allTextContents())
      .some(text=>text.includes("Nichttreffergebiet")),true,
      "context area is visible in normal spotlight mode");
    assert.equal(await page.locator(".p2m-object-search-spotlight").evaluate(el=>getComputedStyle(el).display),"block");
    const onlyHits=page.locator('[data-search-flag="onlyHits"]');
    const viewportBefore=await page.locator("#map .leaflet-map-pane").evaluate(el=>el.style.transform);
    await onlyHits.check();
    assert.equal(await page.locator(".pin-marker").count(),1,
      "only matching pins remain in the map");
    assert.equal(await page.locator("#objectSearchCount").innerText(),"1 Pin · 1 Fläche · 0 Gewässer",
      "display-only switching must not change the hit count");
    assert.equal(await page.locator(".p2m-object-search-spotlight").evaluate(el=>getComputedStyle(el).display),"none",
      "only-hits mode uses a normal, undimmed map");
    assert.equal(await page.locator("#map .leaflet-map-pane").evaluate(el=>el.style.transform),viewportBefore,
      "display-only switching preserves the viewport");
    assert.equal((await page.locator("#map .p2m-area-name-label").allTextContents())
      .some(text=>text.includes("Nichttreffergebiet")),false,
      "nonmatching context area must also be absent in only-hits mode");
    await onlyHits.uncheck();
    assert.equal(await page.locator(".pin-marker").count(),2,
      "nonmatching context pin returns immediately when unchecked");
    assert.equal(await page.locator(".p2m-object-search-spotlight").evaluate(el=>getComputedStyle(el).display),"block",
      "spotlights return when only-hits mode ends");
    assert.equal(await page.locator("#map .leaflet-map-pane").evaluate(el=>el.style.transform),viewportBefore);
    await onlyHits.check();
    await page.locator("#searchInput").fill("Kein Treffer");
    assert.equal(await page.locator(".pin-marker").count(),0,
      "zero matches show no project pins in only-hits mode");
    assert.equal(await page.locator(".p2m-object-search-spotlight").evaluate(el=>getComputedStyle(el).display),"none");
    await page.locator("#searchClear").click();
    assert.equal(await page.locator(".pin-marker").count(),1,
      "leaving search restores original layer visibility and the context pin");

    if(width===390){
      await page.locator("#searchInput").fill("Karlsruhe");
      await page.locator('.search-type-choice[data-search-type="objects"]').click();
      const hidden=page.locator('[data-search-flag="hidden"]');
      await hidden.check();
      await page.locator("#layersButton").click();
      const editor=page.locator("#layersList .favorite-confirm");
      const cancelled=page.waitForEvent("dialog").then(async dialog=>{
        assert.match(dialog.message(),/neue Ebene „Karlsruhe“/);
        await dialog.dismiss();
      });
      await page.locator("#addLayer").click();
      const draft=editor.locator("input");
      assert.equal(await draft.inputValue(),"Karlsruhe");
      assert.deepEqual(await draft.evaluate(input=>[input.selectionStart,input.selectionEnd]),[0,9]);
      await editor.getByRole("button",{name:"Erstellen"}).click();
      await cancelled;
      assert.equal(await page.locator("#layersList .favorite-name").getByText("Karlsruhe",{exact:true}).count(),0);
      const accepted=page.waitForEvent("dialog").then(dialog=>dialog.accept());
      await page.locator("#addLayer").click();
      await editor.getByRole("button",{name:"Erstellen"}).click();
      await accepted;
      const moved=page.locator("#layersList .favorite-row").filter({hasText:"Karlsruhe"});
      await moved.getByText(/1 Pins · 1 Flächen/).waitFor();
      assert.equal(await page.locator("#layersList .favorite-name").getByText("Privat",{exact:true}).count(),1);
      const existing=page.waitForEvent("dialog").then(async dialog=>{
        assert.match(dialog.message(),/die Ebene „Privat“/);
        await dialog.accept();
      });
      await page.locator("#layersList .favorite-name").getByText("Privat",{exact:true}).click();
      await existing;
      await moved.getByText(/0 Pins · 0 Flächen/).waitFor();
    }
    assert.deepEqual(errors,[],width+" browser errors");
    console.log("PASS v295 search scope, AND filters, contextual markers, dialogs:",width);
   }finally{await context.close();}

  }
  // Regression for iPadOS: the former anti-blur fix only applied up to 430 px.
  // A coarse-pointer tablet must also clamp the outer document to the viewport.
  const tablet=await browser.newContext({viewport:{width:820,height:1180},isMobile:true,hasTouch:true,serviceWorkers:"block"});
  try{
   const page=await tablet.newPage();
   await page.goto(base,{waitUntil:"domcontentloaded",timeout:35000});
   await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true",null,{timeout:30000});
   const surface=await page.evaluate(()=>{
    const html=getComputedStyle(document.documentElement),body=getComputedStyle(document.body),
     app=document.querySelector("#app"),appStyle=getComputedStyle(app),
     topbar=getComputedStyle(document.querySelector(".topbar"));
    return {htmlOverflow:html.overflow,bodyOverflow:body.overflow,
      appPosition:appStyle.position,appOverflow:appStyle.overflow,
      mapTop:document.querySelector("#map").getBoundingClientRect().top,
      bodyScroll:document.scrollingElement.scrollHeight,
      viewport:innerHeight,topbarBackdrop:topbar.backdropFilter||topbar.webkitBackdropFilter};
   });
   assert.equal(surface.htmlOverflow,"hidden","iPad document must not scroll under Safari status area");
   assert.equal(surface.bodyOverflow,"hidden","iPad body must not scroll under Safari status area");
   assert.equal(surface.appPosition,"fixed","iPad app occupies the visual viewport");
   assert.equal(surface.appOverflow,"clip");
   assert.ok(Math.abs(surface.mapTop)<1,"iPad map reaches upper edge: "+JSON.stringify(surface));
   assert.ok(surface.bodyScroll<=surface.viewport+2,"iPad outer document must not overscroll: "+JSON.stringify(surface));
   assert.equal(surface.topbarBackdrop,"none","iPad search capsule must not blur the map");
   // Browser proof: expiry ends the entire object-search mode, not only its CSS tint.
   await page.clock.install();
   await page.locator("#searchInput").click();
   await page.locator("#searchInput").fill("Test");
   await page.locator('.search-type-choice[data-search-type="objects"]').click();
   assert.equal(await page.locator(".object-search-options:visible").count(),1);
   await page.clock.fastForward(14500);
   assert.equal(await page.locator(".object-search-options:visible").count(),1);
   await page.clock.fastForward(550);
   assert.equal(await page.locator(".object-search-options:visible").count(),0);
   assert.equal(await page.locator("#searchInput").inputValue(),"Test");
   assert.equal(await page.locator("#objectSearchCount").textContent(),"0 Pins · 0 Flächen · 0 Gewässer");
   assert.equal(await page.evaluate(()=>document.body.classList.contains("object-search-mode")),false);
   assert.equal(await page.evaluate(()=>document.body.classList.contains("object-search-active")),false);
   console.log("PASS iPad touch viewport: no top-edge scroll wash, full map and 15-second search end with retained input");
  }finally{await tablet.close();}
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
