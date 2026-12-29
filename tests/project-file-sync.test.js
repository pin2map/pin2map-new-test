"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const model=require("../domain/project-model.js");
const sync=require("../domain/project-file-sync.js");
const files=require("../application/project-file-transfer.js");
const transfer=require("../application/project-transfer.js");
const Session=require("../application/project-file-session.js");

let count=0;
const id=()=>"test-id-"+(++count);
const date=n=>new Date(Date.UTC(2026,0,n)).toISOString();
const edit=(before,update,n,merge)=>{const copy=structuredClone(before);update(copy);return sync.track(before,copy,id,date(n),merge);};
const ground=()=>{
  const base=model.defaultProject();
  base.projectName="Reise";
  base.layers.push({id:"empty",name:"Leer",visible:false,color:"#123456"});
  base.tags=[{id:"tag",name:"Reise"}];
  base.pins=[{id:"p",name:"Alt",lat:49,lng:8,layerId:"layer-1",tagIds:["tag"]}];
  base.favorites=[{name:"A",viewport:{center:{lat:49,lng:8},zoom:8},layers:[{id:"layer-1",visible:true}]}];
  return sync.seed(base,id);
};
const asFile=(project,scope={kind:"full"})=>{
  const subset=scope.kind==="full"?project:transfer.exportSubset(project,{fileSync:true,layerId:scope.layerId??null,visible:scope.kind==="visible"});
  return transfer.parseProject(files.encode(project,subset,scope,id));
};
const merge=(base,incoming)=>sync.combine(base,incoming).project;

test("three independently edited replicas converge under permutations, including equal stamps",()=>{
  const shared=ground();
  const a=edit(shared,p=>{p.pins[0].name="A";p.pins.push({...p.pins[0],id:"a"});},2);
  const b=edit(shared,p=>{p.pins[0].name="B";p.pins.push({...p.pins[0],id:"b"});},2);
  const c=edit(shared,p=>{p.pins.push({...p.pins[0],id:"c"});p.viewport.zoom=9;},3);
  const one=merge(merge(c,asFile(a).project),asFile(b).project);
  const two=merge(merge(c,asFile(b).project),asFile(a).project);
  assert.deepEqual(one,two);
  assert.equal(one.viewport.zoom,9);
  assert.deepEqual(one.pins.map(p=>p.id),["a","b","c","p"]);
  assert.equal(one.pins.find(p=>p.id==="p").name,"B");
  assert.equal(sync.combine(one,asFile(a).project).changed,false);
  assert.equal(sync.combine(one,asFile(shared).project).changed,false);
  assert.ok(one.layers.some(layer=>layer.id==="empty"));
  assert.equal(asFile(one).project.viewport,undefined);
});

test("liveness metadata survives files, absent data only adds, tombstones beat stale records",()=>{
  const original=ground();
  const gone=edit(original,p=>{p.pins=[];p.favorites=[];p.tags=[];},2);
  const restored=merge(original,asFile(gone).project);
  assert.equal(restored.pins.length,0);
  assert.equal(restored.favorites.length,0);
  assert.equal(restored.tags.length,0);
  assert.equal(sync.combine(restored,asFile(original).project).changed,false);
  const later=edit(original,p=>{p.pins[0].name="Neu";delete p.pins[0].tagIds;},3);
  assert.equal(merge(restored,asFile(later).project).pins[0].name,"Neu");
  const visible=asFile(gone,{kind:"visible"});
  assert.deepEqual(visible.project.fileSync.tombstones,{});
  assert.equal(merge(original,visible.project).pins.length,1);
});

test("layer exports use new project IDs, retain identity, import empty layers and apply later changes",()=>{
  const origin=ground();
  const receiving=ground();
  const file=asFile(origin,{kind:"layer",layerId:"empty"});
  assert.notEqual(file.project.fileSync.projectId,origin.fileSync.projectId);
  assert.equal(file.fileScope.origin,origin.fileSync.projectId);
  assert.equal(file.project.layers.length,2);
  assert.equal(files.linked(receiving,file.project,file.fileScope)?.fileSync.projectId,file.project.fileSync.projectId);
  // A genuinely different ID keeps a same-name layer distinct.
  const source=edit(origin,p=>{p.layers.push({id:"other-empty",name:"Leer",visible:true});},2);
  const other=asFile(source,{kind:"layer",layerId:"other-empty"});
  assert.equal(files.linked(receiving,other.project,other.fileScope),null);
  const attached=files.addLayer(receiving,other.project,other.fileScope,id).project;
  assert.ok(attached.layers.some(layer=>layer.id==="other-empty"));
  assert.equal(new Set(attached.layers.map(layer=>layer.name)).size,attached.layers.length);
  const next=edit(source,p=>{p.layers.find(layer=>layer.id==="other-empty").name="Neu";},3);
  const update=asFile(next,other.fileScope);
  assert.notEqual(other.project.fileSync.projectId,update.project.fileSync.projectId);
  const updated=merge(attached,files.linked(attached,update.project,update.fileScope));
  assert.equal(updated.layers.find(layer=>layer.id==="other-empty").name,"Neu");
  const fixed=asFile(origin,{kind:"layer",layerId:"layer-1"});
  assert.equal(files.linked(receiving,fixed.project,fixed.fileScope),null);
  const safe=files.addLayer(receiving,fixed.project,fixed.fileScope,id).project;
  assert.ok(safe.layers.some(layer=>layer.id===origin.fileSync.projectId+":layer-1"));
  assert.equal(safe.layers.filter(layer=>layer.id==="private").length,1);
});

