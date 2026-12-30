"use strict";

const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
const artifacts=process.env.PIN2MAP_VISUAL_ARTIFACTS;
const profiles=[[320,568,true],[390,844,true],[667,375,true],[768,1024,true],[1280,800,false]];
const objectName="Marienfeld Klosterkirche mit einem langen Objektnamen";

async function start(page){
 await page.goto(base,{waitUntil:"domcontentloaded"});
 await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
}
async function seed(page){
 await page.evaluate(async name=>{
  const store=await Pin2MapIndexedDBProjectStore.open(),project=Pin2MapProjectModel.defaultProject();
  project.viewport={lat:49,lng:8,zoom:12};
  project.pins=[{id:"sample",name,lat:49,lng:8,layerId:"private",note:"",tagIds:[]}];
  project.tags=Array.from({length:60},(_,i)=>({id:"id-"+i,name:i%3?"Tag "+i:"Langer Name für Schlagwort "+i}));
  await store.saveProject(project);
  store.close();
 },objectName);
 await start(page);
}
function setViewport(page,height,top){
 return page.evaluate(({height,top})=>{
  for(const [key,value] of [["height",height],["offsetTop",top]]){
   if(value===null)delete visualViewport[key];
   else Object.defineProperty(visualViewport,key,{configurable:true,value});
  }
  visualViewport.dispatchEvent(new Event("resize"));
  visualViewport.dispatchEvent(new Event("scroll"));
 },{height,top});
}
function measure(dialog,selectors){
 return dialog.evaluate((surface,selectors)=>{
  const rect=node=>{
   const {x,y,width,height}=node.getBoundingClientRect();
   const hit=document.elementFromPoint(x+width/2,y+height/2);
   return {x,y,width,height,hit:node===hit||node.contains(hit)};
  };
  return {
   viewport:{top:visualViewport.offsetTop,height:visualViewport.height,layoutHeight:innerHeight},
   scroll:[scrollX,scrollY,surface.scrollTop],map:rect(document.querySelector("#map")),
   dialog:rect(surface),fields:selectors.map(selector=>rect(surface.querySelector(selector)))
  };
 },selectors);
}
function fits({viewport,dialog,fields,scroll,map},before){
 for(const box of [dialog,...fields]){
  assert.ok(box.height>0&&box.y>=viewport.top-1&&box.y+box.height<=viewport.top+viewport.height+1,
   JSON.stringify({box,viewport}));
 }
 assert.ok(fields.every(box=>box.hit),JSON.stringify(fields));
 assert.deepEqual(scroll.slice(0,2),before.scroll.slice(0,2));
 assert.deepEqual([map.x,map.y,map.width,map.height],[before.map.x,before.map.y,before.map.width,before.map.height]);
}
async function capture(page,name){
 if(!artifacts)return;
 const dir=path.join(artifacts,"correction-dialog");
 fs.mkdirSync(dir,{recursive:true});
 await page.screenshot({path:path.join(dir,name+".png"),caret:"initial"});
}

