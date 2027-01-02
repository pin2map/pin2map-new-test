"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const vm=require("node:vm"),fs=require("node:fs");
const geo=require("../domain/navigation-geometry.js");

for(const interval of [250,1000]){
 test("Follow advances uniformly between confirmed fixes every "+interval+" ms",()=>{
  let now=0,frame;
  const window={performance:{now:()=>now},Pin2MapNavigationGeometry:geo,
   requestAnimationFrame(fn){frame=fn;return 1;},cancelAnimationFrame(){frame=null;},
   Pin2MapNavigationGuidance:{camera(stage,state,fix){
    return {point:[fix.lat,0],time:fix.time,zoom:16,angle:0};
   }}};
  vm.runInNewContext(fs.readFileSync(require.resolve("../ui/navigation-camera.js"),"utf8"),{window});
  const session={state:{state:"active"},now:()=>now,record:{simulation:interval===250},options:{course:true}};
  const camera=new window.Pin2MapNavigationCamera({session,follow:true,gps:{mode:"follow"}});
  camera.layout=()=>({anchor:.75});
  camera.paint=pose=>{camera.current=pose;};
  const fix=i=>{
   session.lastReliable={lat:i*interval*.02/111195,time:(i-1)*interval};
   camera.update();
  };
  fix(0);
  for(let n=1;n<=3;n++){
   fix(n);
   for(let i=1;i<=5;i++){
    now+=interval/5;
    frame?.(now);
    const meters=camera.current.point[0]*111195;
    assert.ok(Math.abs(meters-now*.02)<.001,now+" ms, "+meters+" m");
   }
  }
  assert.equal(camera.frame,null);
  assert.equal(camera.current.point[0],session.lastReliable.lat);
  // A new header can move the anchor after the last fix, before
  // ResizeObserver's next animation frame. A finishing pan must respect it.
  fix(4);
  camera.layout=()=>({anchor:.8});
  camera.align();
  now+=interval;
  frame(now);
  assert.equal(camera.anchor,.8);
  fix(5);
  session.state.state="paused";
  camera.align();
  assert.equal(camera.current.point[0],session.lastReliable.lat);
  assert.equal(frame,null);
  session.state.state="active";
  now+=interval;
  fix(6);camera.cancel();
  assert.equal(frame,null);
 });
}

test("Follow synchronizes a delayed vector layer without a second jump on matching frames",()=>{
 const window={L:{GridLayer:class{}}};
 vm.runInNewContext(fs.readFileSync(require.resolve("../adapters/map/navigation-bearing.js"),"utf8"),{window});
 let center={lat:48.77,lng:9.18},calls=0;
 const gl={getCenter:()=>center,jumpTo(options){
  calls++;
  center={lat:options.center[1],lng:options.center[0]};
 }};
 const layer={getMaplibreMap:()=>gl};
 const map={eachLayer:fn=>fn(layer),getCenter:()=>({lat:48.76995,lng:9.18005})};
 window.Pin2MapBearing.alignLayers(map);
 assert.deepEqual(center,map.getCenter());
 window.Pin2MapBearing.alignLayers(map);
 assert.equal(calls,1);
});
