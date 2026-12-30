"use strict";
/* Actual browser geometry: a DOM-only fixture avoids persisted user data.
 * Validate the layer picker and note links on desktop, tablet and phone.
 */
const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
(async()=>{
 const engine=process.env.PIN2MAP_BROWSER==="webkit"?webkit:chromium;
 const browser=await engine.launch({headless:true,...(process.env.PIN2MAP_CHROMIUM_EXECUTABLE?
  {executablePath:process.env.PIN2MAP_CHROMIUM_EXECUTABLE}:{})});
 try{
  for(const viewport of [{width:1280,height:800},{width:820,height:1180},{width:390,height:844}]){
   const context=await browser.newContext({viewport,serviceWorkers:"block"});
   try{
    const page=await context.newPage();
    await page.goto(base,{waitUntil:"domcontentloaded",timeout:35000});
    await page.waitForFunction(()=>!!window.Pin2MapGeometryEditor&&!!window.Pin2MapIcons?.svg,
      null,{timeout:15000});
    const state=await page.evaluate(({width,height})=>{
      const editor=new window.Pin2MapGeometryEditor({
       document,icons:window.Pin2MapIcons,
       onUpdate:(_type,_id,patch)=>Object.assign(item,patch),
       onDelete:()=>{},onWikipedia:()=>{}
      });
      const item={id:"synthetic-geometry-popup-test",name:"Testfläche",layerId:"private",
       note:"",url:""};
      editor.show("area",item,[{id:"private",name:"Privat",color:"#326cc2",visible:true}],
       {x:Math.round(width*.45),y:Math.round(height*.48)});
      const panel=editor.panel,p=panel.getBoundingClientRect();
      const header=editor.header.getBoundingClientRect();
      const actions=editor.actions.getBoundingClientRect();
      window.linkGeometryFixture={editor,item};
      editor.layerButton.click();
      const menu=editor.layerMenu,m=menu.getBoundingClientRect();
      return {
       menu:{position:getComputedStyle(menu).position,display:getComputedStyle(menu).display,
        left:m.left,right:m.right,top:m.top,bottom:m.bottom,width:m.width,height:m.height},
       panel:{left:p.left,right:p.right,top:p.top,bottom:p.bottom},
       headerBottom:header.bottom,actionsTop:actions.top};
    },viewport);
    assert.equal(state.menu.position,"absolute",JSON.stringify({viewport,state}));
    assert.notEqual(state.menu.display,"none",JSON.stringify({viewport,state}));
    assert.ok(state.menu.left>=state.panel.left-2,JSON.stringify({viewport,state}));
    assert.ok(state.menu.right<=state.panel.right+2,JSON.stringify({viewport,state}));
    assert.ok(state.menu.top>=state.headerBottom-2,JSON.stringify({viewport,state}));
    assert.ok(state.menu.bottom<=state.actionsTop+2,JSON.stringify({viewport,state}));
    console.log("PASS area layer popup containment",viewport.width+"x"+viewport.height,state.menu);
    await page.evaluate(()=>{
      const {editor}=window.linkGeometryFixture;
      editor.dismissPopup();
      window.open=url=>{window.openedNoteLink=url;};
    });
    await page.locator("#geometryNotes:visible").click();
    const field=page.locator("#geometryNoteEditorText:visible");
    await field.fill("Karte und https://example.net");
    await field.evaluate(el=>{
      const range=new Range();
      const text=el.querySelector("p").firstChild;
      range.setStart(text,0);range.setEnd(text,5);
      getSelection().removeAllRanges();getSelection().addRange(range);
    });
    await page.waitForFunction(()=>window.linkGeometryFixture.editor.noteEditor.surface.selectedLink().label==="Karte");
    const mode=page.getByRole("button",{name:"Hyperlink",exact:true});
    await mode.click();
    const dialog=page.locator(".note-link-dialog");
    assert.equal(await dialog.getByLabel("Anzeigetext").inputValue(),"Karte");
    await dialog.getByLabel("Internetadresse").fill("https://example.org/karte");
    const box=await dialog.boundingBox();
    assert.ok(box&&box.width>120&&box.y>=0&&box.y+box.height<=viewport.height);
    await dialog.getByRole("button",{name:"Bestätigen",exact:true}).click();
    assert.equal(await field.getByRole("link",{name:"Karte"}).getAttribute("href"),"https://example.org/karte");
    await field.getByRole("link",{name:"Karte"}).click();
    assert.equal(await page.evaluate(()=>window.openedNoteLink),"https://example.org/karte");
    await page.locator("#geometryNoteEditorDone:visible").click();
    const inline=page.locator('#geometryNotes:visible').getByRole("link",{name:"Karte"});
    await inline.click();
    assert.equal(await page.locator("#geometryMobileNoteEditor:visible").count(),0);
    assert.match(await page.evaluate(()=>window.linkGeometryFixture.item.note),/^\[Karte\]\(<https:\/\/example\.org\/karte>\)/);
    console.log("PASS geometry note links",viewport.width+"x"+viewport.height);

   }finally{await context.close();}
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
