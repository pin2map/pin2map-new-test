"use strict";
const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");
const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
(async()=>{
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch();
    try{
      const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:"block",ignoreHTTPSErrors:true});
      page.on("pageerror",error=>console.error(error));
      await page.goto(base,{waitUntil:"domcontentloaded"});
      await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
      await page.evaluate(async()=>{
        const store=await Pin2MapIndexedDBProjectStore.open();
        const p=Pin2MapProjectModel.defaultProject();
        p.viewport={lat:49,lng:8,zoom:12};
        p.pins=[{id:"p",name:"Messstelle",lat:49,lng:8,layerId:"private",note:"Notiz",tagIds:["water"]}];
        p.tags=[{id:"water",name:"Wasser"},{id:"other",name:"Wartung 2026"},
          ...Array.from({length:15},(_,index)=>({id:"extra-"+index,name:"Tag "+index}))];
        await store.saveProject(p);store.close();
      });
      await page.reload({waitUntil:"domcontentloaded"});
      await page.waitForFunction(()=>document.documentElement.dataset.pin2mapReady==="true");
      await page.locator(".pin-marker").click();
      await page.locator("#pinRoutingToolsButton").click();
      assert.equal(await page.locator("#pinRoutingTools").isVisible(),true);
      const routing=page.locator("#pinRoutingTools");
      assert.equal(await page.locator("#pinNavSatellite").isVisible(),true);
      assert.equal(await routing.getByRole("button",{name:"Aktueller Pin als Start"}).count(),1);
      const geometry=await routing.evaluate(menu=>{
        const bounds=menu.getBoundingClientRect();
        const actions=[...menu.querySelectorAll(".pin-navigation-buttons button")].map(row=>row.getBoundingClientRect());
        return {height:bounds.height,fullyVisible:actions.every(row=>row.bottom<=bounds.bottom)};
      });
      assert.ok(geometry.fullyVisible,JSON.stringify(geometry));
      await page.locator("#pinRoutingToolsButton").click();
      await page.locator("#pinTagField").click();
      const picker=page.locator(".project-tag-picker");
      assert.equal(await page.locator(".project-tag-dialog:modal").count(),1);
      assert.equal(await page.locator("#closePin").evaluate(button=>{
        button.focus();
        return document.activeElement===button;
      }),false,"The Pin footer is inert during tag selection");
      assert.equal(await picker.locator(".project-tag-chosen").isVisible(),false);
      const rows=await picker.locator(".project-tag-list").evaluate(list=>{
        const bounds=list.getBoundingClientRect();
        return [...list.children].filter(row=>row.getBoundingClientRect().bottom<=bounds.bottom).length;
      });
      assert.ok(rows>=6,"At least six complete rows must fit");
      assert.equal(await picker.locator("input[type=search]").evaluate(el=>el===document.activeElement),false);
      await picker.getByRole("checkbox",{name:"Tag 0",exact:true}).check();
      await page.keyboard.press("Escape");
      assert.equal(await picker.isHidden(),true);
      assert.deepEqual(await page.locator("#pinTagField .project-tag-chip").allTextContents(),["Wasser"]);
      await page.locator("#pinTagField").click();
      await picker.getByRole("button",{name:"Schlagwort anlegen"}).click();
      const newName=picker.getByRole("textbox",{name:"Name des neuen Schlagworts"});
      await newName.fill("Wasser");
      await picker.getByRole("button",{name:"Anlegen",exact:true}).click();
      assert.match(await picker.getByRole("alert").textContent(),/bereits/);
      await newName.fill("Neu vor Ort");
      await picker.getByRole("button",{name:"Anlegen",exact:true}).click();
      assert.equal(await picker.getByRole("checkbox",{name:"Neu vor Ort"}).isChecked(),true);
      await picker.getByLabel("Schlagwörter suchen").fill("Wartung");
      assert.equal(await picker.getByRole("checkbox").count(),1);
      await picker.getByRole("checkbox",{name:"Wartung 2026"}).check();
      await picker.getByRole("button",{name:"Fertig"}).click();
      const chips=await page.locator("#pinTagField .project-tag-chip").allTextContents();
      assert.deepEqual(chips.toSorted(),["Neu vor Ort","Wartung 2026","Wasser"]);
      await page.locator("#closePin").click();
      await page.locator("#settingsButton").click();
      await page.getByRole("tab",{name:"Schlagwörter"}).click();
      const name=page.getByRole("textbox",{name:"Schlagwort Wartung 2026 umbenennen"});
      const save=page.getByRole("button",{name:"Neuen Namen für Wartung 2026 speichern"});
      assert.equal(await save.isEnabled(),false);
      await name.fill("Service 2026");
      await save.click();
      assert.equal(await page.getByRole("textbox",{name:"Schlagwort Service 2026 umbenennen"}).inputValue(),"Service 2026");
      await page.locator('[data-close="settingsPanel"]').click();
      await page.locator("#searchInput").click();
      await page.locator('[data-search-type="objects"]').click();
      await page.locator("#searchTagField").click();
      await picker.getByRole("checkbox",{name:"Service 2026"}).check();
      assert.match(await page.locator("#objectSearchCount").textContent(),/^1 Pin/);
      await picker.getByLabel("Schlagwörter verknüpfen").selectOption("or");
      await picker.getByRole("button",{name:"Fertig"}).click();
      console.log(engine.name(),"Routing-Unterdialog, Schlagwortzuordnung, Umbenennen und Suche bestanden");
    }finally{await browser.close();}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
