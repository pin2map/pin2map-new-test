"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const geometry=require("../domain/area-geometry.js");
function denseRing(n=13000){
  const ring=[];
  for(let i=0;i<n;i++){
    const t=i*2*Math.PI/n;
    ring.push([10+Math.cos(t),50+Math.sin(t)]);
  }
  ring.push(ring[0].slice());
  return ring;
}
test("predecessor keeps polygons through 12000 coordinate points unchanged",()=>{
  const ring=denseRing(11999),g={type:"Polygon",coordinates:[ring]};
  const result=geometry.prepare(g);
  assert.equal(result.before,12000);
  assert.equal(result.after,12000);
  assert.equal(result.geometry,g);
});
test("predecessor uses adaptive bounded geographic tolerance",()=>{
  assert.equal(geometry.tolerance({type:"Polygon",coordinates:[[[0,0],[1,0],[1,1],[0,0]]]}),0.0002);
  assert.equal(geometry.tolerance({type:"Polygon",coordinates:[[[0,0],[100,0],[100,100],[0,0]]]}),0.0018);
  assert.equal(geometry.tolerance(null),0.0008);
});
test("closed rings preserve closure and are reduced only for large geometries",()=>{
  const g={type:"Polygon",coordinates:[denseRing()]};
  const r=geometry.simplify(g);
  assert.equal(r.before,13001);
  assert.ok(r.after<r.before);
  const ring=r.geometry.coordinates[0];
  assert.deepEqual(ring[0],ring[ring.length-1]);
  assert.ok(ring.length>=4);
});
test("adaptive touch budget uses strict historical thresholds and returns accumulated total",()=>{
  const g={type:"Polygon",coordinates:[denseRing()]};
  const normal=geometry.prepare(g);
  const touch=geometry.prepare(g,{touchDevice:true,existingPoints:180000});
  assert.equal(touch.before,normal.before);
  assert.ok(touch.after<=normal.after);
  assert.equal(touch.totalPoints,180000+touch.after);
});
test("multipolygon holes and geometry collections retain geometry types",()=>{
  const original={type:"GeometryCollection",geometries:[
    {type:"MultiPolygon",coordinates:[[denseRing(),[[0,0],[1,0],[1,1],[0,0]]]]},
    {type:"Point",coordinates:[9,49]}
  ]};
  const r=geometry.simplify(original);
  assert.equal(r.geometry.type,"GeometryCollection");
  assert.equal(r.geometry.geometries[0].type,"MultiPolygon");
  assert.deepEqual(r.geometry.geometries[0].coordinates[0][1],
    original.geometries[0].coordinates[0][1]);
  assert.deepEqual(r.geometry.geometries[1],original.geometries[1]);
});

test("measured lake surface accounts for island holes and multipolygons",()=>{
 const {areaSquareMeters}=require("../domain/area-geometry.js");
 const square=[[0,0],[.01,0],[.01,.01],[0,.01],[0,0]];
 const hole=[[.002,.002],[.004,.002],[.004,.004],[.002,.004],[.002,.002]];
 const total=areaSquareMeters({type:"Polygon",coordinates:[square]});
 assert.ok(Math.abs(total-1236435)<100);
 const withHole=areaSquareMeters({type:"Polygon",coordinates:[square,hole]});
 assert.ok(withHole<total&&withHole>total*.95);
 assert.equal(areaSquareMeters({type:"MultiPolygon",coordinates:[[square],[square,hole]]}),total+withHole);
});

test("nested areas overlap, while an area entirely within a hole does not",()=>{
  const geometry=require("../domain/area-geometry.js");
  const ring=(x,y,n)=>[[x,y],[x+n,y],[x+n,y+n],[x,y+n],[x,y]];
  const area=(id,coordinates)=>({id,geometry:{type:"Polygon",coordinates}});
  assert.deepEqual([...geometry.overlappingAreaIds([
    area("outer",[ring(0,0,20),ring(12,12,4)]),
    area("inside",[ring(2,2,6)]),
    area("inside-hole",[ring(13,13,2)])
  ])],["outer","inside"]);
});

test("white outlines cover both overlapping areas across layers, including partial overlap",()=>{
  const geometry=require("../domain/area-geometry.js");
  const area=(id,x,y,layerId)=>({id,layerId,geometry:{type:"Polygon",coordinates:[
    [[x,y],[x+5,y],[x+5,y+5],[x,y+5],[x,y]]
  ]}});
  const areas=[area("a",0,0,"one"),area("b",4,1,"two"),area("touch",9,1,"two"),area("separate",30,30,"one")];
  assert.deepEqual([...geometry.overlappingAreaIds(areas)],["a","b"]);
});

test("dense disjoint boundaries with overlapping bounds complete within the cold budget",()=>{
  const {densePair}=require("./area-overlap-fixtures.cjs");
  const pair=densePair();
  const start=performance.now();
  assert.deepEqual([...geometry.overlappingAreaIds(pair)],[]);
  const elapsed=performance.now()-start;
  assert.ok(elapsed<1800,`Cold overlap check took ${elapsed.toFixed(1)} ms`);
});

test("indexed overlap distinguishes contact, coincident boundaries and multipolygon components",()=>{
  const area=(id,ring)=>({id,geometry:{type:"Polygon",coordinates:[ring]}});
  const diamond=[[0,1],[1,0],[2,1],[1,2],[0,1]];
  const touching=diamond.map(([x,y])=>[x+1,y+1]);
  assert.deepEqual([...geometry.overlappingAreaIds([area("a",diamond),area("b",touching)])],[]);
  assert.deepEqual([...geometry.overlappingAreaIds([area("a",diamond),area("b",[...diamond].reverse())])],["a","b"]);
  const shifted=touching.map(([x,y])=>[x-.01,y-.01]);
  const multi={id:"multi",geometry:{type:"MultiPolygon",coordinates:[
    [diamond.map(([x,y])=>[x+20,y+20])],[shifted]
  ]}};
  assert.deepEqual([...geometry.overlappingAreaIds([area("a",diamond),multi])],["a","multi"]);
});
