"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
const cases=[[320,568,330],[390,844,522],[667,375,235],[820,1180,800],[1180,820,570],[1280,800,0]];
const artifact="search-chooser-regression-artifacts";
fs.mkdirSync(artifact,{recursive:true});
(async()=>{
 for(const engine of [chromium,webkit]){
  const browser=await engine.launch({headless:true});
  try{
   for(const [width,height,keyboard] of cases){
    const touch=width!==1280;
    const context=await browser.newContext({viewport:{width,height},hasTouch:touch,isMobile:touch,serviceWorkers:"block"});
    try{
     const page=await context.newPage(),errors=[];
     page.on("pageerror",error=>errors.push(error.message));
     await page.goto(base,{waitUntil:"domcontentloaded"});
     await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
     const input=page.locator("#searchInput"),panel=page.locator("#searchTypeMenu");
     const tap=()=>touch?input.tap():input.click();
     await tap();
     await panel.getByText("Bisher keine Tags").waitFor();
     assert.equal(await input.evaluate(el=>document.activeElement===el),false);
     await tap();
     assert.equal(await input.evaluate(el=>document.activeElement===el),true);
     await input.fill("48356");
     const footer=panel.getByRole("button",{name:"Geografische Suche"});
     await footer.waitFor();
     const verify=async bottom=>{
      const rect=await panel.boundingBox(),field=await input.boundingBox(),action=await footer.boundingBox();
      assert.ok(rect.y>=field.y+field.height&&rect.y+rect.height<=bottom+1);
      assert.ok(rect.x>=0&&rect.x+rect.width<=width+1);
      assert.ok(width<=480||rect.height<=410);
      assert.ok(action.height>=44&&action.width>180);
      assert.equal(await footer.evaluate(el=>{
       const r=el.getBoundingClientRect();
       return [r.left+4,r.right-4,(r.left+r.right)/2].every(x=>el.contains(document.elementFromPoint(x,r.top+r.height/2)));
      }),true);
      return action;
     };
     const original=await verify(height);
     if(keyboard){
      await page.evaluate(h=>{
       Object.defineProperty(window,"visualViewport",{configurable:true,value:{offsetLeft:0,offsetTop:0,width:innerWidth,height:h}});
       window.dispatchEvent(new Event("resize"));
      },keyboard);
      const constrained=await verify(keyboard);
      assert.equal(constrained.width,original.width);
      await page.evaluate(()=>{
       document.querySelector("#searchTypeMenu").style.maxHeight="0px";
       window.dispatchEvent(new Event("resize"));
      });
      await verify(keyboard);
     }
     await page.screenshot({path:artifact+"/"+engine.name()+"-"+width+"x"+height+"-postal.png"});
     assert.deepEqual(errors,[]);
     console.log(engine.name(),width,height,"guided viewport and focus passed");
    }finally{await context.close();}
   }
  }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
