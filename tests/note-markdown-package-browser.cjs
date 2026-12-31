"use strict";

const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const path=require("node:path");
const {chromium,webkit}=require("playwright");

const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
const artifacts=process.env.PIN2MAP_VISUAL_ARTIFACTS;
const legacy="Einführung\n\n- Markt\n  mit Arkaden\n- Bach\n\nSchluss";
const rich=`<article><h4>Stadt</h4><p>Vor der Liste</p><ul><li><b>Markt</b><br>mit Arkaden
  <ul><li><i>Innenhof</i></li></ul></li><li><a href="https://example.org/map">Bach</a></li></ul>
  <ol start="3"><li><code>Steg</code></li><li>Ufer</li></ol><hr><p>Schluss
  <img src="https://notes-assets.invalid/a.png" alt="Brücke"><a href="javascript:window.noteExecuted=true"> Warnung</a>
  <svg><image href="https://notes-assets.invalid/b.png"/></svg><script>window.noteExecuted=true</script>
  <iframe src="https://notes-assets.invalid/c.html"></iframe></p></article>`;
const ready=page=>page.locator('html[data-pin2map-ready="true"]').waitFor({state:"attached"});

async function paste(field,{text="",html=""}){
 await field.evaluate((el,{text,html})=>{
  const data=new DataTransfer();
  if(text)data.setData("text/plain",text);
  if(html)data.setData("text/html",html);
  el.dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,cancelable:true,bubbles:true}));
 },{text,html});
}

async function photo(page,file){
 if(!artifacts)return;
 const dir=path.join(artifacts,"markdown-package");
 await fs.mkdir(dir,{recursive:true});
 await page.screenshot({path:path.join(dir,file+".png"),caret:"initial",animations:"disabled"});
}

async function surface(page,note=""){
 await page.evaluate(note=>{
  window.markdownFixture?.view.destroy();
  document.querySelector("#markdownFixture")?.remove();
  const field=document.body.appendChild(document.createElement("div"));
  field.id="markdownFixture";
  field.style.cssText="position:fixed;inset:50px 12px;z-index:5000;background:white;overflow:auto;padding:16px";
  window.markdownFixture=new Pin2MapNoteRichText(field,{dateShortcuts:true,onChange:(note,noteLinks)=>{
   window.markdownResult={note,noteLinks};
  }});
  window.markdownFixture.setContent(note,[]);
  window.markdownFixture.focus();
  window.markdownResult={note,noteLinks:[]};
 },note);
 return page.locator("#markdownFixture");
}

