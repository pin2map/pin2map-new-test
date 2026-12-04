"use strict";
const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");

(async()=>{
  const base=process.env.PIN2MAP_TEST_URL||"http://127.0.0.1:8765/";
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch();
    try{
      const page=await browser.newPage({ignoreHTTPSErrors:true,serviceWorkers:"block"});
      const fixture=new URL("local-journal-test",base).href;
      await page.route(fixture,route=>route.fulfill({contentType:"text/html",body:`
        <script src="./domain/project-change-journal.js"></script>
        <script src="./adapters/storage/indexeddb-project-store.js"></script>`}));
      await page.goto(fixture);
      await page.evaluate(async()=>{
        const store=await Pin2MapIndexedDBProjectStore.open();
        await store.saveProject({layers:[{id:"private"}],favorites:[{name:"Original"}],pins:[{id:"old"}]});
        const options={...Pin2MapProjectChangeJournal,createId:()=>crypto.randomUUID()};
        const baseline=await store.saveJournaledProject(await store.loadProject(),options);
        if(!baseline.favorites[0].id)throw Error("Legacy favorite ID missing");
        const stale=await Pin2MapIndexedDBProjectStore.open();
        await store.saveJournaledProject({...baseline,pins:[{id:"new"}]},options);
        try{
          await stale.saveJournaledProject({...baseline,pins:[{id:"stale"}]},options);
          throw Error("Stale save committed");
        }catch(error){if(error.code!=="PROJECT_REVISION_CONFLICT")throw error;}
        try{
          await store.saveJournaledProject({...baseline,pins:[{id:"duplicate"},{id:"duplicate"}]},options);
          throw Error("Invalid save committed");
        }catch(error){if(!error.message.includes("duplicate ID"))throw error;}
        stale.close();
        store.close();
      });
      await page.reload();
      const saved=await page.evaluate(async()=>{
        const store=await Pin2MapIndexedDBProjectStore.open();
        try{return [await store.loadProject(),await store.loadJournalEntry(2),
          await store.loadJournalEntry(3),await store.loadJournalEntry(4)];}
        finally{store.close();}
      });
      const [project,baseline,edit,failed]=saved;
      assert.deepEqual(project.pins,[{id:"new"}]);
      assert.equal(project.favorites[0].id,baseline.operations.find(op=>op.collection==="favorites").id);
      assert.notEqual(baseline.id,edit.id);
      assert.deepEqual(edit.operations,[
        {collection:"pins",id:"old",type:"delete"},
        {collection:"pins",id:"new",type:"upsert",value:{id:"new"}}
      ]);
      assert.equal(failed,undefined);
      await page.evaluate(async()=>{
        const store=await Pin2MapIndexedDBProjectStore.open();
        const options={...Pin2MapProjectChangeJournal,createId:()=>crypto.randomUUID()};
        try{
          const project=await store.loadProject();
          await store.saveProject({...project,pins:[]});
          try{
            await store.saveJournaledProject(project,options);
            throw Error("Journal gap was accepted");
          }catch(error){if(error.code!=="PROJECT_JOURNAL_GAP")throw error;}
          if((await store.loadProject()).pins.length)throw Error("Regular save was rolled back");
          await store.reset();
          if(await store.loadJournalEntry(2))throw Error("Journal retained after local reset");
        }finally{store.close();}
      });
      console.log(engine.name(),"legacy migration, journal persistence, stale and invalid writes");
    }finally{await browser.close();}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
