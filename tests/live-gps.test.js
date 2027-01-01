"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {LiveGps}=require("../ui/live-gps.js");
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(wakeLock){
 let success,failure,watchId=0;
 const cleared=[],positions=[],follows=[],modes=[],errors=[];
 const geolocation={
  watchPosition(read,error){success=read;failure=error;return ++watchId;},
  clearWatch:id=>cleared.push(id)
 };
 const gps=new LiveGps({geolocation,wakeLock,onMode:mode=>modes.push(mode),
  onPosition:point=>positions.push(point),onFollow:point=>follows.push(point),onError:error=>errors.push(error)});
 return {gps,cleared,positions,follows,modes,errors,callbacks:()=>({success,failure,watchId})};
}
test("a single foreground location watch follows, pauses, and survives overview",()=>{
 const f=fixture(),{gps}=f;
 let point={coords:{latitude:48,longitude:9,accuracy:12}};
 gps.toggle();const {success}=f.callbacks();
 success(point);gps.pause();success(point);
 assert.equal(f.positions.length,2);
 assert.equal(f.follows.length,1);
 gps.toggle();gps.overview(true);success(point);
 assert.equal(f.follows.length,2);
 gps.overview(false);
 assert.equal(f.follows.length,3);
 assert.equal(f.callbacks().watchId,1);
 gps.foreground(false);success(point);
 assert.deepEqual(f.cleared,[1]);
 assert.equal(f.positions.length,3);
 gps.foreground(true);
 f.callbacks().success({coords:{latitude:190,longitude:9}});
 assert.equal(f.positions.length,3);
 f.callbacks().failure({code:1});
 assert.deepEqual(f.modes,["follow","free","follow","off"]);
 assert.equal(f.positions.at(-1),null);
 assert.deepEqual(f.cleared,[1,2]);
 assert.match(f.errors[0],/verweigert/);
});
test("wake lock is acquired singly, released off-screen and requested again",async()=>{
 let requests=0,releaseCount=0,resolve,handler;
 const wakeLock={request:()=>{requests++;return new Promise(done=>{resolve=done;});}};
 const {gps}=fixture(wakeLock);
 const sentinel=()=>({release:async()=>{releaseCount++;},addEventListener:(type,fn)=>{assert.equal(type,"release");handler=fn;}});
 gps.toggle();gps.pause();gps.foreground(false);gps.foreground(true);
 assert.equal(requests,1);
 resolve(sentinel());await flush();
 assert.equal(releaseCount,1);
 assert.equal(requests,2);
 resolve(sentinel());await flush();
 handler();
 assert.equal(gps.lock,null);
 gps.foreground(false);gps.foreground(true);
 assert.equal(requests,3);
 resolve(sentinel());await flush();
 gps.toggle();gps.toggle();gps.toggle();
 assert.equal(requests,3);
 await flush();
 assert.equal(requests,4);
 assert.equal(releaseCount,2);
});
test("wake lock refusal leaves location tracking usable",async()=>{
 const f=fixture({request:async()=>{throw new Error("denied");}});
 f.gps.toggle();await flush();
 f.callbacks().success({coords:{latitude:48,longitude:9}});
 assert.equal(f.follows.length,1);
 assert.equal(f.gps.mode,"follow");
});
test("resuming following restores the zoom saved at the first pause of each cycle",()=>{
 let zoom=14,fix;
 const camera=[];
 const gps=new LiveGps({geolocation:{watchPosition:success=>{fix=success;return 0;},clearWatch(){}},
  getZoom:()=>zoom,onMode(){},onPosition(){},onError(){},onFollow:(point,restore)=>camera.push([point.lat,restore])});
 const receive=lat=>fix({coords:{latitude:lat,longitude:9,accuracy:10}});
 gps.toggle();receive(48);
 gps.pause();
 zoom=9;gps.pause();
 zoom=17;receive(49);gps.toggle();
 receive(50);
 assert.deepEqual(camera,[[48,undefined],[49,14],[50,undefined]]);
 zoom=16;gps.pause();zoom=10;gps.toggle();
 assert.deepEqual(camera.at(-1),[50,16]);
 gps.toggle();gps.toggle();receive(51);
 assert.deepEqual(camera.at(-1),[51,undefined]);
});
test("pilot and prior GPS share a lock without a simulation watch or late leaks",async()=>{
 let requests=0,releases=0,resolve;
 const f=fixture({request:type=>{
  assert.equal(type,"screen");requests++;
  return new Promise(done=>{resolve=()=>done({release:async()=>{releases++;},addEventListener(){}});});
 }});
 const {gps}=f;
 gps.pilotScreen(true);gps.pilotScreen(false);
 resolve();await flush();
 assert.deepEqual([requests,releases,f.callbacks().watchId],[1,1,0]);
 gps.toggle();resolve();await flush();
 gps.pilotScreen(true);gps.pause();gps.pilotScreen(false);
 assert.deepEqual([requests,releases,f.callbacks().watchId],[2,1,1]);
 gps.setMode("off");await flush();
 assert.equal(releases,2);
});
test("unexpected screen release recovers once, repeated OS revocation does not loop",async()=>{
 let count=0,current;
 const {gps}=fixture({request:async()=>{
  count++;
  current=new EventTarget();
  current.release=async()=>current.dispatchEvent(new Event("release"));
  return current;
 }});
 gps.pilotScreen(true);await flush();
 await current.release();await flush();assert.equal(count,2);
 await current.release();await flush();assert.equal(count,2);
 gps.foreground(false);gps.foreground(true);await flush();assert.equal(count,3);
 gps.pilotScreen(false);await flush();assert.equal(count,3);
 assert.equal(gps.lock,null);
});
