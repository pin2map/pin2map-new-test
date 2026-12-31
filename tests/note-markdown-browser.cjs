"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
const artifacts=process.env.PIN2MAP_VISUAL_ARTIFACTS;
const sample="## Gipfel\n\n**Fett und *kursiv***, `Code`, [Beispiel](https://example.org).\n\n- Berg\n- Tal\n\n1. Norden\n2. Süden\n\n---\n\nSchluss 😊\n\n<script>window.badNote=true</script>\n\n![extern](https://notes-assets.invalid/image.png)";
const types=["area","lake","river","track"];
const ids=["heading","strong","em","bullet_list","ordered_list","link","horizontal_rule","code"];

async function geometry(page,type,note=sample){
 await page.evaluate(({type,note})=>{
  const item={id:"fixture-"+type,kind:type,name:"Test "+type,note,url:"",layerId:"private",
   chains:[[[49,8],[49.01,8.04]]],lengthKm:1};
  const updates=[];
  const editor=new Pin2MapGeometryEditor({document,icons:Pin2MapIcons,
   onUpdate:(_type,_id,patch)=>{updates.push(patch);Object.assign(item,patch);return item;},
   onDelete(){},onWikipedia(){}});
  editor.show(type==="track"||type==="river"?"river":"area",item,Pin2MapProjectModel.defaultProject().layers,{x:innerWidth/2,y:innerHeight*.66});
  window.noteFixture={editor,item,updates};
 },{type,note});
}
const noteValue=page=>page.evaluate(()=>window.noteFixture.item.note);
const isEditing=field=>field.evaluate(el=>el===document.activeElement);
const select=async(field,selector,start,end)=>{
 await field.evaluate((el,{selector,start,end})=>{
  el.focus();
  const scope=el.querySelector(selector),range=document.createRange(),sel=document.getSelection();
  const spot=offset=>{
   const walker=document.createTreeWalker(scope,NodeFilter.SHOW_TEXT);
   let node;
   while((node=walker.nextNode())){
    if(offset<=node.length)return [node,offset];
    offset-=node.length;
   }
   return [scope,scope.childNodes.length];
  };
  range.setStart(...spot(start));range.setEnd(...spot(end));
  sel.removeAllRanges();sel.addRange(range);
 },{selector,start,end});
};
const paste=(field,text,html="")=>field.evaluate((el,{text,html})=>{
 const data=new DataTransfer();
 if(text)data.setData("text/plain",text);
 if(html)data.setData("text/html",html);
 el.dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,cancelable:true,bubbles:true}));
},{text,html});
async function take(page,engine,width,label){
 if(!artifacts)return;
 const directory=path.join(artifacts,"markdown",engine,String(width));
 fs.mkdirSync(directory,{recursive:true});
 await page.screenshot({path:path.join(directory,label+".png"),animations:"disabled",caret:"initial"});
}
async function verifyTouchLinkRelease(context,page,field,dialog){
 const link=field.getByRole("link",{name:"Beispiel",exact:true});
 await link.scrollIntoViewIfNeeded();
 const {x,y,hit}=await link.evaluate(anchor=>{
  const box=anchor.getBoundingClientRect();
  const x=box.left+box.width/2,y=box.top+box.height/2;
  return {x,y,hit:anchor.contains(document.elementFromPoint(x,y))};
 });
 assert.equal(hit,true,"The existing link must be the visible target of the touch");
 const input=await context.newCDPSession(page);
 try{
  await input.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});
  try{
   await dialog.waitFor({timeout:5000});
  }finally{
   await input.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  }
  assert.equal(await dialog.getByRole("textbox",{name:"Anzeigetext"}).inputValue({timeout:5000}),"Beispiel",
   "Lifting the finger that opened the link dialog must leave it available for editing");
  await page.touchscreen.tap(1,1);
  await dialog.waitFor({state:"hidden",timeout:5000});
 }finally{
  await input.detach();
 }
}
async function clearEditor(field){
 await field.press("Control+a");
 await field.press("Backspace");
 assert.equal(await field.textContent(),"");
}
async function dateShortcuts(page,field){
 const local=new Date(2026,11,30,0,5);
 await page.clock.setFixedTime(new Date(2026,11,29,23,59));
 await clearEditor(field);
 await field.pressSequentially("now ");
 await page.clock.setFixedTime(local);
 assert.equal(await field.textContent(),"now ");
 await field.press("Space");
 assert.equal(await field.textContent(),"30.12.2026 - 00:05 - ");
 await field.pressSequentially("Text");
 await field.press("Shift+Enter");
 await field.pressSequentially("date  ");
 assert.equal(await field.locator("p").textContent(),"30.12.2026 - 00:05 - Text30.12.2026 - ");
 await field.pressSequentially("Ende");
 await field.press("Backspace");
 assert.match(await field.textContent(),/ - End$/);
 await clearEditor(field);
 await field.pressSequentially("x date  ");
 assert.equal((await field.textContent()).replaceAll("\u00a0"," "),"x date  ");
 for(const [prefix,suffix] of [
  ["now","00:05 - "],["Now","00:05 - "],["NOW","00:05 - "],["nOw","00:05 - "],
  ["date",""],["Date",""],["DATE",""],["dAtE",""]
 ]){
  await clearEditor(field);
  await field.pressSequentially(prefix+" ");
  assert.equal(await field.textContent(),prefix+" ");
  await field.press("Space");
  assert.equal(await field.textContent(),"30.12.2026 - "+suffix);
  assert.ok(await field.evaluate(el=>{
   const range=document.getSelection().getRangeAt(0);
   return range.collapsed&&range.endContainer===el.querySelector("p").lastChild&&
    range.endOffset===range.endContainer.length;
  }));
 }
 await clearEditor(field);
 await paste(field,"date  ");
 assert.match(await field.textContent(),/^date\s*$/);
 await clearEditor(field);
 await field.pressSequentially("date");
 await field.press("Space");
 await field.press("Space");
 assert.equal(await field.textContent(),"30.12.2026 - ");
 await field.press("Control+z");
 assert.doesNotMatch(await field.textContent(),/30\.12\.2026/);
 await clearEditor(field);
}
async function mobileDateInput(page,field){
 await page.clock.setFixedTime(new Date(2026,11,30,5,31));
 await clearEditor(field);
 await page.keyboard.insertText("Now");
 await page.keyboard.insertText(" ");
 await page.keyboard.insertText(" ");
 assert.equal(await field.textContent(),"30.12.2026 - 05:31 - ");
 await clearEditor(field);
 await field.pressSequentially("Date ");
 const handled=await field.evaluate(el=>!el.dispatchEvent(new InputEvent("beforeinput",{
  inputType:"insertReplacementText",data:". ",cancelable:true,bubbles:true
 })));
 assert.equal(handled,true);
 assert.equal(await field.textContent(),"30.12.2026 - ");
 await clearEditor(field);
 await field.pressSequentially("Now ");
 const composed=await field.evaluate(el=>{
  el.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));
  const event=new InputEvent("beforeinput",{
   inputType:"insertText",data:" ",isComposing:true,cancelable:true,bubbles:true
  });
  const unhandled=el.dispatchEvent(event);
  el.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true}));
  return unhandled;
 });
 assert.equal(composed,true);
 assert.equal((await field.textContent()).replaceAll("\u00a0"," "),"Now ");
 await clearEditor(field);
}
async function desktopCommands(page,field,panel){
 const format=kind=>panel.locator('[data-format="'+kind+'"]');
 await field.fill("Testtext");
 await select(field,"p",0,8);
 for(const kind of ["strong","em","code"]){
  await format(kind).click();
  assert.equal(await field.locator("strong").count(),1);
 }
 assert.equal(await field.locator("strong em code").textContent(),"Testtext");
 await format("code").click();
 assert.equal(await field.locator("strong em").textContent(),"Testtext");
 await format("em").click();
 await field.press("Control+z");
 assert.equal(await field.locator("strong em").textContent(),"Testtext");
 await field.press("Control+Shift+z");
 assert.equal(await field.locator("em").count(),0);

 await field.fill("Weg");
 await select(field,"p",3,3);
 await format("heading").click();
 assert.equal(await field.locator("h2").textContent(),"Weg");
 await format("heading").click();
 assert.equal(await field.locator("p").textContent(),"Weg");
 await format("bullet_list").click();
 await field.press("Enter");await page.keyboard.insertText("Zwei");
 assert.deepEqual(await field.locator("ul li").allTextContents(),["Weg","Zwei"]);
 await format("ordered_list").click();
 assert.equal(await field.locator("ol li").count(),2);
 await field.press("Enter");await page.keyboard.insertText("Drei");
 assert.deepEqual(await field.locator("ol li").allTextContents(),["Weg","Zwei","Drei"]);
 await field.press("Enter");await field.press("Enter");await page.keyboard.insertText("Nach der Liste");
 assert.equal(await field.locator("ol li").count(),3);
 assert.equal(await field.locator(":scope > p").textContent(),"Nach der Liste");
 await format("horizontal_rule").click();
 assert.equal(await field.locator("hr").count(),1);
 await field.locator("hr").click();
 await field.press("Backspace");
 assert.equal(await field.locator("hr").count(),0);

 await clearEditor(field);
 if(await format("strong").getAttribute("aria-pressed")==="true")await format("strong").click();
 await format("strong").click();
 assert.equal(await format("strong").getAttribute("aria-pressed"),"true");
 await page.keyboard.insertText("Fett");
 assert.equal(await field.locator("strong").textContent(),"Fett");
 await clearEditor(field);
 await paste(field,"**Markdown** und *kursiv*");
 assert.equal(await field.locator("strong").textContent(),"Markdown");
 assert.equal(await field.locator("em").textContent(),"kursiv");
 await field.press("Control+a");
 const clip=await field.evaluate(el=>{
  const data=new DataTransfer();
  el.dispatchEvent(new ClipboardEvent("copy",{clipboardData:data,cancelable:true,bubbles:true}));
  return [data.getData("text/plain"),data.getData("text/html")];
 });
 assert.equal(clip[0],"Markdown und kursiv");
 assert.match(clip[1],/<strong>Markdown<\/strong>/);
 await field.evaluate(el=>{
  el.dispatchEvent(new ClipboardEvent("cut",{clipboardData:new DataTransfer(),cancelable:true,bubbles:true}));
 });
 assert.equal(await field.textContent(),"");
 await paste(field,"","<link href='https://notes-assets.invalid/a'><img src='https://notes-assets.invalid/b'><b style='font-size:40px'>Sicher</b><script>alert(1)</script>");
 assert.equal(await field.textContent(),"Sicher");
 assert.equal(await field.locator("strong").textContent(),"Sicher");
 assert.equal(await field.locator("img[src],script,link,[style]").count(),0);

 await field.fill("Weg");
 await select(field,"p",0,3);
 await format("link").click();
 const dialog=page.locator(".note-link-dialog");
 await dialog.getByRole("textbox",{name:"Internetadresse"}).fill("https://example.org/");
 await dialog.getByRole("button",{name:"Bestätigen",exact:true}).click();
 await dialog.waitFor({state:"hidden"});
 const anchor=field.getByRole("link",{name:"Weg",exact:true});
 assert.equal(await anchor.getAttribute("href"),"https://example.org/");
 await anchor.hover();
 await anchor.evaluate(link=>{
  window.noteHoldReceived=false;
  link.addEventListener("pointerdown",()=>{window.noteHoldReceived=true;},{once:true});
 });
 await page.mouse.down();
 try{
  assert.equal(await page.evaluate(()=>window.noteHoldReceived),true,"The native press must reach the rendered link");
  await dialog.waitFor({timeout:5000});
  assert.equal(await dialog.getByRole("textbox",{name:"Anzeigetext"}).inputValue(),"Weg");
 }finally{
  await page.mouse.up();
 }
 await dialog.getByRole("button",{name:"Verknüpfung entfernen"}).click();
 assert.equal(await anchor.count(),0);
 assert.equal(await field.textContent(),"Weg");
}
async function verify(browser,engine,width,height){
 const mobile=width<=820;
 const context=await browser.newContext({viewport:{width,height},hasTouch:mobile,isMobile:width<500||height<450,
  serviceWorkers:"block",ignoreHTTPSErrors:true});
 try{
  const page=await context.newPage();
  const errors=[],network=[];
  page.on("pageerror",error=>errors.push(error.message));
  page.on("request",req=>{if(req.url().includes("notes-assets.invalid"))network.push(req.url());});
  await context.route(/^https?:\/\//,r=>{
   const url=r.request().url();
   return url.startsWith(base)||url.startsWith("https://unpkg.com/leaflet@")?r.continue():r.abort();
  });
  await page.goto(base,{waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
  const panel=page.locator("#geometryMobileNoteEditor:visible"),field=panel.locator("#geometryNoteEditorText");
  const compact=page.locator("#geometryNotes:visible");
  if(width===390||width===768||width===1280){
   for(const type of types){
    await geometry(page,type,"");
    if(mobile)await compact.tap();else await compact.click();
    await panel.waitFor();
    assert.equal(await isEditing(field),true,type+" empty note focuses the editor");
    assert.equal(await field.evaluate(el=>el.contains(document.getSelection().anchorNode)&&document.getSelection().isCollapsed),true);
    if(type==="area"&&width===390)await mobileDateInput(page,field);
    await panel.getByRole("button",{name:"Speichern und schließen",exact:true}).click();
    await page.evaluate(()=>window.noteFixture.editor.close());
    await geometry(page,type,sample);
    await compact.press("Enter");
    assert.equal(await isEditing(field),false,type+" filled note leaves the editor unfocused");
    await panel.getByRole("button",{name:"Speichern und schließen",exact:true}).click();
    assert.equal(await noteValue(page),sample);
    assert.equal(await page.evaluate(()=>window.noteFixture.updates.length),0);
    await page.evaluate(()=>window.noteFixture.editor.close());
   }
  }
  await geometry(page,"area");
  const launch=()=>page.locator("#geometryNotes:visible").click({position:{x:10,y:8}});
  assert.equal(await compact.locator("h2").textContent(),"Gipfel");
  assert.deepEqual(await compact.evaluate(el=>[el.isContentEditable,getComputedStyle(el).fontSize,getComputedStyle(el).fontWeight]),[false,"13px","400"]);
  assert.equal(await compact.locator("strong em").textContent(),"kursiv");
  await take(page,engine,width,"01-kompakt");
  await page.evaluate(()=>{window.open=href=>{window.noteVisited=href;};});
  await compact.getByRole("link",{name:"Beispiel",exact:true}).click();
  assert.equal(await page.evaluate(()=>window.noteVisited),"https://example.org/");
  assert.equal(await panel.count(),0);
  await compact.press("Enter");
  await panel.waitFor();
  const typography=locator=>locator.evaluate(el=>{
   const style=getComputedStyle(el);
   return [style.fontSize,style.fontWeight];
  });
  assert.deepEqual(await typography(panel.locator("#geometryNoteEditorTitle")),["16px","700"]);
  assert.deepEqual(await typography(field),["16px","400"]);
  assert.equal(await isEditing(field),false);
  assert.equal(await field.getAttribute("contenteditable"),"true");
  assert.equal(await panel.getByRole("button",{name:"Ändern",exact:true}).count(),0);
  assert.equal(await panel.getByRole("button",{name:"Fertig",exact:true}).count(),0);
  assert.equal(await panel.getByRole("button",{name:"Zeit",exact:true}).count(),0);
  assert.equal(await panel.getByRole("button",{name:"Datum",exact:true}).count(),0);
  const closeBox=await panel.locator("header").getByRole("button",{name:"Speichern und schließen",exact:true}).boundingBox();
  assert.deepEqual([closeBox.width,closeBox.height],[42,42]);
  assert.equal(await field.locator("code").textContent(),"Code");
  assert.equal(await field.locator("hr").count(),1);
  assert.equal(await field.locator("script,img[src]").count(),0);
  assert.equal(await page.evaluate(()=>window.badNote),undefined);
  await take(page,engine,width,"02-erweitert-alle-Formate");

  const dimensions=await panel.locator(".note-format-toolbar").evaluate(toolbar=>{
   const box=toolbar.getBoundingClientRect();
   const buttons=[...toolbar.querySelectorAll("button")].filter(el=>el.getClientRects().length).map(el=>{
    const rect=el.getBoundingClientRect();
    return {id:el.dataset.format,w:rect.width,h:rect.height,x:rect.x,y:rect.y,right:rect.right,
     hit:el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2))};
   });
   return {width:box.width,right:box.right,buttons};
  });
  const hidden=dimensions.width<292?["code","em","horizontal_rule"]:dimensions.width<342?["code","em"]:
   dimensions.width<392?["code"]:[];
  assert.deepEqual(dimensions.buttons.map(b=>b.id),ids.filter(id=>!hidden.includes(id)));
  for(const [index,button] of dimensions.buttons.entries()){
   assert.deepEqual([button.w,button.h,button.y,button.hit],[42,42,dimensions.buttons[0].y,true]);
   assert.ok(button.right<=dimensions.right);
   if(index)assert.equal(button.x-dimensions.buttons[index-1].right,8);
  }

  if(engine==="chromium"&&width===390)await verifyTouchLinkRelease(context,page,field,page.locator(".note-link-dialog"));
  await panel.getByRole("button",{name:"Speichern und schließen",exact:true}).click();
  assert.equal(await compact.evaluate(el=>document.activeElement===el),true);
  assert.equal(await noteValue(page),sample);
  assert.equal(await page.evaluate(()=>window.noteFixture.updates.length),0);
  await launch();
  await select(field,"strong",0,4);
  const bold=panel.getByRole("button",{name:"Fett",exact:true});
  await page.waitForFunction(()=>document.querySelector('.pin-note-editor:not(.hidden) .note-format-toolbar [data-format="strong"]').getAttribute("aria-pressed")==="true");
  assert.equal(await bold.evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(23, 100, 191)");
  await take(page,engine,width,"03-aktiv-ausgewaehlt");
  await bold.click();
  assert.equal(await field.locator("strong").textContent()," und kursiv");
  assert.equal(await page.evaluate(()=>getSelection().toString()),"Fett");
  await bold.click();
  assert.equal(await field.locator("strong").textContent(),"Fett und kursiv");
  const urlField=page.getByRole("textbox",{name:"Internetadresse"});
  await panel.getByRole("button",{name:"Hyperlink",exact:true}).click();
  const linkDialog=page.locator(".note-link-dialog");
  assert.deepEqual(await typography(linkDialog.getByRole("heading",{name:"Hyperlink anlegen"})),["16px","700"]);
  assert.equal(await linkDialog.getByRole("textbox",{name:"Anzeigetext"}).inputValue(),"Fett");
  assert.equal(await isEditing(urlField),true);
  await take(page,engine,width,"04-link-dialog");
  await urlField.fill("javascript:alert(1)");
  await linkDialog.getByRole("button",{name:"Bestätigen",exact:true}).click();
  assert.equal(await linkDialog.isVisible(),true);
  await urlField.fill("obsidian://open?vault=Notizen");
  await linkDialog.getByRole("button",{name:"Bestätigen",exact:true}).click();
  assert.equal(await field.getByRole("link",{name:"Fett",exact:true}).getAttribute("href"),"obsidian://open?vault=Notizen");
  await panel.getByRole("button",{name:"Speichern und schließen",exact:true}).click();
  assert.match(await noteValue(page),/obsidian:\/\/open/);
  assert.match(await noteValue(page),/<script>window.badNote=true<\/script>/);
  assert.equal(await compact.getByRole("link",{name:"Fett",exact:true}).isVisible(),true);

  for(const type of types.slice(1)){
   await page.evaluate(()=>{const {editor}=window.noteFixture;editor.close();editor.panel.remove();
     editor.noteNodes.pinMobileNoteEditor.remove();});
   await geometry(page,type);await launch();
   await field.locator("h2").waitFor();
   assert.equal(await field.locator("ul li").count(),2,type);
   assert.equal(await field.locator("ol li").count(),2,type);
   await field.locator("h2").click();
   await select(field,"h2",6,6);
   await page.keyboard.insertText(" "+type);
   await panel.getByRole("button",{name:"Speichern und schließen",exact:true}).click();
   assert.match(await noteValue(page),new RegExp("^## Gipfel "+type));
  }
  if(width>=1000)await page.evaluate(()=>{
   const {item,editor}=window.noteFixture;
   item.note="";editor.inlineNotes.setContent("");
  });
  await launch();
  if(width>=1000){await dateShortcuts(page,field);await desktopCommands(page,field,panel);}
  if(width===390||width===320){
   const strip=panel.locator(".note-image-strip");
   const before=await strip.boundingBox();
   await field.fill(Array.from({length:40},(_,i)=>"Lange Notiz "+i).join("\n"));
   await field.press("Control+End");
   await field.evaluate(el=>{el.scrollTop=el.scrollHeight;});
   await take(page,engine,width,"05-gescrollt");
   assert.deepEqual(await strip.boundingBox(),before);
   const panelHeight=await panel.evaluate(el=>el.getBoundingClientRect().height);
   const visible=width===320?220:280;
   await page.evaluate(value=>{
    const viewport=visualViewport;
    Object.defineProperty(viewport,"height",{configurable:true,value});
    viewport.dispatchEvent(new Event("resize"));
   },visible);
   assert.ok(await panel.evaluate(node=>node.classList.contains("is-keyboard-visible")),JSON.stringify(await page.evaluate(()=>({
    actual:visualViewport.height,height:innerHeight,desktop:window.noteFixture.editor.noteEditor.desktop,
    outer:window.noteFixture.editor.noteNodes.pinMobileNoteEditor.style.height
   }))));
   const box=await panel.locator(".note-format-toolbar").boundingBox();
   const previews=await strip.boundingBox(),text=await field.boundingBox();
   const title=await panel.locator(".pin-note-editor-header").boundingBox();
   assert.ok(box.y+box.height<=visible&&panelHeight>visible);
   assert.ok(title.y+title.height<=previews.y&&previews.y+previews.height<=text.y);
   assert.ok(text.y+text.height<=box.y&&text.height>=44);
   assert.equal(previews.height,56);
   assert.ok(await field.evaluate(el=>el.scrollTop>0));
   console.log(engine,width,"keyboard viewport",visible,JSON.stringify({title,previews,text,box}));
   await take(page,engine,width,"06-simulierte-Tastatur");
  }
  await panel.getByRole("button",{name:"Speichern und schließen",exact:true}).click();
  assert.deepEqual(network,[]);
  assert.deepEqual(errors,[]);
  console.log(engine,width,height,"Markdown in all geometry dialogs, toolbar dimensions",JSON.stringify(dimensions));
 }finally{await context.close();}
}

(async()=>{
 for(const launch of [chromium,webkit]){
  const browser=await launch.launch();
  try{
   const sizes=process.env.PIN2MAP_MARKDOWN_SIZES==="quick"?[[320,568],[1280,800]]:[[320,568],[390,844],[667,375],[768,1024],[820,1180],[1280,800]];
   for(const [width,height] of sizes)await verify(browser,launch.name(),width,height);
  }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