test("layer redirects compose, preserve late records and repair ordinary deletes deterministically",()=>{
  const original=edit(ground(),p=>p.layers.push({id:"last",name:"Letzte",visible:true}),1);
  const first=edit(original,p=>{
    p.layers=p.layers.filter(layer=>layer.id!=="layer-1");
    p.pins[0].layerId="empty";
  },2,new Map([["layer-1","empty"]]));
  const second=edit(first,p=>{
    p.layers=p.layers.filter(layer=>layer.id!=="empty");
    p.pins[0].layerId="last";
  },3,new Map([["empty","last"]]));
  const late=edit(original,p=>p.pins.push({id:"late",name:"Spät",lat:49,lng:8,layerId:"layer-1"}),4);
  const one=merge(second,asFile(late).project);
  const two=merge(late,asFile(second).project);
  assert.deepEqual(one,two);
  assert.equal(one.pins.find(pin=>pin.id==="late").layerId,"last");
  const deletion=edit(second,p=>{p.layers=p.layers.filter(layer=>layer.id!=="last");p.pins=[];},5);
  const after=edit(late,p=>{p.pins.find(pin=>pin.id==="late").name="Später";},6);
  const recovered=merge(deletion,after);
  const layerId=recovered.pins.find(pin=>pin.id==="late").layerId;
  assert.equal(layerId,"recovery:"+original.fileSync.projectId);
  assert.ok(asFile(recovered).project.layers.some(layer=>layer.id===layerId));
  assert.equal(merge(deletion,late).pins.length,0);
});

test("timestamps preserve old dates, do not advance for local preferences, reject malformed files",()=>{
  const base=ground();
  assert.equal(base.fileSync.versions[sync.key("pins","p")],sync.epoch);
  const local=edit(base,p=>{p.viewport.zoom=12;p.geoCache={extra:true};},2);
  assert.deepEqual(base.fileSync,local.fileSync);
  const altered=JSON.parse(files.encode(base,base,{kind:"full"},id));
  altered.project.fileSync.versions[sync.key("pins","p")]="yesterday";
  assert.throws(()=>transfer.parseProject(JSON.stringify(altered)),/Änderungsinformationen/);
  altered.version=99;
  assert.throws(()=>transfer.parseProject(JSON.stringify(altered)),/Dateiversion/);
});

test("local deletion and full replacement publish only after an atomic save",async()=>{
  let project=ground(),failed=true,backup;
  const prior=project;
  const store={commitFileProject:async(next,options)=>{
    if(failed)throw Object.assign(Error("Conflict"),{code:"PROJECT_REVISION_CONFLICT"});
    if(options.backup)backup=project;
    if(options.removeBackup)backup=null;
  }};
  const tracker=new files.ProjectFileTracking(id,()=>date(3));
  tracker.initialize(project);
  const session=new Session({transfer,tracker,createId:id,getProject:()=>project,getStore:()=>store,
    flush:async()=>{},apply:p=>{project=p;},defaults:model.defaultProject});
  const replacement=asFile(ground());
  await assert.rejects(session.commit("replace",replacement.project,replacement.fileScope),/Conflict/);
  await assert.rejects(session.deleteLocal(),/Conflict/);
  assert.equal(project,prior);
  failed=false;
  await session.commit("replace",replacement.project,replacement.fileScope);
  assert.equal(backup,prior);
  assert.equal(project.fileSync.projectId,replacement.project.fileSync.projectId);
  await session.deleteLocal();
  assert.notEqual(project.fileSync.projectId,replacement.project.fileSync.projectId);
  assert.equal(project.pins.length,0);
  assert.deepEqual(project.fileSync.tombstones,{});
  await session.commit("replace",replacement.project,replacement.fileScope);
  assert.equal(project.pins.length,1);
});

test("linked layer copies resolve object ID collisions and later reuse the original association",()=>{
  const source=ground(),local=ground();
  const scope={kind:"layer",layerId:"layer-1"};
  const file=asFile(source,scope);
  const added=files.addLayer(local,file.project,file.fileScope,id).project;
  assert.equal(added.pins.length,2);
  assert.equal(added.pins.find(pin=>pin.id==="p").layerId,"layer-1");
  const copied=added.pins.find(pin=>pin.id!=="p");
  const changed=edit(source,p=>{p.pins[0].name="Neu";},2);
  const later=asFile(changed,scope);
  const result=merge(asFile(added).project,files.linked(added,later.project,later.fileScope));
  assert.equal(result.pins.find(pin=>pin.id===copied.id).name,"Neu");
  assert.equal(result.pins.find(pin=>pin.id==="p").name,"Alt");
  const standalone=files.adopt(file.project,file.fileScope,id);
  assert.ok(files.linked(standalone,later.project,later.fileScope));
});

