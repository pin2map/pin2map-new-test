"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const Session=require("../application/project-transfer-session.js");
const Controller=require("../ui/project-transfer-controller.js");
test("project import is validated before state change and committed once",async()=>{
 const original={id:"original",viewport:{lat:48,lng:9,zoom:7},basemap:"street"};
 let project=original,writes=0,prepared=0;
 const session=new Session({
  transfer:{safeProject:incoming=>{prepared++;return {...incoming};},
   addInNewLayer:()=>{throw Error("not needed");}},
  defaults:()=>({viewport:{lat:1,lng:2,zoom:3},basemap:"street"}),
  repairPrivate:()=>{},ensureFeatures:()=>{},cleanupSearch:()=>{},
  getProject:()=>project,setProject:value=>{project=value;},
  getStore:()=>({}),writeProject:async()=>{writes++;}
 });
 const next=await session.commit("replace",{id:"new",basemap:"invalid",
  viewport:{lat:99,lng:9,zoom:4}},"new.pin2map");
 assert.equal(prepared,1);assert.equal(writes,1);assert.equal(project,next);
 assert.equal(next.basemap,"street");
 assert.deepEqual(next.viewport,original.viewport);
 assert.equal(original.id,"original");
});
test("failed validation or IndexedDB save restores exact original state",async()=>{
 const original={id:"existing",pins:[{id:"keep"}],viewport:{lat:1,lng:2,zoom:3}};
 let project=original,writes=0;
 const session=new Session({
  transfer:{safeProject:incoming=>({...incoming}),addInNewLayer:()=>{throw Error("bad import");}},
  defaults:()=>({}),repairPrivate:()=>{},ensureFeatures:()=>{},cleanupSearch:()=>{},
  getProject:()=>project,setProject:value=>{project=value;},
  getStore:()=>({}),writeProject:async()=>{writes++;throw Error("disk full");}
 });
 await assert.rejects(()=>session.commit("add",{pins:[]},"bad.pin2map"),/bad import/);
 assert.equal(project,original);assert.equal(writes,0);
 await assert.rejects(()=>session.commit("replace",{id:"new",viewport:original.viewport},"ok.pin2map"),/disk full/);
 assert.equal(project,original);assert.equal(writes,1);
 assert.deepEqual(project.pins,[{id:"keep"}]);
});
test("UI controller preserves import mode, confirmation and download-only contract",async()=>{
 const controls={},events={},notice=[],applied=[];
 function element(id){
  if(!controls[id])controls[id]={
   id,value:"",textContent:"",attributes:{},replaceChildren(){},classList:{set:new Set(["hidden"]),
    add(x){this.set.add(x)},remove(x){this.set.delete(x)},toggle(x,on){if(on)this.add(x);else this.remove(x);},contains(x){return this.set.has(x)}},
   setAttribute(k,v){this.attributes[k]=v},
   addEventListener(type,cb){events[id+":"+type]=cb;},
   querySelectorAll(){return [];},focus(){},click(){this.clickCount=(this.clickCount||0)+1;}
  };
  return controls[id];
 }
 const imported={pins:[],areas:[],rivers:[],layers:[{id:"private"}]};
 const session={commit:async(choice,project,filename)=>{
  assert.equal(choice,"add");assert.equal(filename,"route.gpx");
  assert.equal(project,imported);return project;
 }};
 const c=new Controller({
  getElement:element,document:{querySelector:()=>null},writeClipboard:async()=>{},
  transfer:{gpxRead:(content,dom,opts)=>{
   assert.equal(content,"<gpx/>");assert.match(opts.filename,/\.gpx$/);assert.equal(opts.startPinOnly,false);
   return {project:imported,gpx:true,unresolved:0};
  }},
  session,getProject:()=>imported,filterPins:()=>true,
  onCloseOtherMenus:()=>{},onSave:async()=>{},onApplied:()=>{applied.push("yes");},
  onNotice:x=>notice.push(x),onError:()=>{}
 });
 c.bind();events["transferImport:click"]();
 assert.equal(element("transferFileInput").accept,"");assert.equal(element("transferFileInput").clickCount,1);
 events["transferFileInput:change"]({target:{files:[{size:7,name:"route.gpx",text:async()=>"<gpx/>"}]}});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(c.pending.filename,"route.gpx");
 await c.apply("add");
 assert.equal(c.pending,null);
 assert.deepEqual(applied,["yes"]);
 assert.deepEqual(notice,["Objekte in neue Ebene importiert"]);
});

test("project names follow successful pin2map imports and survive GPX and Obsidian imports",async()=>{
 const model=require("../domain/project-model.js");
 let state={...model.defaultProject(),projectName:"Bisher"};
 let fail=false;
 const session=new Session({
  transfer:{safeProject:incoming=>({...incoming}),merge:original=>({...original})},
  defaults:model.defaultProject,repairPrivate:()=>{},ensureFeatures:()=>{},cleanupSearch:()=>{},
  getProject:()=>state,setProject:value=>{state=value;},getStore:()=>({}),
  writeProject:async()=>{if(fail)throw Error("disk full");}
 });
 const incoming={...model.defaultProject(),projectName:"Dateiinhalt"};
 await session.commit("replace",incoming,"Fahrt an die Küste.PIN2MAP",{nameFromFile:true});
 assert.equal(state.projectName,"Fahrt an die Küste");
 await session.commit("replace",incoming,"Tour.gpx",{preserveProjectName:true});
 await session.commit("obsidian",incoming,"Dorf.md");
 assert.equal(state.projectName,"Fahrt an die Küste");
 fail=true;
 await assert.rejects(session.commit("replace",incoming,"Fehlschlag.pin2map",{nameFromFile:true}),/disk full/);
 assert.equal(state.projectName,"Fahrt an die Küste");
});

test("first successful export assigns a project name without renaming later exports",async()=>{
 const state={projectName:"",layers:[]};
 const elements={transferExportName:{value:" ",focus(){}},transferFeedback:{}};
 const files=[],notices=[];
 const c=new Controller({
  getElement:id=>elements[id],document:{querySelector:selector=>({
   value:selector.includes("transferFormat")?"project":"all"
  })},getProject:()=>state,transfer:{
   exportSubset:value=>({...value}),encodeProject:value=>JSON.stringify(value)
  },onSave:async()=>{},onNotice:message=>notices.push(message)
 });
 c.close=()=>{};
 c.handOffProjectFile=()=>Promise.reject(Object.assign(new Error(),{name:"AbortError"}));
 await c.export();
 assert.match(elements.transferFeedback.textContent,/Dateinamen/);
 elements.transferExportName.value="Fränkische Schweiz.pin2map";
 await c.export();
 assert.equal(state.projectName,"");
 assert.equal(elements.transferFeedback.textContent,"Speichern abgebrochen.");
 c.handOffProjectFile=()=>null;
 c.download=(data,format,mime,filename)=>files.push({filename,data:JSON.parse(data)});
 await c.export();
 assert.equal(state.projectName,"Fränkische Schweiz");
 assert.equal(files[0].filename,"Fränkische Schweiz.pin2map");
 assert.equal(files[0].data.projectName,"Fränkische Schweiz");
 elements.transferExportName.value="Kopie";
 await c.export();
 assert.equal(files[1].filename,"Kopie.pin2map");
 assert.equal(state.projectName,"Fränkische Schweiz");
});