async function reproduction(page,name){
 const errors=[],external=[];
 page.on("request",r=>{if(r.url().includes("notes-assets.invalid"))external.push(r.url());});
 const check=async(label,check)=>{
  try{await check();}
  catch(error){errors.push(label+": "+error.message);}
 };
 let field=await surface(page);
 await paste(field,{text:"Stadt\nVor der Liste\nMarkt\nmit Arkaden\nInnenhof\nBach\nSteg\nUfer\nSchluss",html:rich});
 await photo(page,name+"-clipboard");
 await check("K04a HTML und Klartext",async()=>{
  assert.equal(await field.locator("ul > li").count(),3);
  assert.deepEqual(await field.locator("ul > li").allTextContents(),["Marktmit Arkaden","Innenhof","Bach"]);
  assert.equal(await field.locator("ul ul").count(),0);
  assert.deepEqual(await field.locator("ol > li").allTextContents(),["Steg","Ufer"]);
  assert.equal(await field.locator("ol").getAttribute("start"),"3");
  assert.equal(await field.locator("h2").textContent(),"Stadt");
  assert.equal(await field.locator("b,strong").textContent(),"Markt");
  assert.equal(await field.locator("em").textContent(),"Innenhof");
  assert.equal(await field.locator("a").count(),1);
  assert.equal(await field.locator("hr").count(),1);
  assert.match(await field.textContent(),/Brücke Warnung/);
  assert.equal(await page.evaluate(()=>window.noteExecuted),undefined);
  assert.deepEqual(external,[]);
  const note=await page.evaluate(()=>markdownResult.note);
  field=await surface(page,note);
  assert.deepEqual(await field.locator("ul > li").allTextContents(),["Marktmit Arkaden","Innenhof","Bach"]);
  assert.equal(await field.locator(".note-original-markdown").count(),0);
 });
 field=await surface(page,legacy);
 await photo(page,name+"-legacy");
 await check("K04b gespeicherter mehrzeiliger Listenabschnitt",async()=>{
  const waitForEdit=async(stage,predicate)=>{
   try{await page.waitForFunction(predicate,null,{timeout:3000});}
   catch(error){
    const state=await page.evaluate(()=>{
     const {view}=markdownFixture,selection=document.getSelection();
     return {note:markdownResult.note,modelSelection:view.state.selection.toJSON(),
      selected:selection.toString(),offset:selection.anchorOffset,
      anchor:selection.anchorNode?.parentElement?.tagName,focus:document.activeElement?.id,
      items:[...view.dom.querySelectorAll("ul > li")].map(item=>item.textContent)};
    });
    throw new Error(stage+" "+JSON.stringify(state)+" "+error.message,{cause:error});
   }
  };
  const expectItems=async(expected,stage)=>{
   const actual=await field.locator("ul > li").allTextContents();
   const diagnostic=await page.evaluate(()=>({note:markdownResult.note,model:markdownFixture.view.state.doc.textContent,
    selected:document.getSelection().toString(),focus:document.activeElement?.id}));
   assert.deepEqual(actual,expected,JSON.stringify({stage,expected,actual,...diagnostic}));
  };
  await expectItems(["Marktmit Arkaden","Bach"],"Bestandsliste");
  assert.equal(await field.locator(".note-original-markdown").count(),0);
  await field.locator("li").last().click();
  await field.press("End");
  await field.pressSequentially("weg");
  await waitForEdit("Listeneintrag erweitern",()=>markdownResult.note.includes("Bachweg"));
  await field.press("Enter");
  await field.pressSequentially("Steg");
  await waitForEdit("Neuer Listeneintrag",()=>markdownResult.note.includes("Steg"));
  let note=await page.evaluate(()=>markdownResult.note);
  field=await surface(page,note);
  await expectItems(["Marktmit Arkaden","Bachweg","Steg"],"Wiederöffnen nach Erweiterung");
  await field.locator("li").last().click();
  await field.press("Home");
  await field.press("Shift+End");
  await waitForEdit("Letzten Listeneintrag auswählen",()=>{
   const {doc,selection}=markdownFixture.view.state;
   return document.getSelection().toString()==="Steg"&&doc.textBetween(selection.from,selection.to)==="Steg";
  });
  await field.press("Backspace");
  await waitForEdit("Listeneintrag leeren",()=>{
   const {selection}=markdownFixture.view.state;
   return selection.empty&&selection.$from.node(-1)?.type.name==="list_item"&&
    selection.$from.parent.content.size===0&&!markdownResult.note.includes("Steg");
  });
  await field.press("Enter");
  await waitForEdit("Liste beenden",()=>{
   const {selection}=markdownFixture.view.state;
   return selection.$from.depth===1&&selection.$from.parent.content.size===0;
  });
  await field.pressSequentially("Danach");
  await waitForEdit("Absatz nach der Liste eingeben",()=>markdownResult.note.includes("Danach"));
  note=await page.evaluate(()=>markdownResult.note);
  field=await surface(page,note);
  await expectItems(["Marktmit Arkaden","Bachweg"],"Wiederöffnen nach Listenende");
  assert.ok((await field.locator(":scope > p").allTextContents()).includes("Danach"));
 });
 return errors;
}

