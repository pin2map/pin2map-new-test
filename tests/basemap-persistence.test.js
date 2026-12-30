"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const basemaps=require("../domain/basemaps.js");
const model=require("../domain/project-model.js");
const hydration=require("../application/project-hydration.js");
const transfer=require("../application/project-transfer.js");
const TransferSession=require("../application/project-transfer-session.js");
const favorites=require("../application/map-favorites.js");

test("OpenFreeMap and former Humanitarian choices survive legacy-compatible project and favorite restore",()=>{
  for(const basemap of [...basemaps.vectorIds,"humanitarian"]){
    const expected=basemap==="humanitarian"?"street":basemap;
    const project=model.defaultProject();
    const pin={id:"existing",lat:48,lng:9,layerId:"private",name:"Unchanged",note:"**Text**",createdAt:"2026-11-09"};
    project.pins=[pin];
    project.basemap=basemap;
    project.esriRelief=true;
    project.favorites=[favorites.capture({center:{lat:48,lng:9},zoom:11},project.layers,"2026-11-09","Ort",basemap)];
    project.favorites[0].basemap=basemap;
    const session=new TransferSession({transfer,defaults:model.defaultProject,getProject:()=>model.defaultProject(),
      repairPrivate:()=>{},ensureFeatures:()=>{},cleanupSearch:()=>{}});
    for(const restored of [
      hydration.hydrate(project,{defaults:model.defaultProject,privateLayerId:"private",cleanupSearch:()=>{}}),
      session.prepare("replace",transfer.safeProject(project),"Projekt.pin2map",{})
    ]){
      assert.equal(restored.basemap,expected);
      assert.equal(restored.esriRelief,true);
      assert.deepEqual(restored.pins,[pin]);
      assert.deepEqual(restored.favorites,[{...project.favorites[0],basemap:expected}]);
      assert.deepEqual(restored.viewport,project.viewport);
    }
    assert.equal(project.basemap,basemap);
    assert.equal(project.favorites[0].basemap,basemap);
  }
  assert.equal(basemaps.normalize("__proto__"),"street");
  assert.equal(basemaps.normalize("future-basemap","topo"),"topo");
});
