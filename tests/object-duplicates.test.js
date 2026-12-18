"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {matches}=require("../domain/object-duplicates.js");

test("pin matches include the five metre boundary and hidden layers",()=>{
  const north=5/(6371000*Math.PI/180);
  const hidden={id:"near",layerId:"hidden",lat:north,lng:0};
  const far={id:"outside",layerId:"hidden",lat:north*1.001,lng:0};
  const project={pins:[far,hidden],layers:[{id:"hidden",visible:false}]};
  const found=matches(project,{kind:"point",point:{lat:0,lng:0}});
  assert.equal(found.length,1);
  assert.equal(found[0].object,hidden);
  assert.ok(Math.abs(found[0].meters-5)<1e-8);
});

test("polygon matching tolerates winding and ring origin while rejecting mere overlap",()=>{
  const a=[8,48],b=[9,48],c=[9,49],d=[8,49];
  const base={type:"Polygon",coordinates:[[a,b,c,d,a]]};
  const other={type:"Polygon",coordinates:[[[8.9,48.9],[9.1,48.9],[9,49.1],[8.9,48.9]]]};
  const area={id:"area",kind:"area",geometry:base};
  const project={areas:[area,{id:"overlap",kind:"area",geometry:other},{id:"lake",kind:"lake",geometry:base}]};
  const candidate={kind:"area",geojson:{type:"MultiPolygon",coordinates:[[[c,b,a,d,c]]]}};
  assert.deepEqual(matches(project,candidate).map(hit=>hit.object.id),["area"]);
  assert.deepEqual(matches(project,{...candidate,featureKind:"lake"}).map(hit=>hit.object.id),["lake"]);
});

test("river matching accepts precise identity or reverse traversal and rejects shared tributary sections",()=>{
  const main=[[48,8],[48.1,8.1],[48.2,8.2]];
  const lower=[[48.2,8.2],[48.3,8.3]];
  const legacy={id:"legacy",chains:[main,lower]};
  const identified={id:"known",chains:[lower],osmType:"relation",osmId:"20"};
  const tributary={id:"different",chains:[main.slice(0,2)]};
  const river={kind:"river",osmType:"relation",osmId:20,chains:[lower.slice().reverse(),main.slice().reverse()]};
  assert.deepEqual(matches({rivers:[legacy,identified,tributary]},river).map(hit=>hit.object.id),
    ["legacy","known"]);
  assert.deepEqual(matches({rivers:[identified]},{...river,osmId:21,chains:[lower]}),[]);
});
