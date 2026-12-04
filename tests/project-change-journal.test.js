"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {migrateFavoriteIds,changes}=require("../domain/project-change-journal.js");
const favorites=require("../application/map-favorites.js");

test("migration preserves existing identities and keeps duplicate legacy entries",()=>{
  const original={favorites:[{name:"A"},{id:"existing",name:"B"},{id:"existing",name:"B"}]};
  const ids=["new-a","new-b"];
  const project=migrateFavoriteIds(original,()=>ids.shift());
  assert.deepEqual(project.favorites.map(favorite=>favorite.id),["new-a","existing","new-b"]);
  assert.equal(original.favorites[0].id,undefined);
  assert.deepEqual(migrateFavoriteIds(project,()=>assert.fail("already migrated")),project);
  favorites.replace(project,0,{center:{lat:1,lng:2},zoom:8},[],"2026-12-04","C");
  assert.equal(project.favorites[0].id,"new-a");
});

test("changes carry attachment data, order and deletions while skipping device state",()=>{
  const before={layers:[{id:"private"},{id:"layer-1"}],pins:[{id:"old"}],viewport:{zoom:8}};
  const pin={id:"new",layerId:"private",gpxAttachment:{sourceGpx:"<gpx/>"}};
  const after={...before,layers:[...before.layers].reverse(),pins:[pin],viewport:{zoom:10},geoCache:{secret:"local"}};
  assert.deepEqual(changes(before,after),[
    {collection:"layers",type:"order",ids:["layer-1","private"]},
    {collection:"pins",id:"old",type:"delete"},
    {collection:"pins",id:"new",type:"upsert",value:pin}
  ]);
  assert.deepEqual(changes(before,{...before,viewport:{zoom:11}}),[]);
  assert.throws(()=>changes(before,{pins:[pin,pin]}),/duplicate ID/);
});

test("routing sets and active routing have independent journal identities",()=>{
  const set={id:"saved",layerId:"private"},route={mode:"car",selectedVariant:1};
  assert.deepEqual(changes({}, {routingSets:[set],activeRouting:route}),[
    {collection:"routingSets",id:"saved",type:"upsert",value:set},
    {collection:"activeRouting",id:"active",type:"upsert",value:route}
  ]);
  assert.deepEqual(changes({routingSets:[set],activeRouting:route},{routingSets:[set],activeRouting:null}),
    [{collection:"activeRouting",id:"active",type:"delete"}]);
  assert.deepEqual(changes({activeRouting:null},{}),[]);
});