async function typing(page){
 const shortcuts=[
  ["# Titel","h2","Titel"],["- Stein","ul li","Stein"],["1. Wasser","ol li","Wasser"],
  ["**Fett**","strong","Fett"],["*Leicht*","em","Leicht"],["[Weg](https://example.org/)","a","Weg"],
  ["`Code`","code","Code"]
 ];
 for(const [keys,selector,label] of shortcuts){
  let field=await surface(page);
  await field.pressSequentially(keys);
  assert.equal(await field.locator(selector).textContent({timeout:3000}),label,keys);
  const note=await page.evaluate(()=>markdownResult.note);
  field=await surface(page,note);
  assert.equal(await field.locator(selector).textContent(),label);
 }
 let field=await surface(page);
 await field.pressSequentially("Vorher");
 await field.press("Shift+Enter");
 await field.pressSequentially("###");
 assert.equal(await field.locator("h2").count(),0);
 await field.press("Backspace");await field.press("Backspace");await field.press("Backspace");
 await field.pressSequentially("# Titel");
 assert.equal(await field.locator("h2").textContent(),"Titel");
 assert.equal(await field.locator("p").textContent(),"Vorher");

 field=await surface(page);
 await field.pressSequentially("---");
 assert.equal(await field.locator("hr").count(),0);
 await field.press("Enter");
 assert.equal(await field.locator("hr").count(),1);
 await field.pressSequentially("Danach");
 assert.equal(await field.locator("p").textContent(),"Danach");

 for(const text of ["A - B, 1.5 und 12. Dezember","\\*Maskiert*","**offen","[Unsicher](javascript:alert(1))"]){
  field=await surface(page);
  await field.pressSequentially(text);
  assert.equal(await field.textContent(),text);
  assert.equal(await field.locator("em,strong,a,ol,ul").count(),0);
 }
 field=await surface(page,"\*Vorhanden");
 await field.press("End");await field.pressSequentially("*");
 assert.equal(await field.locator("em").count(),0);

 field=await surface(page);
 await page.keyboard.insertText("-");
 await page.keyboard.insertText(" ");
 await page.keyboard.insertText("Zeile");
 assert.equal(await field.locator("li").textContent(),"Zeile");
 await field.press("Enter");
 await field.pressSequentially("Zweite");
 assert.deepEqual(await field.locator("li").allTextContents(),["Zeile","Zweite"]);
 await field.press("Enter");await field.press("Enter");
 await field.pressSequentially("Abschluss");
 assert.equal(await field.locator(":scope > p").textContent(),"Abschluss");

 field=await surface(page);
 await paste(field,{text:"Vorher\n\n• A\n• B\n\nDanach – 3.14"});
 assert.deepEqual(await field.locator("li").allTextContents(),["A","B"]);
 assert.deepEqual(await field.locator(":scope > p").allTextContents(),["Vorher","Danach – 3.14"]);
 field=await surface(page);
 await paste(field,{html:"<script>window.noteExecuted=true</script>",text:"Ersatz"});
 assert.equal(await field.textContent(),"Ersatz");
 await paste(field,{html:"<p>Text</p><p><strong>Zwei</strong></p><table><tr><td>A</td><td>B</td></tr></table>"});
 assert.deepEqual(await field.locator("strong").allTextContents(),["Zwei"]);
 assert.match(await field.textContent(),/A B/);
 field=await surface(page);
 const headings=Array.from({length:6},(_,index)=>`<h${index+1}>Titel ${index+1}</h${index+1}>`).join("");
 await paste(field,{html:headings+"<ul><li><div>A<ul><li>B</li></ul>C</div></li></ul>"});
 assert.deepEqual(await field.locator("h2").allTextContents(),["Titel 1","Titel 2","Titel 3","Titel 4","Titel 5","Titel 6"]);
 assert.deepEqual(await field.locator("ul > li").allTextContents(),["A","B","C"]);
 field=await surface(page);
 await paste(field,{text:"now  "});
 assert.equal(await field.textContent(),"now  ");
 assert.equal(await field.locator("strong,ul,ol,h2").count(),0);
}

async function persistedNote(page,id){
 return page.evaluate(async id=>{
  const store=await Pin2MapIndexedDBProjectStore.open();
  try{
   const p=await store.loadProject({trackRevision:true});
   return {note:[...p.pins,...p.areas,...p.rivers].find(item=>item.id===id).note,revision:store.revision};
  }finally{store.close();}
 },id);
}

async function seed(page,kind,note){
 await page.evaluate(async({kind,note})=>{
  const store=await Pin2MapIndexedDBProjectStore.open();
  const project=Pin2MapProjectModel.defaultProject();
  project.viewport={lat:49,lng:8,zoom:12};
  const item={id:"object-note",name:"Werkstatt mit einem sehr langen Titel für einen schmalen Bildschirm",note,kind,
   lat:49,lng:8,layerId:"private"};
  if(kind==="pin")project.pins.push(item);
  else if(kind==="track"||kind==="river"){
   item.chains=[[[49,8],[49.004,8.005],[49.007,8.011],[49.015,8.021]]];
   project.rivers.push(item);
  }else{
   item.geometry={type:"Polygon",coordinates:[[[7.996,48.998],[8.013,48.998],[8.013,49.015],[7.996,49.015],[7.996,48.998]]]};
   project.areas.push(item);
  }
  try{await store.saveProject(project);}finally{store.close();}
 },{kind,note});
 await page.reload({waitUntil:"domcontentloaded"});
 await ready(page);
}

