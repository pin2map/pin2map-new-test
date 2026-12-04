"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const read=name=>fs.readFileSync(path.join(__dirname,"..",name),"utf8");
const app=read("app.js"),adapter=read("map-adapter-leaflet.js"),
  actions=read("ui/pin-gpx-actions.js");
test("closing a pin dialog or selecting another pin does not hide its GPX overlay",()=>{
  const render=app.slice(app.indexOf("function renderPinPanel(){"),app.indexOf("function selectPin(id){"));
  assert.doesNotMatch(render,/hideAttachedRoute\(/);
  const close=app.slice(app.indexOf("function closeAllMapMenus(){"),app.indexOf("const mapClickCoordinator"));
  assert.doesNotMatch(close,/hideAttachedRoute\(|clearAttachedGpx/);
  assert.match(render,/pinSelection\.render\(\)/);
  const selection=read("ui/pin-selection-controller.js");
  assert.match(selection,/this\.renderGpxActions\(pin\)/);
  assert.match(app,/renderGpxActions:pin=>pinGpxActions\.render\(pin\)/);
  assert.doesNotMatch(selection,/hideAttachedRoute\(|clearAttachedGpx/);
  assert.match(actions,/this\.activePins\.has\(pin\?\.id\)/);
  assert.match(actions,/Route verbergen/);
});
test("displayed tracks clear on toggle, project replacement or loss of their owner",()=>{
  assert.match(actions,/if\(this\.activePins\.delete\(pin\.id\)\)this\.mapPort\.clear\(pin\.id\)/);
  assert.match(app,/pinGpxActions\.reconcile\(id=>pinOps\.findPin\(state,id\)\)/);
  assert.match(actions,/this\.mapPort\.show\(pin\.id,attachment\.chains\)/);
  assert.match(adapter,/showAttachedGpx\(id,chains\)/);
  assert.match(adapter,/clearAttachedGpx\(id\)/);
  const transferController=read("ui/project-transfer-controller.js");
  assert.match(transferController,/const next=await this\.session\.commit\(/);
  assert.match(transferController,/committed=true/);
  assert.match(transferController,/await this\.onApplied\(next,mode,previousPinCount\)/);
  assert.match(app,/onApplied:\(project,choice,previousPinCount\)=>\{\s*if\(choice==="replace"\)pinGpxActions\.hide\(\)/);
});
test("NEW project export contains no predecessor raw document records",()=>{
  const transfer=require("../application/project-transfer.js");
  const project={layers:[{id:"private",name:"Privat",visible:true}],
    pins:[{id:"a",name:"Start",lat:48,lng:9,layerId:"private"}],
    areas:[],rivers:[],favorites:[],
    legacySources:[{filename:"legacy.pin2map",original:{sensitive:"test"},unresolved:["x"]}]};
  const encoded=transfer.encodeProject(project);
  assert.doesNotMatch(encoded,/legacySources|legacy\.pin2map|sensitive/);
  assert.equal(transfer.parseProject(encoded).project.legacySources,undefined);
  assert.deepEqual(transfer.parseProject(encoded).project.pins,project.pins);
});
