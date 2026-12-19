"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const tags=require("../domain/project-tags.js");
const transfer=require("../application/project-transfer.js");
const {changes}=require("../domain/project-change-journal.js");
const {replay}=require("../application/project-sync-replay.js");
const {searchExpanded}=require("../domain/object-search.js");

function fixture(){
  return {
    layers:[{id:"private",name:"Privat",visible:true},{id:"off",name:"Verborgen",visible:false}],
    pins:[{id:"p",name:"Messstelle",lat:49,lng:8,layerId:"private",note:"Feldnotiz"}],
    areas:[{id:"l",name:"See",kind:"lake",layerId:"off",geometry:{type:"Polygon",coordinates:[]}}],
    rivers:[{id:"r",name:"Fluss",layerId:"private",chains:[[[49,8],[50,9]]]}]
  };
}

test("stable tag identifiers survive rename, merge and removal without deleting objects",()=>{
  const project=fixture(),pin=project.pins[0],lake=project.areas[0],river=project.rivers[0];
  tags.create(project,"a","Hessen");
  tags.create(project,"b","Wartung");
  tags.assign(project,pin,["a","b","a"]);
  tags.assign(project,lake,["b"]);
  tags.assign(project,river,["a"]);
  tags.rename(project,"b","Wartung 2026");
  assert.deepEqual(tags.list(project,"wart"),[{id:"b",name:"Wartung 2026",count:2}]);
  assert.throws(()=>tags.create(project,"c"," HESSEN "),/bereits/);
  assert.throws(()=>tags.assign(project,river,["missing"]),/verfügbar/);
  tags.remove(project,["b"],{targetId:"a"});
  assert.deepEqual([pin.tagIds,lake.tagIds,river.tagIds],[["a"],["a"],["a"]]);
  assert.deepEqual(tags.list(project),[{id:"a",name:"Hessen",count:3}]);
  tags.remove(project,["a"]);
  assert.deepEqual(project,{...fixture(),tags:[]});
});

test("tag-only search combines AND and OR with other filters and original layer visibility",()=>{
  const project=fixture();
  tags.create(project,"a","Hessen");
  tags.create(project,"b","Wartung");
  tags.assign(project,project.pins[0],["a","b"]);
  tags.assign(project,project.areas[0],["a"]);
  tags.assign(project,project.rivers[0],["b"]);
  const ids=options=>searchExpanded(project,options).map(hit=>hit.id);
  assert.deepEqual(ids({tagIds:["a","b"]}),["p"]);
  assert.deepEqual(ids({tagIds:["a","b"],tagOperator:"or"}),["p","r"]);
  assert.deepEqual(ids({tagIds:["a","b"],tagOperator:"or",includeHidden:true}),["p","l","r"]);
  assert.deepEqual(ids({tagIds:["b"],tagOperator:"or",kind:"pins",query:"feld",note:true}),["p"]);
  assert.equal(project.layers[1].visible,false);
});

test("backup preserves assignments and independent imports reuse the current project tag name",()=>{
  const project=fixture();
  tags.create(project,"a","Hessen");
  tags.assign(project,project.pins[0],["a"]);
  const backup=transfer.parseProject(transfer.encodeProject(project)).project;
  assert.deepEqual(backup,project);
  const target=fixture();
  tags.create(target,"other-id","Hessen");
  for(const copied of [transfer.merge(target,backup),transfer.addInNewLayer(target,backup,"Import")]){
    assert.deepEqual(copied.tags,target.tags);
    assert.deepEqual(copied.pins[1].tagIds,["other-id"]);
  }
  backup.tags=[];
  assert.throws(()=>transfer.safeProject(backup),/Schlagwortzuordnung/);
});

test("sync replay validates tag and object references on the complete batch",async()=>{
  const before=fixture();
  const after=structuredClone(before);
  tags.create(after,"a","Hessen");
  tags.assign(after,after.areas[0],["a"]);
  const operations=changes(before,after).map(op=>({...op,expectedVersion:0}));
  const good=await replay({project:before,checkpoint:{cursor:1,versions:{}},batches:[{cursor:2,operations}]});
  assert.deepEqual(good.project.tags,after.tags);
  assert.deepEqual(good.project.areas,after.areas);
  await assert.rejects(replay({project:before,checkpoint:{cursor:1,versions:{}},
    batches:[{cursor:2,operations:operations.filter(op=>op.collection!=="tags")}]}),/Schlagwortzuordnung/);
});

test("pilot sends ordinary object edits without tag operations and preserves tags when receiving",async()=>{
  const {prepareSend,prepareReceive}=require("../application/project-sync-replay.js");
  const baseline=fixture();
  const local=structuredClone(baseline);
  tags.create(local,"a","Hessen");
  tags.assign(local,local.pins[0],["a"]);
  const stage=(before,after)=>prepareSend({
    store:{stageSyncSend:(_id,prepare)=>prepare(before,after,{versions:{}})},
    projectId:"test",createId:()=>"batch"
  });
  assert.equal(await stage(baseline,local),undefined);
  const renamed=structuredClone(local);
  renamed.pins[0].name="Umbenannt";
  const {operations}=await stage(baseline,renamed);
  assert.equal(operations.length,1);
  assert.equal(operations[0].value.name,"Umbenannt");
  assert.equal(Object.hasOwn(operations[0].value,"tagIds"),false);
  let saved;
  const receive=await prepareReceive({
    store:{
      loadSyncReceiveBase:()=>({project:local,checkpoint:{cursor:1,versions:{}}}),
      saveSyncReceive:(_id,_base,result)=>{saved=result.project;}
    },
    projectId:"test",
    read:()=>[{cursor:2,operations}]
  });
  await receive.confirm();
  assert.equal(saved.pins[0].name,"Umbenannt");
  assert.deepEqual(saved.pins[0].tagIds,["a"]);
  assert.deepEqual(saved.tags,local.tags);
});