async function appEditor(page,kind){
 const pin=kind==="pin";
 const target=pin?".pin-marker":kind==="track"?".project-track-endpoint.is-start":
  (kind==="river"?".p2m-river-name-wrap":".p2m-area-name-wrap")+" .p2m-feature-marker";
 await page.locator(target).first().click({timeout:8000});
 const compact=page.locator(pin?"#pinNotes":"#geometryNotes");
 await compact.press("Enter");
 const panel=page.locator(pin?"#pinMobileNoteEditor":"#geometryMobileNoteEditor");
 await panel.waitFor({timeout:8000});
 return {compact,panel,field:panel.getByRole("textbox",{name:/Notizen bearbeiten/})};
}

async function actions(page,name,width,height){
 await seed(page,"pin","");
 const {panel,field}=await appEditor(page,"pin");
 const undo=panel.getByRole("button",{name:"Rückgängig",exact:true});
 const save=panel.getByRole("button",{name:"Speichern und schließen",exact:true});
 assert.equal(await undo.isDisabled(),true);
 await field.pressSequentially("Vorher");
 await field.press("Enter");
 await field.pressSequentially("- ");
 assert.equal(await field.locator("li").count(),1);
 assert.equal(await undo.isEnabled(),true);
 await photo(page,name+"-"+width+"-controls");
 await page.evaluate(({height})=>{
  Object.defineProperty(visualViewport,"height",{configurable:true,value:Math.min(height-35,280)});
  Object.defineProperty(visualViewport,"offsetTop",{configurable:true,value:25});
  visualViewport.dispatchEvent(new Event("resize"));
 },{height});
 const measure=()=>panel.evaluate(panel=>{
  const rect=el=>{
   const {x,y,width,height}=el.getBoundingClientRect();
   const hit=document.elementFromPoint(x+width/2,y+height/2);
   return {x,y,width,height,hit:hit===el||el.contains(hit)};
  };
  const [undo,save]=panel.querySelectorAll("header button");
  const title=panel.querySelector("header strong"),toolbar=panel.querySelector(".note-format-toolbar");
  return {undo:rect(undo),save:rect(save),title:rect(title),toolbar:rect(toolbar),editor:rect(panel.firstElementChild.nextElementSibling),
   titleFont:[getComputedStyle(title).fontSize,getComputedStyle(title).fontWeight],
   glyphs:[undo,save].map(button=>rect(button.querySelector("svg")).width),
   colors:[undo,save].map(button=>getComputedStyle(button).backgroundColor),
   roles:[undo,save].map((button,index)=>button.querySelector("svg").isEqualNode(
    Pin2MapIcons.svg(index?"check":"undo-2",document))),
   viewport:[visualViewport.offsetTop,visualViewport.offsetTop+visualViewport.height]};
 });
 const before=await measure();
 assert.deepEqual(before.titleFont,["16px","700"]);
 assert.deepEqual(before.glyphs,[21,21]);assert.deepEqual(before.roles,[true,true]);
 assert.equal(before.save.x-before.undo.x-before.undo.width,8);
 assert.ok(before.title.x+before.title.width<=before.undo.x);
 assert.equal(before.undo.y,before.save.y);
 assert.ok(before.colors[1]==="rgb(217, 239, 223)"||before.colors[1]==="rgb(174, 219, 183)");
 for(const box of [before.undo,before.save]){
  assert.deepEqual([box.width,box.height,box.hit],[42,42,true]);
  assert.ok(box.y>=before.viewport[0]&&box.y+box.height<=before.viewport[1]);
 }
 assert.ok(before.editor.y>=before.save.y+42);
 assert.ok(before.editor.y+before.editor.height<=before.toolbar.y+1);
 assert.ok(before.toolbar.y+before.toolbar.height<=before.viewport[1]+1);
 await photo(page,name+"-"+width+"-keyboard");
 if(width<1000)await undo.tap();else await undo.click();
 assert.equal(await field.locator("li").count(),0);
 assert.equal(await field.locator("p").last().textContent(),"- ");
 assert.equal(await field.locator("p").first().textContent(),"Vorher");
 assert.equal(await field.evaluate(node=>document.activeElement===node),true);
 assert.equal(await field.evaluate(node=>node.contains(document.getSelection().anchorNode)&&document.getSelection().isCollapsed),true);
 const modifier=width<1000?"Meta":"Control";
 await field.press(modifier+"+Shift+z");
 assert.equal(await field.locator("li").count(),1);
 await field.press(modifier+"+z");
 assert.equal(await field.locator("li").count(),0);
 const closeName="Speichern und schließen";
 await undo.focus();
 await page.keyboard.press("Tab");
 assert.equal(await page.evaluate(()=>document.activeElement.getAttribute("aria-label")),closeName);
 await page.keyboard.press("Shift+Tab");
 assert.equal(await page.evaluate(()=>document.activeElement.getAttribute("aria-label")),"Rückgängig");
 await undo.press("Enter");
 assert.equal(await field.evaluate(node=>document.activeElement===node),false);
 await page.evaluate(()=>{
  delete visualViewport.height;delete visualViewport.offsetTop;
  visualViewport.dispatchEvent(new Event("resize"));
 });
 const after=await measure();
 assert.equal(after.save.width,42);
 await save.click();await panel.waitFor({state:"hidden"});
 console.log(name,width,"K12",JSON.stringify({before,after}));
}