test("full files retain routing, geometry, GPX, tags and many records but exclude device state",()=>{
  const shared=ground();
  const data=edit(shared,p=>{
    p.pins[0].gpxAttachment={chains:[[[49,8],[49.1,8.1]]],sourceGpx:"<gpx>"+" ".repeat(1024*1024)+"</gpx>"};
    for(let i=0;i<3000;i++)p.pins.push({id:"extra-"+i,layerId:"private",name:"Archiv",lat:49,lng:8});
    p.areas.push({id:"lake",layerId:"private",kind:"lake",geometry:{type:"Polygon",coordinates:[[[8,49],[8.1,49],[8,49.1],[8,49]]]}});
    p.activeRouting={mode:"car",plan:{startId:"p",targetId:"extra-0",waypointIds:[],order:"fixed",profile:"fast",avoidTolls:false},
      activeProfiles:{bicycle:"everyday",pedestrian:"normal"},timeProfile:"standard"};
    p.routingSets=[{id:"saved",name:"Fahrt",layerId:"private",guides:{},routing:{...p.activeRouting,views:[]}}];
    p.routeGuides=[{id:"guide",lat:49,lng:8}];
    p.geoCache={secretDeviceResult:"device"};
  },2);
  const round=asFile(data).project;
  assert.equal(round.pins.length,3001);
  assert.deepEqual(round.pins[0].gpxAttachment,data.pins[0].gpxAttachment);
  assert.deepEqual(round.pins[0].tagIds,["tag"]);
  assert.deepEqual(round.activeRouting,data.activeRouting);
  assert.deepEqual(round.routingSets,data.routingSets);
  assert.deepEqual(round.routeGuides,data.routeGuides);
  assert.equal(round.geoCache,undefined);
  assert.equal(round.favorites[0].id,data.favorites[0].id);
});

test("migration retains both legacy variants, saves the pre-migration project and adopts the chosen identity",async()=>{
  let project=ground(),backup;
  const previous=project;
  const selected=asFile(edit(ground(),p=>{p.pins[0].name="Andere Fassung";},2));
  const tracker=new files.ProjectFileTracking(id,()=>date(3));
  tracker.initialize(project);
  const session=new Session({transfer,tracker,createId:id,getProject:()=>project,flush:async()=>{},
    getStore:()=>({commitFileProject:async(_next,{backup:save})=>{if(save)backup=project;}}),
    apply:value=>{project=value;},defaults:model.defaultProject});
  await session.commit("migrate",selected.project,selected.fileScope);
  assert.equal(backup,previous);
  assert.equal(project.fileSync.projectId,selected.project.fileSync.projectId);
  assert.deepEqual(project.pins.map(pin=>pin.name).sort(),["Alt","Andere Fassung"]);
  assert.equal(session.canMigrate(selected.fileScope),false);
  assert.equal(project.layers.filter(layer=>layer.id==="private").length,1);
});

test("historical full files preserve their layer structure and the same confirmed file is copied once",async()=>{
  let project=ground(),writes=0;
  const incoming=ground();
  const tracker=new files.ProjectFileTracking(id,()=>date(3));
  tracker.initialize(project);
  const session=new Session({transfer,tracker,createId:id,getProject:()=>project,flush:async()=>{},
    getStore:()=>({commitFileProject:async()=>{writes++;}}),apply:value=>{project=value;},defaults:model.defaultProject});
  delete incoming.fileSync;
  const legacyDocument={format:"pin2map-new",version:1,project:incoming};
  const parsed=transfer.parseProject(JSON.stringify(legacyDocument));
  assert.equal(parsed.historicalProject,true);
  assert.ok(parsed.project.layers.some(layer=>layer.id==="empty"));
  await session.commit("add",parsed.project,null,"Alte Reise","d".repeat(64));
  assert.equal(project.pins.length,2);
  assert.equal(project.layers.filter(layer=>layer.name.startsWith("Leer")).length,2);
  const repeated=await session.commit("add",parsed.project,null,"Anderer Dateiname","d".repeat(64));
  assert.equal(repeated.changed,false);
  assert.equal(writes,1);
});

test("historical duplicate records preserve one identity and keep differing contents",()=>{
  const base=model.defaultProject();
  const pin={id:"old-id",layerId:"private",name:"Historischer Pin",lat:49,lng:8};
  base.pins=[pin,{...pin},{...pin,name:"Abweichender Bestand"}];
  const migrated=sync.seed(base,id);
  assert.equal(migrated.pins.length,2);
  assert.equal(migrated.pins[0].id,"old-id");
  assert.notEqual(migrated.pins[1].id,"old-id");
  assert.equal(migrated.pins[1].name,"Abweichender Bestand");
  assert.equal(migrated.fileSync.versions[sync.key("pins",migrated.pins[1].id)],sync.epoch);
  assert.equal(asFile(migrated).project.pins.length,2);
});
