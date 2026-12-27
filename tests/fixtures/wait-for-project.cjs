"use strict";
const {setTimeout:pause}=require("node:timers/promises");

module.exports=async function waitForProject(page,predicate,description){
 const deadline=Date.now()+10000;
 do{
  const project=await page.evaluate(async()=>{
   const store=await Pin2MapIndexedDBProjectStore.open();
   try{return await store.loadProject();}finally{store.close();}
  });
  if(predicate(project))return project;
  await pause(120);
 }while(Date.now()<deadline);
 throw new Error("Timed out waiting for stored project: "+description);
};