async function persistence(page){
 for(const kind of ["pin","area","lake","river","track"]){
  await seed(page,kind,legacy);
  const {compact,panel,field}=await appEditor(page,kind);
  assert.equal(await field.locator("li").count(),2,kind);
  const save=panel.getByRole("button",{name:"Speichern und schließen",exact:true});
  const before=await persistedNote(page,"object-note");
  await save.click();
  assert.equal(before.note,legacy);
  assert.deepEqual(await persistedNote(page,"object-note"),before);
  await compact.press("Enter");
  await panel.waitFor();
  await field.evaluate(element=>{
   element.focus();
   const range=document.createRange();
   range.selectNodeContents(element.lastElementChild);
   range.collapse(false);
   const selection=window.getSelection();
   selection.removeAllRanges();
   selection.addRange(range);
  });
  await field.press("Enter");
  await paste(field,{html:"<ul><li><b>Hügel</b></li><li>Garten</li></ul>"});
  assert.equal(await field.locator("li").count(),4,kind);
  await panel.getByRole("button",{name:"Rückgängig",exact:true}).click();
  assert.equal(await field.locator("li").count(),2,kind);
  await paste(field,{html:"<ul><li><b>Hügel</b></li><li>Garten</li></ul>"});
  await save.click();
  await compact.locator("strong").waitFor();
  let saved;
  for(let attempt=0;attempt<70;attempt++){
   saved=await persistedNote(page,"object-note");
   if(saved.note.includes("**Hügel**"))break;
   await new Promise(resolve=>setTimeout(resolve,80));
  }
  assert.match(saved.note,/\*\*Hügel\*\*/,kind);
  assert.ok(saved.revision>before.revision);
  await page.reload({waitUntil:"domcontentloaded"});
  await ready(page);
  const reopened=await appEditor(page,kind);
  assert.deepEqual(await reopened.field.locator("li").allTextContents(),["Marktmit Arkaden","Bach","Hügel","Garten"],kind);
  assert.equal(await reopened.field.locator("strong").textContent(),"Hügel");
  assert.equal(await reopened.panel.getByRole("button",{name:"Rückgängig",exact:true}).isDisabled(),true);
  await reopened.panel.getByRole("button",{name:"Speichern und schließen",exact:true}).click();
  console.log(kind,"K04/K12 persisted and reopened");
 }
}

(async()=>{
 const failures=[];
 for(const type of [chromium,webkit]){
  const browser=await type.launch();
  try{
   const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:"block",
    ignoreHTTPSErrors:process.env.PIN2MAP_IGNORE_HTTPS_ERRORS==="1"});
   await page.goto(base,{waitUntil:"domcontentloaded"});await ready(page);
   failures.push(...(await reproduction(page,type.name())).map(message=>type.name()+" "+message));
   if(!process.env.PIN2MAP_MARKDOWN_REPRO_ONLY){
    await typing(page);
    await page.close();
    for(const [width,height] of [[320,568],[390,844],[667,375],[768,1024],[1280,800]]){
     const mobile=width<1000;
     const context=await browser.newContext({viewport:{width,height},hasTouch:mobile,isMobile:width<500||height<450,
      serviceWorkers:"block",ignoreHTTPSErrors:process.env.PIN2MAP_IGNORE_HTTPS_ERRORS==="1"});
     if(mobile)await context.addInitScript(()=>{
      Object.defineProperty(navigator,"standalone",{value:true});
      Object.defineProperty(navigator,"platform",{value:"MacIntel"});
     });
     try{
      const device=await context.newPage();
      await device.goto(base,{waitUntil:"domcontentloaded"});await ready(device);
      await actions(device,type.name(),width,height);
      if(width===1280)await persistence(device);
     }finally{await context.close();}
    }
   }
  }finally{await browser.close();}
 }
 assert.deepEqual(failures,[]);
})().catch(error=>{console.error(error);process.exitCode=1;});