async function run(context,engine,width,height,mobile,failures){
 const page=await context.newPage();
 await page.setViewportSize({width,height});
 const label=engine+"-"+width;
 const assertCase=(name,fn)=>{try{fn();}catch(error){failures.push(label+" "+name+": "+error.message);}};
 const activate=locator=>mobile?locator.tap():locator.click();
 try{
  await start(page);
  await seed(page);
  await activate(page.locator(".pin-marker"));
  const compact=page.locator("#pinNotes"),editor=page.locator("#pinMobileNoteEditor"),field=page.locator("#pinNoteEditorText");
  await activate(compact);
  await editor.waitFor();
  const focus=await field.evaluate(input=>({
   focused:document.activeElement===input,editable:input.isContentEditable,
   caret:input.contains(document.getSelection()?.anchorNode)&&document.getSelection().isCollapsed
  }));
  assertCase("K13 empty focus",()=>assert.deepEqual(focus,{focused:true,editable:true,caret:true}));
  const editorBoxes=["header strong","header button","#pinNoteEditorText",".note-format-toolbar button:first-child"];
  const noteBefore=await measure(editor,editorBoxes);
  const reduced=height<=375?245:Math.round(height*.52);
  await setViewport(page,reduced,34);
  await capture(page,label+"-note-keyboard");
  const noteAfter=await measure(editor,editorBoxes);
  assertCase("K15 note editor",()=>fits(noteAfter,noteBefore));
  await setViewport(page,null,null);
  assert.deepEqual((await measure(editor,editorBoxes)).dialog,noteBefore.dialog);
  await field.focus();
  await page.clock.setFixedTime(new Date(2026,11,30,5,31));
  await field.pressSequentially("DaTe  ");
  const inserted=await field.textContent();
  assertCase("K14 mixed-case date",()=>assert.equal(inserted,"30.12.2026 - "));
  await activate(page.locator("#pinNoteEditorDone"));
  await activate(compact);
  await editor.waitFor();
  assert.equal(await field.evaluate(el=>el===document.activeElement),false);
  await activate(page.locator("#pinNoteEditorDone"));
  await activate(page.locator("#pinTagField"));
  const picker=page.locator(".project-tag-dialog[open]");
  const pickerBoxes=["h2","header button","input[type=search]",".project-tag-create input",".project-tag-create button","footer button:last-child"];
  const heading=await picker.locator("h2").textContent();
  assertCase("K16 context title",()=>assert.equal(heading,objectName));
  await activate(picker.getByRole("button",{name:"Schlagwort anlegen"}));
  const objectBefore=await measure(picker,pickerBoxes);
  await capture(page,label+"-object-full");
  const objectOffset=width===390?180:34;
  await setViewport(page,reduced,objectOffset);
  await capture(page,label+"-object-keyboard");
  const objectAfter=await measure(picker,pickerBoxes);
  console.log(label,"object",JSON.stringify({before:objectBefore,reduced:objectAfter}));
  assertCase("K15 object picker",()=>fits(objectAfter,objectBefore));
  const scrollChip=await picker.locator(".project-tag-list").evaluate(list=>{
   list.scrollTop=list.scrollHeight;
   const box=list.lastElementChild.getBoundingClientRect();
   const port=list.getBoundingClientRect();
   return box.bottom<=port.bottom+1&&box.top>=port.top-1&&
    list.lastElementChild.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
  });
  assertCase("K15 last chip",()=>assert.equal(scrollChip,true));
  await picker.getByLabel("Schlagwörter suchen").focus();
  await setViewport(page,reduced,16);
  await picker.getByRole("textbox",{name:"Name des neuen Schlagworts"}).focus();
  const moved=await measure(picker,pickerBoxes);
  assertCase("K15 object picker focus change",()=>fits(moved,objectBefore));
  await setViewport(page,null,null);
  assert.deepEqual((await measure(picker,pickerBoxes)).dialog,objectBefore.dialog);
  await activate(picker.getByRole("button",{name:"Schließen"}));
  await activate(page.locator("#closePin"));
  await activate(page.locator("#settingsButton"));
  await activate(page.locator("#settingsTagsTab"));
  await activate(page.locator("#projectTagCreate"));
  const action=page.locator("#projectTagAction[open]");
  const actionBoxes=["h2","header button","form input","form button"];
  const actionBefore=await measure(action,actionBoxes);
  const focusStyle=await action.locator("form input").evaluate(input=>{
   const field=input.parentElement,outline=el=>[getComputedStyle(el).outlineStyle,getComputedStyle(el).outlineWidth];
   return [input===document.activeElement,outline(input),outline(field),getComputedStyle(field).borderRadius,
    field.getBoundingClientRect().right>field.querySelector("svg").getBoundingClientRect().right];
  });
  assertCase("K17 field focus",()=>assert.deepEqual(focusStyle,[true,["none","0px"],["solid","1px"],"8px",true]));
  await action.locator("form input").fill("Probe");
  await setViewport(page,reduced,0);
  await capture(page,label+"-settings-keyboard");
  const actionAfter=await measure(action,actionBoxes);
  console.log(label,"settings",JSON.stringify({before:actionBefore,reduced:actionAfter,focus:focusStyle}));
  assertCase("K15 settings picker",()=>fits(actionAfter,actionBefore));
  await setViewport(page,null,null);
  await activate(action.getByRole("button",{name:"Speichern"}));
  await action.waitFor({state:"hidden"});
  if(width===390){
   await activate(page.locator("#settingsPanel [data-close=settingsPanel]"));
   const route=page.locator("#quickMapRouteTarget");
   await route.evaluate(node=>{
    node.showModal();
    node.querySelector("#quickMapRouteSearch").focus({preventScroll:true});
   });
   const routeBoxes=["h2","form button","#quickMapRouteSearch"];
   const routeBefore=await measure(route,routeBoxes);
   await setViewport(page,245,34);
   const routeAfter=await measure(route,routeBoxes);
   assertCase("K15 routing pin search",()=>fits(routeAfter,routeBefore));
   await route.evaluate(node=>node.close());
   await setViewport(page,null,null);
  }
 } finally {await page.close();}
}
(async()=>{
 const failures=[];
 for(const engine of [chromium,webkit]){
  const browser=await engine.launch();
  try{
   for(const mobile of [true,false]){
    const context=await browser.newContext({isMobile:mobile,hasTouch:mobile,serviceWorkers:"block",
     ignoreHTTPSErrors:process.env.PIN2MAP_IGNORE_HTTPS_ERRORS==="1"});
    try{
     if(mobile)await context.addInitScript(()=>{
      Object.defineProperty(navigator,"standalone",{value:true});
      Object.defineProperty(navigator,"platform",{value:"MacIntel"});
     });
     for(const [width,height,touch] of profiles){
      if(touch===mobile)await run(context,engine.name(),width,height,mobile,failures);
     }
    }finally{await context.close();}
   }
  }finally{await browser.close();}
 }
 assert.deepEqual(failures,[]);
})().catch(error=>{console.error(error);process.exitCode=1;});
