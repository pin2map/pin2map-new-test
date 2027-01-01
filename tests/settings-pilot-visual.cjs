"use strict";
const assert = require("node:assert/strict");
const fs=require("node:fs"),{chromium,webkit}=require("playwright");
const root=process.env.PIN2MAP_VISUAL_ARTIFACTS||"settings-pilot-artifacts";
const release=process.env.PIN2MAP_VISUAL_SAMPLE||"pilot";
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
const profiles=[[320,568],[390,844],[768,1024],[1180,820],[1280,800]];

function assertAligned(boxes, dimensions, label) {
  for (const dimension of dimensions) {
    const values = boxes.map(box => box[dimension]);
    assert.ok(Math.max(...values) - Math.min(...values) <= 1, `${label}: ${dimension} ${values}`);
  }
}

function contrast(foreground, background) {
  const luminance = color => color.match(/\d+/g).slice(0, 3)
    .map(channel => Number(channel) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function assertPilotGeometry(data) {
  const { General, Interface, Routing, GeneralScrolled, SignalsTemperature } = data;
  const headers = [General, Interface, Routing].map(page => page.header[0]);
  assertAligned(headers, ["x", "w", "h"], "Kopf");
  assert.equal(headers[0].h, 58);
  const bands = [...General.bands, ...Interface.bands, ...Routing.bands];
  assert.equal(bands.length, 8);
  assertAligned(bands, ["x", "w", "h"], "Abschnittsbänder");
  for (const property of ["bg", "padding", "font", "size", "weight", "lh"]) {
    assert.equal(new Set(bands.map(band => band[property])).size, 1, property);
  }
  const checks = [...Interface.checks, ...Routing.checks];
  assert.equal(Interface.checks.length, 1);
  assert.equal(Routing.checks.length, 5);
  assert.equal(checks.filter(c=>!c.option).length, 2);
  assert.deepEqual(Routing.checks.map(c=>c.option||c.id),[
    "settingsHideRoutingPins","automatic","autoZoom","course","speech"
  ]);
  assert.equal(checks.length, 6);
  assertAligned(checks, ["x", "w", "h"], "Checkboxen");
  for (const check of checks) {
    assert.equal(check.w, 21);
    assert.equal(check.h, 21);
    if(check.option)assert.ok(check.target>=44,check.option);
    assert.ok(check.hit);
  }
  assert.equal(Routing.fields.length, 3);
  assert.equal(Routing.units.length, 3);
  assertAligned(Routing.fields, ["x", "w", "h"], "Prozentfelder");
  assertAligned(Routing.units, ["x"], "Prozentzeichen");
  Routing.fields.forEach((field, index) => {
    const unit = Routing.units[index];
    assert.ok(unit.x - (field.x + field.w) > 0 && unit.x - (field.x + field.w) <= 12);
    assert.ok(Math.abs(unit.y + unit.h / 2 - field.y - field.h / 2) <= 1);
    assert.ok(contrast(field.border, field.bg) >= 3);
    assert.ok(contrast(field.color, field.bg) >= 4.5);
  });
  const [projectName] = General.fields;
  const [label] = General.labels;
  assert.ok(projectName.w >= General.layout[0].w - 35);
  assert.ok(projectName.y >= label.y + label.h);
  assert.equal(projectName.h, Routing.fields[0].h);
  assert.equal(Interface.swatches.length, 9);
  assertAligned(Interface.swatches, ["w", "h"], "Palette");
  assert.equal(SignalsTemperature.legend.length, 8);
  const [deleteAction, deleteIcon] = GeneralScrolled.delete;
  assert.ok(deleteAction.hit);
  assert.ok(deleteIcon.x >= deleteAction.x && deleteIcon.x + deleteIcon.w <= deleteAction.x + deleteAction.w);
  assert.ok(deleteAction.w >= GeneralScrolled.layout[0].w - 35);
  assert.ok(contrast(deleteAction.color, deleteAction.bg) >= 4.5);
  assert.ok(contrast(deleteIcon.color, deleteAction.bg) >= 3);
}
(async()=>{for(const engine of [chromium,webkit]){
 const browser=await engine.launch();
 try{for(const [width,height] of profiles){
  const dir=root+"/"+release+"/"+engine.name()+"-"+width;
  fs.mkdirSync(dir,{recursive:true});
  const context=await browser.newContext({viewport:{width,height},hasTouch:width<1200,isMobile:width<500,serviceWorkers:"block"});
  try{
   await context.route(/^https?:\/\//,route=>{
    const url=route.request().url();
    return url.startsWith(base)||url.startsWith("https://unpkg.com/leaflet@")?route.continue():route.abort();
   });
   const page=await context.newPage();
   await page.goto(base);
   await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
   const shot=name=>page.screenshot({path:dir+"/"+name+".png"});
   const data={};
   const measure=pageId=>page.evaluate(id=>{
    const snapshot=node=>{
     const r=node.getBoundingClientRect(),s=getComputedStyle(node);
     return {x:r.x,y:r.y,w:r.width,h:r.height,
       id:node.id,option:node.dataset.navOption,target:node.closest("label")?.getBoundingClientRect().height,
       font:s.fontFamily,size:s.fontSize,weight:s.fontWeight,lh:s.lineHeight,
       color:s.color,bg:s.backgroundColor,radius:s.borderRadius,border:s.borderTopColor,padding:s.padding,
       hit:r.width>0&&r.height>0&&node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
    };
    const all=selector=>Array.from(document.querySelectorAll(selector),snapshot);
    const scope="#settings"+id+"Content ";
    return {header:all("#settingsPanel .panel-head, #settingsTitle, #settingsBack, #settingsPanel .close"),
      bands:all(scope+"summary"),checks:all(scope+"input[type=checkbox]"),labels:all(scope+"label"),
      fields:all(scope+"input[type=text]"),units:all(scope+".settings-percent-unit"),
      swatches:all(scope+"#standardColorGrid .settings-color-swatch"),legend:all(scope+".weather-legend > div"),
      delete:all(scope+"#settingsResetData, "+scope+"#settingsResetData svg"),
      layout:all("#settingsPanel, #settingsPanel .settings-body")};
   },pageId);
   for(const id of ["General","Interface","Routing"]){
    await page.locator("#settingsButton").click();
    await page.locator("#settings"+id+"Tab").click();
    if(id==="General")await page.waitForFunction(()=>!document.querySelector("#settingsProductVersion").textContent.includes("ermittelt"));
    data[id]=await measure(id);await shot(id);
    if(id==="General"){
     const storage=page.locator("#settingsGeneralContent summary").last();
     if(await storage.count())await storage.click();
     await page.locator("#settingsStorageDetails dt").first().waitFor();
     await shot("Storage");
     if(release==="pilot"){
      const body=page.locator("#settingsPanel .settings-body");
      const before=await page.locator("#settingsPanel .settings-header").boundingBox();
      await page.locator("#settingsResetData").scrollIntoViewIfNeeded();
      data.GeneralScrolled=await measure(id);
      assert.equal(data.GeneralScrolled.delete[0].hit,true);
      assert.deepEqual(await page.locator("#settingsPanel .settings-header").boundingBox(),before);
      await shot("Delete");
      if(width<500){
       await page.evaluate(()=>{
        Object.defineProperty(visualViewport,"height",{configurable:true,value:320});
        visualViewport.dispatchEvent(new Event("resize"));
       });
       const panel=await page.locator("#settingsPanel").boundingBox();
       assert.ok(panel.y+panel.height<=313,JSON.stringify(panel));
       assert.equal(await page.locator('#settingsPanel [data-close="settingsPanel"]').evaluate(node=>{
        const r=node.getBoundingClientRect();return node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
       }),true);
       await body.evaluate(el=>{el.scrollTop=0;});
       await shot("Viewport-320");
       await page.evaluate(()=>{delete visualViewport.height;visualViewport.dispatchEvent(new Event("resize"));});
      }
     }
     if(release==="pilot"){
      page.once("dialog",dialog=>dialog.dismiss());
      await page.locator("#settingsResetData").click();
     }
    }
    if(id==="Interface"){
     const check=page.locator("#guidedKeepObjects");await check.uncheck();await shot("Checkbox-off");await check.check();
     const swatch=page.locator("#standardColorGrid .settings-color-swatch").first();
     if(await swatch.count()&&await swatch.evaluate(el=>el.tagName==="BUTTON")){
      const initial=await swatch.evaluate(node=>node.style.backgroundColor);
      await swatch.click();await shot("Color");
      const color=page.locator("#settingsColorEditor");
      if(release==="pilot")await color.getByLabel("HEX-Wert").fill("#123456");
      await color.getByRole("button",{name:"Abbrechen"}).click();
      if(release==="pilot"){
       assert.equal(await swatch.evaluate(node=>node.style.backgroundColor),initial);
       await swatch.click();await color.getByLabel("HEX-Wert").fill("#123456");
       await color.getByRole("button",{name:"Farbe übernehmen"}).click();
       assert.equal(await swatch.evaluate(node=>node.style.backgroundColor),"rgb(18, 52, 86)");
       await page.locator("#resetStandardColors").click();
       assert.equal(await swatch.evaluate(node=>node.style.backgroundColor),initial);
      }
     }
     const bands=page.locator("#settingsInterfaceContent summary");
     for(const label of ["Standardfarben","Darstellung und Bedienung","Signalfarben","Temperatur-Farbskala"]){
      const band=bands.filter({hasText:label});
      if(await band.count())await band.click();
     }
     data.SignalsTemperature=await measure(id);await shot("Signals-Temperature");
     if(await page.locator("#settingsWeatherLegend").isVisible()){
      await page.locator("#settingsWeatherLegend").scrollIntoViewIfNeeded();
      await shot("Temperature-scroll");
     }
    }
    if(id==="Routing"){
     const box=page.locator("#settingsHideRoutingPins");await box.check();await shot("Routing-checked");await box.uncheck();
     if(release==="pilot"){
      const voice=page.locator("#navigationVoiceTest");
      await voice.click({trial:true});
      const target=await voice.boundingBox();
      assert.ok(target.width>=44&&target.height>=44,"Sprachtest "+JSON.stringify(target));
      for(const option of ["automatic","autoZoom","course","speech"]){
       const control=page.locator('[data-nav-option="'+option+'"]');
       const initial=option!=="course";
       assert.equal(await control.isChecked(),initial);
       await control.click();assert.equal(await control.isChecked(),!initial);
       await control.click();assert.equal(await control.isChecked(),initial);
      }
      const field=page.locator('[data-route-time-factor="standard"]');
      for(const value of ["10","500","501","100"]){
       await field.fill(value);await field.press("Tab");
       if(await field.inputValue()!==(value==="501"?"500":value))throw Error("Routing input: "+value);
      }
     }
    }
    await page.locator('#settingsPanel [data-close="settingsPanel"]').click();
   }
   fs.writeFileSync(dir+"/metrics.json",JSON.stringify(data,null,2));
   if(release==="pilot")assertPilotGeometry(data);
   console.log(release,engine.name(),width,height);
  }finally{await context.close();}
 }}finally{await browser.close();}
}})().catch(e=>{console.error(e);process.exitCode=1;});
