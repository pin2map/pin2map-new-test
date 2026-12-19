"use strict";

const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";

async function verify(engine){
  const browser=await engine.launch();
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:"block",ignoreHTTPSErrors:true});
    await page.addInitScript(()=>{window.open=href=>{window.openedNoteLink=href;};});
    await page.goto(base);
    await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
    await page.evaluate(async()=>{
      const store=await Pin2MapIndexedDBProjectStore.open(),project=Pin2MapProjectModel.defaultProject();
      project.viewport={lat:49,lng:8,zoom:12};
      project.pins=[{id:"p",name:"Notiztest",lat:49,lng:8,layerId:"private",
        note:"Kontakt helfer@example.org\n"+"Zeile mit Notizen\n".repeat(24)}];
      await store.saveProject(project);store.close();
    });
    await page.reload();
    await page.locator(".pin-marker").tap();
    const inline=page.locator("#pinNotes"),expanded=page.locator("#pinMobileNoteEditor"),field=page.locator("#pinNoteEditorText");
    assert.equal(await inline.getAttribute("contenteditable"),"false");
    await inline.getByRole("link",{name:"helfer@example.org"}).tap();
    assert.equal(await page.evaluate(()=>window.openedNoteLink),"mailto:helfer@example.org");
    assert.equal(await expanded.isHidden(),true);
    assert.ok(await inline.evaluate(element=>{
      element.scrollTop=70;
      return element.scrollTop>0;
    }));
    assert.equal(await expanded.isHidden(),true);
    await inline.tap({position:{x:10,y:15}});
    assert.equal(await expanded.isVisible(),true);
    assert.equal(await field.getAttribute("contenteditable"),"false");
    assert.equal(await page.locator("#pinNoteInsertDate").isHidden(),true);
    await field.evaluate(element=>{
      const range=document.createRange(),selection=document.getSelection();
      range.setStart(element.firstChild,0);range.setEnd(element.firstChild,7);
      selection.removeAllRanges();selection.addRange(range);
    });
    await page.locator("#pinNoteEditorMode").tap();
    assert.equal(await field.getAttribute("contenteditable"),"true");
    assert.deepEqual(await field.evaluate(node=>{
      const style=getComputedStyle(node);
      return {border:style.borderTopColor,outline:style.outlineColor};
    }),{border:"rgb(201, 32, 43)",outline:"rgb(201, 32, 43)"});
    assert.equal(await page.evaluate(()=>document.getSelection().toString()),"Kontakt");
    assert.equal(await page.locator("#pinNoteInsertDate").isVisible(),true);
    await expanded.getByRole("button",{name:"Link",exact:true}).tap();
    const url=page.getByRole("textbox",{name:"Internetadresse"});
    assert.equal(await url.evaluate(element=>element===document.activeElement),true);
    assert.equal(await page.getByRole("textbox",{name:"Anzeigetext"}).inputValue(),"Kontakt");
    await url.fill("obsidian://open?vault=Notizen");
    await page.locator(".note-link-dialog").getByRole("button",{name:"OK",exact:true}).tap();
    await field.getByRole("link",{name:"Kontakt",exact:true}).waitFor();
    assert.equal(await field.getByRole("link",{name:"Kontakt",exact:true}).getAttribute("href"),
      "obsidian://open?vault=Notizen");
    await field.fill("http://example.org");
    await field.getByRole("link",{name:"http://example.org",exact:true}).waitFor();
    await field.press("Enter");
    await page.keyboard.insertText("Neue Zeile");
    assert.equal(await field.textContent(),"http://example.org\nNeue Zeile");
    await page.getByRole("button",{name:"Fertig",exact:true}).tap();
    assert.equal(await field.getAttribute("contenteditable"),"false");
    assert.equal(await expanded.getByRole("button",{name:"Schließen",exact:true}).isVisible(),true);
    await expanded.getByRole("button",{name:"Ändern",exact:true}).tap();
    await field.fill("");
    await page.locator("#pinNoteEditorDone").tap();
    await inline.tap();
    assert.equal(await field.getAttribute("contenteditable"),"true","Empty note opens in write mode");
    await page.locator("#pinNoteEditorDone").tap();
  }finally{await browser.close();}
}
(async()=>{
  for(const [name,engine] of Object.entries({chromium,webkit})){
    await verify(engine);
    console.log(name+": direct note links, scroll, reading and editing with preserved selection");
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
