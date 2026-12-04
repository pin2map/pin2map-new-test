const assert=require("node:assert/strict");
const { chromium,webkit,devices }=require("playwright");
(async()=>{
 for(const engine of (process.env.CHROMIUM_ONLY?[chromium]:[chromium,webkit])){
  const browser=await engine.launch();
  try{
   const context=await browser.newContext({...devices["iPhone 13"],ignoreHTTPSErrors:true,serviceWorkers:"block"});
   const page=await context.newPage();
   await page.goto(process.env.PIN2MAP_TEST_URL,{waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
   await page.evaluate(async()=>{
    const store=await Pin2MapIndexedDBProjectStore.open();
    const p=Pin2MapProjectModel.defaultProject();
    p.viewport={lat:49,lng:8,zoom:11};
    p.areas=[["Nordbrabant",.045],["Niederlande",.12],["See",.02]].map(([name,n])=>({
     id:name,name,layerId:"private",kind:name==="See"?"lake":"area",notes:name,
     geometry:{type:"Polygon",coordinates:[[[8-n,49-n],[8+n,49-n],[8+n,49+n],[8-n,49+n],[8-n,49-n]]]}
    }));
    await store.saveProject(p);store.close();
   });
   await page.reload({waitUntil:"domcontentloaded"});
   await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
   const labels=page.locator("#map .p2m-area-name-label:visible");
   async function assertSeparated(){
    assert.equal(await labels.count(),3);
    const boxes=await Promise.all((await labels.all()).map(label=>label.boundingBox()));
    for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){
     const a=boxes[i],b=boxes[j];
     const gap=Math.max(a.x-b.x-b.width,b.x-a.x-a.width,a.y-b.y-b.height,b.y-a.y-a.height);
     assert.ok(gap>=7.99,`only ${gap}px between area labels`);
    }
   }
   await assertSeparated();
   await page.getByRole("button",{name:"Vergrößern",exact:true}).tap();
   await page.getByLabel("Zoomstufe 12",{exact:true}).waitFor();
   await assertSeparated();
   await labels.filter({hasText:"Nordbrabant"}).tap();
   await page.locator("#geometryEditor").waitFor();
   assert.equal(await page.locator("#geometryName").inputValue(),"Nordbrabant");
   console.log(engine.name(),"nested labels separated and directly selectable after zoom");
  }finally{await browser.close();}
 }
})().catch(err=>{console.error(err);process.exitCode=1;});
