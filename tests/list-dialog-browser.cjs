"use strict";
/* Isolated real-Chromium contract checks. The two list dialogs must share
 * filtering, inline actions, blue/white toggles and mobile keyboard layout. */
const assert=require("node:assert/strict");
const waitForProject=require("./fixtures/wait-for-project.cjs");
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
 assert.equal(await list.evaluate(node=>!!node.querySelector(".layer-dragging")),false);
 await page.waitForFunction(()=>document.querySelector("#layersList .layer-dragging"));
 const target=await list.getByRole("button",{name:"Touch Ebene 0",exact:true}).boundingBox();
 const targetY=Math.round(target.y-4);
 for(let i=1;i<=8;i++)await touch("touchMove",{x,y:Math.round(y+(targetY-y)*i/8)});
 await list.locator(".layer-drag-placeholder").waitFor();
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
    await labelsButton.click({button:"right"});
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
    await labelsButton.click({button:"right"});
    await areaLabels.check();
    await labelsButton.click();
    assert.equal(await labelsButton.getAttribute("aria-pressed"),"false");
    await infoButton.click({button:"right"});
    await infoButton.click();
    assert.equal(await infoButton.getAttribute("aria-pressed"),"false");
    await page.locator("#favoritesButton").click();
    await favorite.locator(".favorite-name").click();
    assert.equal(await labelsButton.getAttribute("aria-pressed"),"true");
    assert.equal(await infoButton.getAttribute("aria-pressed"),"true");
    await labelsButton.click({button:"right"});
    assert.equal(await areaLabels.isChecked(),false);
    await page.keyboard.press("Escape");

    await page.locator("#layersButton").click();
    const panel=page.locator("#layersPanel");
    await panel.waitFor({state:"visible"});
    const originalLayerCount=await page.locator("#layersList .list-dialog-row:visible").count();
    const privateRow=page.locator("#layersList .list-dialog-row").filter({hasText:"Privat"});
    assert.equal(await privateRow.count(),1);
    assert.equal(await privateRow.getByRole("button",{name:"Ebene bearbeiten"}).count(),1);
    assert.equal(await privateRow.locator(".layer-merge-check").count(),0);
    assert.equal(await page.locator("#layersButton").getAttribute("aria-pressed"),"true");
    assert.equal(await page.locator("#layersSearchClear").isVisible(),true);
    assert.equal(await page.locator("#layersUnite").isEnabled(),true);
    const firstVisibleLayer=page.locator("#layersList .list-dialog-row").filter({hasText:"Ebene 1"});
    const eyeBefore=await firstVisibleLayer.locator(".layer-eye").getAttribute("class");
    await firstVisibleLayer.locator(".favorite-name").click();
    assert.equal(await panel.isVisible(),false);
    await page.locator("#layersButton").click();
    assert.equal(await firstVisibleLayer.locator(".layer-eye").getAttribute("class"),eyeBefore);
    await firstVisibleLayer.locator(".layer-eye").click();
    assert.notEqual(await firstVisibleLayer.locator(".layer-eye").getAttribute("class"),eyeBefore);
    await firstVisibleLayer.locator(".layer-eye").click();
    assert.equal(await firstVisibleLayer.locator(".layer-eye").getAttribute("class"),eyeBefore);
    const types=firstVisibleLayer.locator(".layer-type-button");
    assert.equal(await types.count(),4);
    assert.equal(await firstVisibleLayer.getByRole("button",{name:"Tracks: 0"}).isDisabled(),true);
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
    const editor=page.locator("#layerEditor");
    const addLayer=page.locator("#addLayer");
    await addLayer.click();
    assert.equal(await editor.getByRole("heading",{name:"Neue Ebene"}).isVisible(),true);
    const field=editor.getByRole("textbox",{name:"Name der Ebene"});
    assert.ok((await field.inputValue()).trim(),"Layer name suggestion");
    assert.equal(await field.evaluate(node=>node===document.activeElement),false);
    assert.equal(await editor.locator(".layer-palette-dot").count(),9);
    assert.equal(await editor.locator(".layer-palette-dot[aria-pressed=true]").count(),1);
    await editor.getByRole("button",{name:"Abbrechen"}).click();
    assert.equal(await page.locator("#layersList .list-dialog-row:visible").count(),originalLayerCount);
    await addLayer.click();
    await field.fill("Contract Test Layer");
    await editor.locator(".layer-palette-dot").nth(2).click();
    await editor.getByRole("button",{name:"Erstellen"}).click();
    const layer=page.locator("#layersList .list-dialog-row").filter({hasText:"Contract Test Layer"});
    assert.equal(await layer.count(),1);
    await layer.getByRole("button",{name:"Ebene bearbeiten"}).click();
    assert.equal(await field.inputValue(),"Contract Test Layer");
    await field.fill("Renamed Layer");
    await editor.getByRole("button",{name:"Abbrechen"}).click();
    assert.equal(await layer.count(),1);
    await layer.getByRole("button",{name:"Ebene bearbeiten"}).click();
    await editor.getByRole("button",{name:"Löschen …"}).click();
    assert.match(await editor.textContent(),/0 Objekte/);
    assert.equal(await editor.getByRole("button",{name:"Die gesamte Ebene"}).count(),1);
    await editor.getByRole("button",{name:"Abbrechen"}).click();
    assert.equal(await layer.count(),1);
    await privateRow.getByRole("button",{name:"Ebene bearbeiten"}).click();
    assert.equal(await field.evaluate(node=>node.readOnly),true);
    await editor.getByRole("button",{name:"Löschen …"}).click();
    assert.equal(await editor.getByRole("button",{name:"Die gesamte Ebene"}).count(),0);
    await editor.getByRole("button",{name:"Abbrechen"}).click();
    const merge=page.locator("#layersUnite");
    await merge.click();
    assert.equal(await layer.locator(".layer-merge-check").count(),1);
    assert.equal(await layer.locator(".layer-eye").isDisabled(),true);
    assert.equal(await addLayer.isDisabled(),true);
    const mergeCheckbox=layer.locator(".layer-merge-check");
    await mergeCheckbox.press("Shift+Tab");
    await page.keyboard.press("Tab");
    const checkboxOutline=()=>mergeCheckbox.evaluate(el=>{
      const style=getComputedStyle(el);
      return [document.activeElement===el,style.outlineWidth,style.outlineOffset,style.outlineColor];
    });
    assert.deepEqual(await checkboxOutline(),[true,"2px","-2px","rgb(36, 91, 145)"]);
    await page.keyboard.press("Space");
    assert.equal(await mergeCheckbox.isChecked(),true);
    assert.deepEqual(await checkboxOutline(),[true,"2px","-2px","rgb(255, 255, 255)"]);
    await firstVisibleLayer.locator(".layer-merge-check").check();
    assert.equal(await addLayer.isEnabled(),true);
    await addLayer.click();
    const targetDialog=page.locator("#layerMergeDialog");
    const mergeAction=targetDialog.getByRole("button",{name:"Zusammenführen",exact:true});
    assert.equal(await mergeAction.isDisabled(),true);
    await targetDialog.getByRole("radio",{name:"Contract Test Layer"}).check();
    assert.equal(await mergeAction.isEnabled(),true);
    await targetDialog.getByRole("button",{name:"Abbrechen"}).click();
    assert.equal(await layer.locator(".layer-merge-check").isChecked(),true);
    await page.locator("#layersCloseBottom").click();
    assert.equal(await firstVisibleLayer.count(),1);
    assert.equal(await layer.locator(".layer-merge-check").count(),0);
    await merge.click();
    await firstVisibleLayer.locator(".layer-merge-check").check();
    await layer.locator(".layer-merge-check").check();
    await addLayer.click();
    await targetDialog.getByRole("radio",{name:"Contract Test Layer"}).check();
    await mergeAction.click();
    assert.equal(await firstVisibleLayer.count(),0);
    assert.equal(await layer.count(),1);
    assert.equal(await panel.isVisible(),true);
    await page.locator("#layersCloseBottom").click();
    await waitForProject(page,project=>project?.layers.some(layer=>layer.name==="Contract Test Layer")&&
      !project.layers.some(layer=>layer.id==="layer-1"),"merged layers");
    await page.reload({waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
    await page.locator("#layersButton").click();
    assert.equal(await firstVisibleLayer.count(),0);
    assert.equal(await layer.count(),1);
    await page.locator("#layersCloseBottom").click();
    assert.equal(await page.locator("#layersButton").getAttribute("aria-pressed"),"false");
    await page.locator("#settingsButton").click();
    await page.locator("#settingsInterfaceTab").click();
    assert.equal(await page.locator("#standardColorGrid .settings-color-swatch").count(),9);
    assert.equal(await page.locator("#signalColorGrid .settings-color-swatch").count(),3);
    await page.locator('#settingsPanel [data-close="settingsPanel"]').click();
    if(viewport.width===390)await verifyLayerTouch(context,page);
    assert.deepEqual(errors,[],"Uncaught errors "+errors.join("; "));
    console.log("PASS shared Favorites/Layers dialog contracts",viewport.width+"x"+viewport.height);
   }finally{await context.close();}
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
