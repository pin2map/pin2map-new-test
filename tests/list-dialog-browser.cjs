"use strict";
/* Isolated real-Chromium contract checks. The two list dialogs must share
 * filtering, inline actions, blue/white toggles and mobile keyboard layout. */
const assert=require("node:assert/strict");
const {chromium}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
async function verifyLayerTouch(context,page){
 await page.evaluate(async()=>{
  const db=await Pin2MapIndexedDBProjectStore.open();
  try{
   const project=Pin2MapProjectModel.defaultProject();
   for(let i=0;i<24;i++)project.layers.push({id:"touch-layer-"+i,name:"Touch Ebene "+i,color:"#123456",visible:true});
   await db.saveProject(project);
  }finally{db.close();}
 });
 await page.reload({waitUntil:"domcontentloaded"});
 await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
 await page.locator("#layersButton").tap();
 const list=page.locator("#layersList");
 const source=list.getByRole("button",{name:"Touch Ebene 1",exact:true});
 const sourceBox=await source.boundingBox(),listBox=await list.boundingBox();
 const x=Math.round(sourceBox.x+sourceBox.width/2),y=Math.round(sourceBox.y+sourceBox.height/2);
 assert.ok(y>listBox.y&&y<listBox.y+listBox.height);
 const order=()=>list.locator(".list-dialog-row").evaluateAll(rows=>rows.map(row=>row.dataset.itemId));
 const before=await order();
 const cdp=await context.newCDPSession(page);
 const touch=(type,point)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:point?[point]:[]});
 await touch("touchStart",{x,y});
 await page.waitForTimeout(450);
 assert.equal(await list.evaluate(node=>node.classList.contains("list-reorder-active")),false);
 await page.waitForFunction(()=>document.getElementById("layersList").classList.contains("list-reorder-active"));
 const target=await list.getByRole("button",{name:"Touch Ebene 0",exact:true}).boundingBox();
 const targetY=Math.round(target.y-4);
 for(let i=1;i<=8;i++)await touch("touchMove",{x,y:Math.round(y+(targetY-y)*i/8)});
 await list.locator(".list-reorder-insert").waitFor();
 await touch("touchEnd");
 await page.waitForFunction(previous=>{
  const ids=[...document.querySelectorAll("#layersList .list-dialog-row")].map(row=>row.dataset.itemId);
  return ids.join("|")!==previous.join("|");
 },before);
 const reordered=await order();
 assert.equal(reordered[0],"private");
 assert.equal(await list.evaluate(node=>node.scrollTop),0);

 await touch("touchStart",{x,y});
 for(let offset=16;offset<=144;offset+=16)await touch("touchMove",{x,y:y-offset});
 await touch("touchEnd");
 await page.waitForFunction(()=>document.getElementById("layersList").scrollTop>0);
 assert.deepEqual(await order(),reordered,"A swipe must not change the layer order");
 for(let i=0;i<14;i++){
  const remaining=await list.evaluate(node=>node.scrollHeight-node.clientHeight-node.scrollTop);
  if(remaining<=1)break;
  await touch("touchStart",{x,y});
  for(let offset=20;offset<=200;offset+=20)await touch("touchMove",{x,y:y-offset});
  await touch("touchEnd");
 }
 const last=await list.getByRole("button",{name:"Touch Ebene 23",exact:true}).boundingBox();
 assert.ok(last.y>=listBox.y&&last.y+last.height<=listBox.y+listBox.height+1,
  "Repeated swipes must reach the bottom layer");
 await cdp.detach();
}
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PIN2MAP_CHROMIUM_EXECUTABLE?
  {executablePath:process.env.PIN2MAP_CHROMIUM_EXECUTABLE}:{})});
 try{
  for(const viewport of [{width:390,height:844},{width:1280,height:800}]){
   const context=await browser.newContext({viewport,hasTouch:viewport.width<=390,
    isMobile:viewport.width<=390,serviceWorkers:"block"});
   const errors=[];
   try{
    const page=await context.newPage();
    page.on("pageerror",error=>errors.push(error.message));
    await page.goto(base,{waitUntil:"domcontentloaded",timeout:35000});
    await page.waitForSelector("#map.leaflet-container",{timeout:20000});
    await page.waitForFunction(()=>!!document.querySelector(".pin-zoom-buttons"),null,{timeout:20000});
    await page.locator("#searchInput").click();
    const guidedSearch=page.getByRole("region",{name:"Geführte Suche"});
    assert.equal(await guidedSearch.evaluate(node=>getComputedStyle(node).backgroundColor),"rgb(255, 255, 255)");
    await page.keyboard.press("Escape");
    assert.equal(await guidedSearch.isHidden(),true);
    const noticePlacement=await page.locator("#notice").evaluate(node=>{
     node.classList.remove("hidden");
     const notice=node.getBoundingClientRect();
     const scale=document.querySelector("#map .leaflet-control-scale").getBoundingClientRect();
     node.classList.add("hidden");
     return {centerError:Math.abs(notice.left+notice.width/2-innerWidth/2),gap:notice.top-scale.bottom};
    });
    assert.ok(noticePlacement.centerError<=1&&noticePlacement.gap>=0,JSON.stringify(noticePlacement));
    const labelsButton=page.locator("#labelsToggle");
    const infoButton=page.locator("#pinInfoButton");
    await infoButton.click();
    assert.equal(await infoButton.getAttribute("aria-pressed"),"true");
    await labelsButton.click();
    const areaLabels=page.locator('[data-name-label="areas"]');
    await areaLabels.uncheck();
    await page.locator("#favoritesButton").click();
    await page.locator("#favoritesPanel").waitFor({state:"visible"});
    await page.locator("#favoritesAdd").click();
    const add=page.locator("#favoritesList .favorite-confirm");
    await add.locator(".favorite-name-input").fill("Contract Test Favorite");
    await add.getByRole("button",{name:"Speichern"}).click();
    const favorite=page.locator("#favoritesList .list-dialog-row").filter({hasText:"Contract Test Favorite"});
    await favorite.waitFor({state:"visible"});
    await favorite.getByRole("button",{name:"Favorit umbenennen"}).click();
    const editButton=favorite.getByRole("button",{name:"Favorit umbenennen"});
    const editStyle=await editButton.evaluate(el=>{
     const cs=getComputedStyle(el);return {bg:cs.backgroundColor,color:cs.color,icon:getComputedStyle(el.querySelector("svg")).stroke};
    });
    assert.equal(await editButton.getAttribute("aria-pressed"),"true");
    assert.equal(editStyle.bg,"rgb(23, 100, 191)",JSON.stringify({viewport,editStyle}));
    assert.equal(editStyle.color,"rgb(255, 255, 255)",JSON.stringify({viewport,editStyle}));
    await editButton.click();
    assert.equal(await page.locator("#favoritesList .favorite-confirm").count(),0);
    for(const action of ["Favorit löschen","Favorit durch aktuelle Ansicht ersetzen"]){
     const button=favorite.getByRole("button",{name:action});
     await button.click();
     const colors=await button.evaluate(el=>{
      const css=getComputedStyle(el),icon=getComputedStyle(el.querySelector("svg"));
      return {background:css.backgroundColor,foreground:css.color,stroke:icon.stroke};
     });
     assert.equal(await button.getAttribute("aria-pressed"),"true");
     assert.equal(colors.background,"rgb(23, 100, 191)",JSON.stringify({action,colors}));
     assert.equal(colors.foreground,"rgb(255, 255, 255)",JSON.stringify({action,colors}));
     assert.equal(colors.stroke,"rgb(255, 255, 255)",JSON.stringify({action,colors}));
     await button.click();
     assert.equal(await page.locator("#favoritesList .favorite-confirm").count(),0);
    }
    const search=page.locator("#favoritesSearch");
    await search.fill("not-existing-entry");
    assert.equal(await page.locator("#favoritesList .favorite-row:visible").count(),0);
    assert.equal(await page.locator("#favoritesList .favorite-delete-all:visible").count(),0);
    await page.locator("#favoritesSearchClear").click();
    assert.equal(await page.locator("#favoritesList .favorite-row:visible").count(),1);
    assert.equal(await search.evaluate(el=>document.activeElement===el),true);
    await page.locator("#favoritesClose").click();
    await labelsButton.click();
    await areaLabels.check();
    await labelsButton.click();
    assert.equal(await labelsButton.getAttribute("aria-pressed"),"false");
    await infoButton.click();
    await infoButton.click();
    assert.equal(await infoButton.getAttribute("aria-pressed"),"false");
    await page.locator("#favoritesButton").click();
    await favorite.locator(".favorite-name").click();
    assert.equal(await labelsButton.getAttribute("aria-pressed"),"true");
    assert.equal(await infoButton.getAttribute("aria-pressed"),"true");
    await labelsButton.click();
    assert.equal(await areaLabels.isChecked(),false);
    await page.keyboard.press("Escape");

    await page.locator("#layersButton").click();
    const panel=page.locator("#layersPanel");
    await panel.waitFor({state:"visible"});
    const originalLayerCount=await page.locator("#layersList .list-dialog-row:visible").count();
    const privateRow=page.locator("#layersList .list-dialog-row").filter({hasText:"Privat"});
    assert.equal(await privateRow.count(),1);
    assert.equal(await privateRow.getByRole("button",{name:"Farbe von Privat ändern"}).count(),1);
    assert.equal(await privateRow.locator(".layer-merge-check").isEnabled(),true);
    assert.equal(await page.locator("#layersButton").getAttribute("aria-pressed"),"true");
    assert.equal(await page.locator("#layersSearch").evaluate(el=>
      getComputedStyle(el).borderTopLeftRadius),"7px");
    assert.equal(await page.locator("#layersVisibilityCycle").isVisible(),true);
    const helper=page.locator("#layersHelpers");
    assert.equal(await helper.isVisible(),true);
    assert.match(await helper.textContent(),/1 Sek\. halten und an neue Pos\. verschieben\./);
    assert.match(await helper.textContent(),/Markieren zum Zusammenführen\./);
    assert.equal(await page.locator("#layersHelpers > #layersUnite").count(),1);
    assert.equal(await page.locator("#layersUnite").isVisible(),true);
    assert.equal(await page.locator("#layersUnite").isDisabled(),true);
    assert.equal(await page.locator("#layersPanel .favorites-head #layersUnite").count(),0);
    assert.equal(await page.locator("#layersSearchClear").isVisible(),true,
      "Filter-clear action is never replaced by Merge");
    assert.equal(await helper.evaluate(el=>getComputedStyle(el).minHeight),"38px");
    // The original CSS-only test missed the button's final computed radius.
    for(const selector of ["#addLayer","#layersCloseBottom"]){
     const radius=await page.locator(selector).evaluate(el=>parseFloat(getComputedStyle(el).borderTopLeftRadius));
     assert.ok(radius<=8,"Text action must remain rectangular: "+selector+" radius "+radius);
    }
    const dialogAboveLauncher=await page.locator("#layersPanel").evaluate(panel=>{
     const launcher=document.querySelector("#favoritesButton");
     return Number(getComputedStyle(panel).zIndex)>Number(getComputedStyle(launcher).zIndex);
    });
    assert.equal(dialogAboveLauncher,true,"Dialog must paint above map launchers");
    const firstVisibleLayer=page.locator("#layersList .list-dialog-row").filter({hasText:"Ebene 1"});
    const eyeBefore=await firstVisibleLayer.locator(".layer-eye").getAttribute("class");
    await firstVisibleLayer.locator(".favorite-name").click();
    assert.equal(await firstVisibleLayer.locator(".layer-eye").getAttribute("class"),eyeBefore,
      "Text tap must never toggle a layer's visibility");
    await firstVisibleLayer.locator(".layer-eye").click();
    assert.notEqual(await firstVisibleLayer.locator(".layer-eye").getAttribute("class"),eyeBefore,
      "Only an explicit eye tap toggles visibility");
    assert.equal(await firstVisibleLayer.locator(".layer-eye svg").first().evaluate(el=>
      getComputedStyle(el).stroke),"rgb(195, 35, 57)",
      "Hidden layer eye glyph must be red as well as its label");
    await firstVisibleLayer.locator(".layer-eye").click();
    assert.equal(await firstVisibleLayer.locator(".layer-eye").getAttribute("class"),eyeBefore);
    const coloredCircle=firstVisibleLayer.locator(".layer-color-checkbox");
    assert.equal(await coloredCircle.count(),1);
    assert.equal(await coloredCircle.locator("input[type=checkbox]").count(),1);
    assert.notEqual(await coloredCircle.evaluate(el=>el.style.backgroundColor),"");
    assert.equal(await coloredCircle.evaluate(el=>getComputedStyle(el).borderTopColor),
      "rgba(0, 0, 0, 0)","Colored checkbox circle must have no frame");
    assert.equal(await coloredCircle.locator(".layer-merge-check").evaluate(el=>
      getComputedStyle(el).borderTopWidth),"0px",
      "The white checkbox square must also have no gray border");
    const visibleBefore=await page.locator("#layersList .layer-eye").evaluateAll(
      buttons=>buttons.map(b=>b.classList.contains("is-visible")));
    await page.locator("#layersVisibilityCycle").click();
    const inverted=await page.locator("#layersList .layer-eye").evaluateAll(
      buttons=>buttons.map(b=>b.classList.contains("is-visible")));
    assert.deepEqual(inverted,visibleBefore.map(x=>!x));
    await page.locator("#layersVisibilityCycle").click();
    assert.equal(await page.locator("#layersList .layer-eye.is-invisible").count(),0);
    await page.locator("#layersVisibilityCycle").click();
    assert.equal(await page.locator("#layersList .layer-eye.is-visible").count(),0);
    await page.locator("#layersVisibilityCycle").click();
    const restored=await page.locator("#layersList .layer-eye").evaluateAll(
      buttons=>buttons.map(b=>b.classList.contains("is-visible")));
    assert.deepEqual(restored,visibleBefore);
    if(viewport.width>500)await page.locator("#layersList").evaluate(list=>{list.style.maxHeight="185px";});
    await page.locator("#addLayer").click();
    const editor=page.locator("#layersList .favorite-confirm");
    await editor.waitFor({state:"visible"});
    assert.equal(await editor.locator(".layer-editor-title").textContent(),"Neue Ebene erstellen:");
    const editorFrame=await editor.boundingBox(),scrollFrame=await page.locator("#layersList").boundingBox();
    assert.ok(editorFrame.y>=scrollFrame.y-1&&editorFrame.y+editorFrame.height<=scrollFrame.y+scrollFrame.height+1,
      JSON.stringify({editorFrame,scrollFrame}));
    if(viewport.width>500)await page.locator("#layersList").evaluate(list=>list.style.removeProperty("max-height"));
    assert.equal(await editor.locator(".layer-name-caption").textContent(),"Farbe und Name der Ebene:");
    const defaultName=await editor.locator(".favorite-name-input").inputValue();
    assert.match(defaultName,/^\d{2}\.\d{2}\.\d{4}-\d{2}$/,
      "New layer must be prefilled with the current local date and hour");
    const expectedName=await page.evaluate(()=>window.Pin2MapLayerCreation.suggestedName());
    assert.equal(defaultName,expectedName,"Inline layer editor must use the shared clock");
    assert.equal(await editor.locator(".favorite-name-input").evaluate(el=>document.activeElement===el),true,
      "Prefilled new-layer input must immediately receive keyboard focus");
    assert.equal(await editor.getByRole("button",{name:"Abbrechen"}).evaluate(el=>
      getComputedStyle(el).backgroundColor),"rgb(234, 243, 255)",
      "New layer cancellation must be light blue");
    assert.equal(await editor.getByRole("button",{name:"Erstellen"}).evaluate(el=>
      getComputedStyle(el).backgroundColor),"rgb(23, 100, 191)",
      "New layer creation must be blue");
    const editorHeight=await editor.evaluate(el=>el.getBoundingClientRect().height);
    const bottomHeight=await editor.locator(".layer-editor-bottom").evaluate(el=>el.getBoundingClientRect().height);
    assert.equal(await editor.locator(".favorite-name-input").inputValue(),defaultName);
    await editor.locator(".layer-swatch").click();
    assert.equal(await editor.locator(".layer-palette-choice .layer-palette-dot").count(),9);
    assert.ok(Math.abs((await editor.evaluate(el=>el.getBoundingClientRect().height))-editorHeight)<1,
      "Changing to palette must not change new-layer editor height");
    assert.equal(await editor.locator(".layer-editor-bottom").evaluate(el=>el.getBoundingClientRect().height),bottomHeight);
    assert.equal(await editor.getByRole("button",{name:"Erstellen"}).isVisible(),false);
    await editor.locator(".layer-palette-dot").nth(2).click();
    assert.equal(await editor.getByRole("button",{name:"Erstellen"}).isVisible(),true);
    assert.ok(Math.abs((await editor.evaluate(el=>el.getBoundingClientRect().height))-editorHeight)<1,
      "Returning from palette must preserve editor height");
    await editor.locator(".favorite-name-input").fill("Contract Test Layer");
    if(viewport.width>500)await page.locator("#addLayer").click();
    else await editor.getByRole("button",{name:"Erstellen"}).click();
    const layer=page.locator("#layersList .list-dialog-row").filter({hasText:"Contract Test Layer"});
    await layer.waitFor({state:"visible"});
    assert.deepEqual(await page.locator("#layersList .list-dialog-row").evaluateAll(
      rows=>rows.slice(0,3).map(row=>row.dataset.itemId)),
      [await privateRow.getAttribute("data-item-id"),await layer.getAttribute("data-item-id"),
       await page.locator("#layersList .list-dialog-row").nth(2).getAttribute("data-item-id")],
      "New layer appears directly under Private");
    assert.equal(await page.locator("#layersList .list-dialog-row").nth(1).getAttribute("data-item-id"),
      await layer.getAttribute("data-item-id"),"Created layer inserted at index 1");
    await layer.getByRole("button",{name:"Ebene bearbeiten"}).click();
    const renameEditor=page.locator("#layersList .layer-inline-editor");
    assert.equal(await renameEditor.locator(".layer-editor-title").textContent(),"Ebene ändern?");
    assert.equal(await renameEditor.locator(".layer-name-caption").textContent(),"Farbe und Name der Ebene:");
    const renameHeight=await renameEditor.evaluate(el=>el.getBoundingClientRect().height);
    await renameEditor.locator(".layer-swatch").click();
    assert.ok(Math.abs((await renameEditor.evaluate(el=>el.getBoundingClientRect().height))-renameHeight)<1,
      "Renaming palette must never resize the editor");
    await renameEditor.locator(".layer-palette-dot").first().click();
    assert.ok(Math.abs((await renameEditor.evaluate(el=>el.getBoundingClientRect().height))-renameHeight)<1);
    assert.equal(await layer.getByRole("button",{name:"Ebene bearbeiten"}).getAttribute("aria-pressed"),"true");
    await layer.getByRole("button",{name:"Ebene bearbeiten"}).click();
    assert.equal(await page.locator("#layersList .favorite-confirm").count(),0);
    // Private may be a source but not a target. The top search-reset
    // stays intact; Merge only exists beside the visibility eye.
    await privateRow.locator(".layer-merge-check").check();
    await layer.locator(".layer-merge-check").check();
    assert.equal(await page.locator("#layersHelpers > #layersUnite").isVisible(),true);
    assert.equal(await page.locator("#layersSearchClear").isVisible(),true);
    const helperBounds=await page.locator("#layersVisibilityCycle").boundingBox();
    const uniteBounds=await page.locator("#layersUnite").boundingBox();
    assert.ok(uniteBounds.x>=helperBounds.x+helperBounds.width-1,
      "Merge control appears right of the visibility cycle");
    await page.locator("#layersUnite").click();
    assert.equal(await page.locator("#layersHelpers").isHidden(),true);
    const mergeGuide=page.locator("#layersList .layer-merge-guidance");
    assert.equal(await mergeGuide.locator("button").count(),0,
      "No redundant inline Merge/Cancel buttons");
    assert.equal(await mergeGuide.locator("p").first().textContent(),
      "Alle Objekte aus den gewählten Ebenen sollen verschoben werden in die Ebene (bitte anklicken):");
    assert.ok((await mergeGuide.locator("p").first().evaluate(el=>
      parseFloat(getComputedStyle(el).fontSize)))<=13.1,"Merge guidance text must be compact");
    assert.equal(await page.locator("#addLayer").textContent(),"Zusammenführen");
    assert.equal(await page.locator("#addLayer").isDisabled(),true,
      "Cannot merge until a destination was explicitly chosen");
    assert.equal(await page.locator("#layersCloseBottom").textContent(),"Abbrechen");
    assert.equal(await page.locator("#layersList .list-dialog-row").count(),1);
    assert.equal(await privateRow.count(),0);
    // Footer cancel leaves the parent Layers dialog open and preserves
    // all source rows without merging anything.
    await page.locator("#layersCloseBottom").click();
    assert.equal(await panel.isVisible(),true);
    assert.equal(await page.locator("#addLayer").textContent(),"+ Ebene hinzufügen");
    assert.equal(await privateRow.count(),1);
    await privateRow.locator(".layer-merge-check").uncheck();
    await layer.locator(".layer-merge-check").uncheck();
    await page.locator("#layersSearch").fill("absichtlich-keine-treffer");
    assert.equal(await page.locator("#layersList .list-dialog-row:visible").count(),0);
    assert.equal(await page.locator("#layersUnite").isVisible(),true,
      "Merge button remains visible even for a search with no results");
    assert.equal(await page.locator("#layersUnite").isDisabled(),true);
    await page.locator("#layersSearch").fill("CONTRACT");
    assert.equal(await page.locator("#layersList .list-dialog-row:visible").count(),1);
    await page.locator("#layersSearchClear").click();
    assert.equal(await page.locator("#layersList .list-dialog-row:visible").count(),originalLayerCount+1,
      "Reset restores both existing project layers and the newly created layer");
    const firstLayer=page.locator("#layersList .list-dialog-row").filter({hasText:"Ebene 1"});
    await firstLayer.locator(".layer-merge-check").check();
    await layer.locator(".layer-merge-check").check();
    assert.equal(await page.locator("#layersUnite").isVisible(),true);
    await page.locator("#layersUnite").click();
    assert.equal(await page.locator("#layersList .list-dialog-row").count(),2);
    assert.equal(await privateRow.count(),0);
    await page.locator("#layersList .list-dialog-row").filter({hasText:"Contract Test Layer"})
      .getByRole("button",{name:"Contract Test Layer"}).click();
    assert.equal(await page.locator("#addLayer").textContent(),"Zusammenführen");
    assert.equal(await page.locator("#addLayer").isEnabled(),true);
    assert.equal(await page.locator("#layersList .layer-merge-guidance button").count(),0);
    await page.locator("#layersCloseBottom").click();
    assert.equal(await panel.isVisible(),true);
    await firstLayer.locator(".layer-merge-check").uncheck();
    await layer.locator(".layer-merge-check").uncheck();
    await layer.getByRole("button",{name:"Objekte anzeigen: Alle"}).click();
    const objectOptions=page.getByRole("group",{name:"Sichtbare Objekte in Contract Test Layer"});
    assert.equal(await objectOptions.getByRole("button").count(),4);
    assert.equal(await objectOptions.evaluate(node=>getComputedStyle(node).position),"fixed");
    const optionBoxes=await Promise.all((await objectOptions.getByRole("button").all()).map(button=>button.boundingBox()));
    assert.ok(optionBoxes.every((box,index)=>box.x===optionBoxes[0].x&&
      (index===0||box.y>optionBoxes[index-1].y)));

    await objectOptions.getByRole("button",{name:"Nur Pins"}).click();
    const filtered=layer.getByRole("button",{name:"Objekte anzeigen: Nur Pins"});
    assert.equal(await filtered.evaluate(node=>getComputedStyle(node).backgroundColor),"rgb(23, 100, 191)");
    await filtered.click();
    await objectOptions.getByRole("button",{name:"Alle",exact:true}).click();
    await layer.getByRole("button",{name:"Ebene bearbeiten"}).click();
    await page.locator("#layersList .layer-inline-editor").getByRole("button",{name:"Löschen",exact:true}).click();
    const deleteDialog=page.locator("#layersList .favorite-confirm-danger");
    assert.equal(await deleteDialog.isVisible(),true);
    assert.equal(await deleteDialog.getByRole("button",{name:"Die Ebene als Ganzes"}).count(),1);
    assert.equal(await deleteDialog.getByRole("button",{name:"Abbrechen"}).evaluate(el=>
      getComputedStyle(el).backgroundColor),"rgb(255, 224, 223)",
      "Delete cancellation must be soft red");
    await deleteDialog.getByRole("button",{name:"Abbrechen"}).click();
    // End-to-end confirmation: only the selected target survives, including reload.
    await firstLayer.locator(".layer-merge-check").check();
    await layer.locator(".layer-merge-check").check();
    await page.locator("#layersUnite").click();
    await layer.getByRole("button",{name:"Contract Test Layer"}).click();
    assert.equal(await page.locator("#addLayer").textContent(),"Zusammenführen");
    assert.equal(await page.locator("#addLayer").isEnabled(),true);
    await page.locator("#addLayer").click();
    assert.equal(await page.locator("#addLayer").textContent(),"+ Ebene hinzufügen");
    assert.equal(await panel.isVisible(),true);
    assert.equal(await firstLayer.count(),0,"Source layer must be removed");
    assert.equal(await layer.count(),1,"Chosen target layer remains");
    assert.equal(await privateRow.count(),1,"Private remains untouched");
    await page.waitForFunction(async()=>{
      const db=await window.Pin2MapIndexedDBProjectStore.open();
      try{
        const names=(await db.loadProject()).layers.map(l=>l.name);
        return !names.includes("Ebene 1")&&names.includes("Contract Test Layer")&&names.includes("Privat");
      }finally{db.close();}
    },null,{timeout:10000});
    // Wait beyond the existing 300ms debounced save, then verify the durable record.
    await page.waitForTimeout(600);
    const persistedLayers=await page.evaluate(async()=>{
      const db=await window.Pin2MapIndexedDBProjectStore.open();
      try{return (await db.loadProject()).layers.map(l=>l.name);}finally{db.close();}
    });
    assert.equal(persistedLayers.includes("Ebene 1"),false,JSON.stringify(persistedLayers));
    assert.equal(persistedLayers.includes("Contract Test Layer"),true);
    assert.equal(persistedLayers.includes("Privat"),true);
    if(viewport.width===390){
      await page.locator("#addLayer").click();
      const actions=page.locator("#layersList .favorite-confirm-actions");
      const simulatedKeyboardBottom=280;
      await page.evaluate(height=>{
        Object.defineProperty(visualViewport,"height",{configurable:true,value:height});
        visualViewport.dispatchEvent(new Event("resize"));
      },simulatedKeyboardBottom);
      const box=await actions.boundingBox();
      const listBox=await page.locator("#layersList").boundingBox();
      assert.ok(box.y>=listBox.y&&box.y+box.height<=Math.min(listBox.y+listBox.height,simulatedKeyboardBottom),
        JSON.stringify({box,listBox,simulatedKeyboardBottom}));
      await actions.getByRole("button",{name:"Abbrechen"}).click();
      await page.evaluate(()=>{
        delete visualViewport.height;
        visualViewport.dispatchEvent(new Event("resize"));
      });
    }
    // Holding a layer for 1000ms activates small rows and a centered gap marker.
    if(viewport.width>500){
      await page.locator("#addLayer").click();
      const addAgain=page.locator("#layersList .favorite-confirm");
      await addAgain.locator(".layer-swatch").click();
      await addAgain.locator(".layer-palette-dot").first().click();
      await addAgain.locator(".favorite-name-input").fill("Reorder Demo");
      await addAgain.getByRole("button",{name:"Erstellen"}).click();
      const source=page.locator("#layersList .list-dialog-row")
        .filter({hasText:"Reorder Demo"}).locator(".favorite-name");
      const target=page.locator("#layersList .list-dialog-row")
        .filter({hasText:"Contract Test Layer"}).locator(".favorite-name");
      const a=await source.boundingBox(),b=await target.boundingBox();
      await page.mouse.move(a.x+a.width/2,a.y+a.height/2);
      await page.mouse.down();
      await page.waitForTimeout(350);
      assert.equal(await page.locator("#layersList").evaluate(el=>
        el.classList.contains("list-reorder-active")),false,
        "A short hold must not start reordering");
      await page.waitForTimeout(750);
      assert.equal(await page.locator("#layersList").evaluate(el=>
        el.classList.contains("list-reorder-active")),true);
      await page.mouse.move(b.x+b.width/2,b.y+4,{steps:5});
      assert.equal(await page.locator(".list-reorder-insert").count(),1);
      const centered=await page.locator("#layersList .list-reorder-insert").evaluate(marker=>{
       const siblings=[...document.querySelectorAll("#layersList .list-dialog-row:not(.list-reorder-source)")];
       const y=marker.getBoundingClientRect().top+marker.getBoundingClientRect().height/2;
       const before=siblings.filter(el=>el.getBoundingClientRect().bottom<=y).at(-1);
       const after=siblings.find(el=>el.getBoundingClientRect().top>=y);
       return before&&after?Math.abs((y-before.getBoundingClientRect().bottom)-
         (after.getBoundingClientRect().top-y)):null;
      });
      assert.ok(centered!==null&&centered<=2,
        "Insertion marker must bisect a real gap between two adjacent rows");
      await page.mouse.up();
      assert.equal(await page.locator("#layersList").evaluate(el=>
        el.classList.contains("list-reorder-active")),false);
    }
    await page.locator("#layersCloseBottom").click();
    assert.equal(await page.locator("#layersButton").getAttribute("aria-pressed"),"false");
    await page.locator("#settingsButton").click();
    await page.locator("#settingsInterfaceTab").click();
    assert.equal(await page.locator("#standardColorGrid .settings-color-item").count(),9);
    assert.deepEqual(await page.locator("#standardColorGrid .settings-color-hex").evaluateAll(
      inputs=>inputs.map(el=>el.value.toUpperCase())),
      ["#0E5D1F","#1E90FF","#FF8C00","#008B8B","#FF0000",
       "#000000","#8A2BE2","#FFD700","#002E7A"],
      "Every standard color must exactly match the approved palette, in order");
    assert.equal(await page.locator("#standardColorGrid").evaluate(el=>
      getComputedStyle(el).gridTemplateColumns.split(" ").length),4,
      "Standard colors must form four columns");
    assert.equal(await page.locator("#signalColorGrid .settings-color-item").count(),3);
    const swatch=await page.locator("#standardColorGrid .settings-color-swatch").first().evaluate(node=>{
     const {width,height}=node.getBoundingClientRect();
     const {borderRadius,borderWidth}=getComputedStyle(node);
     return {width,height,borderRadius,borderWidth};
    });
    assert.deepEqual(swatch,{width:28,height:28,borderRadius:"0px",borderWidth:"0px"});
    const first=page.locator("#standardColorGrid .settings-color-hex").first();
    assert.equal(await first.inputValue(),"#0E5D1F");
    await first.fill("#112233");await first.press("Tab");
    assert.equal(await first.inputValue(),"#112233");
    await page.locator("#resetStandardColors").click();
    assert.equal(await first.inputValue(),"#0E5D1F");
    if(viewport.width===390)await verifyLayerTouch(context,page);
    assert.deepEqual(errors,[],"Uncaught errors "+errors.join("; "));
    console.log("PASS shared Favorites/Layers dialog contracts",viewport.width+"x"+viewport.height);
   }finally{await context.close();}
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
