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

test("only fully enclosed same-layer areas receive contrasting outlines",()=>{
  const geometry=require("../domain/area-geometry.js");
  const ring=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]];
  const area=(id,coordinates,layerId="a")=>({id,layerId,geometry:{type:"Polygon",coordinates}});
  const outer=area("outer",[ring(0,0,20,20),ring(12,12,4,4)]);
  const inside=area("inside",[ring(2,2,6,6)]);
  const alsoInside=area("alsoInside",[ring(6,6,4,4)]);
  const crossesOuter=area("crossesOuter",[ring(17,17,5,5)]);
  const crossesHole=area("crossesHole",[ring(10,11,7,5)]);
  const wrapsHole=area("wrapsHole",[ring(11,11,6,6)]);
  const differentLayer=area("differentLayer",[ring(1,1,1,1)],"b");
  assert.deepEqual([...geometry.enclosedAreaIds([
    outer,inside,alsoInside,crossesOuter,crossesHole,wrapsHole,differentLayer
  ])],["inside","alsoInside"]);
});
