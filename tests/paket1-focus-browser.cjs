"use strict";
const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");
const fs=require("node:fs");
const url=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
const evidence=process.env.PIN2MAP_VISUAL_ARTIFACTS;

(async()=>{
 const failures=[];
 for(const engine of [chromium,webkit]){
  const browser=await engine.launch();
  try{
   for(const [width,height] of [[320,568],[390,844],[667,375],[768,1024],[1280,800]]){
    const page=await browser.newPage({viewport:{width,height},serviceWorkers:"block"});
    try{
     await page.goto(url,{waitUntil:"domcontentloaded"});
     await page.waitForFunction(()=>window.Pin2MapProjectTagPicker);
     await page.evaluate(()=>{
      const picker=new Pin2MapProjectTagPicker({document,getTags:()=>[],getProject:()=>({}),create:()=>({id:"test"})});
      const trigger=picker.button("testTagTrigger",()=>{});
      document.body.append(trigger);
      picker.show({trigger,onChange:()=>{}});
     });
     await page.getByRole("button",{name:"Schlagwort anlegen",exact:true}).click();
     const input=page.getByRole("textbox",{name:"Name des neuen Schlagworts"});
     const state=()=>input.evaluate(el=>{
      const css=getComputedStyle(el);return [css.outlineWidth,css.outlineOffset,css.outlineColor];
     });
     const creation=await state();
     const objectDialog=page.locator(".project-tag-dialog[open]");
     const before=await objectDialog.locator("h2").evaluate(el=>[getComputedStyle(el).fontSize,getComputedStyle(el).fontWeight]);
     const shapes=await objectDialog.locator(".object-context-action:visible").evaluateAll(buttons=>buttons.map(button=>{
      const b=button.getBoundingClientRect(),icon=button.querySelector("svg").getBoundingClientRect();
      return [b.width,b.height,icon.width,getComputedStyle(button).borderRadius,
       button.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))];
     }));
     if(evidence)fs.mkdirSync(evidence,{recursive:true});
     if(evidence)await page.screenshot({path:evidence+"/"+engine.name()+"-"+width+"-K01a.png"});
     await page.evaluate(()=>{
      const dialog=document.querySelector(".project-tag-dialog[open]");
      dialog.close();
      const settings=document.querySelector("#settingsPanel");
      const tags=document.querySelector("#settingsTagsContent");
      settings.classList.remove("hidden");
      tags.classList.remove("hidden");
      document.querySelector("#projectTagSearch").focus();
     });
     const search=await page.locator("#projectTagSearch").evaluate(el=>{
      const css=getComputedStyle(el),parent=getComputedStyle(el.parentElement);
      return [css.outlineStyle,parent.outlineWidth,parent.outlineOffset,parent.outlineColor];
     });
     if(evidence)await page.screenshot({path:evidence+"/"+engine.name()+"-"+width+"-K01b.png"});
     await page.locator("#projectTagSearch").press("Tab");
     const keyboard=await page.locator("#projectTagCreate").evaluate(el=>[document.activeElement===el,
      getComputedStyle(el).outlineWidth,getComputedStyle(el).outlineOffset]);
     console.log(engine.name(),width,JSON.stringify({creation,search,before,shapes,keyboard}));
     try{
      assert.deepEqual(creation.slice(0,2),["1px","-1px"]);
      assert.deepEqual(search,["none","1px","-1px","rgb(36, 91, 145)"]);
      assert.deepEqual(before,["16px","700"]);
      assert.equal(shapes.length,4);
      for(const shape of shapes)assert.deepEqual(shape,[42,42,21,"50%",true]);
      assert.deepEqual(keyboard,[true,"2px","-2px"]);
     }catch(err){failures.push(err.message);}
    }finally{await page.close();}
   }
  }finally{await browser.close();}
 }
 assert.deepEqual(failures,[]);
})().catch(error=>{console.error(error);process.exitCode=1;});
