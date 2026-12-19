"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const QuickMapRoute=require("../application/quick-map-route.js");
const {ActiveCarRoute}=require("../domain/active-car-route.js");
const {CarRouteSession}=require("../application/car-route-session.js");
const gps={lat:0,lng:0},clicked={lat:48,lng:9};
const pin=(id,meters,createdAt="")=>({id,lat:0,lng:meters*180/(Math.PI*6371000),createdAt});
function setup({pins=[],location=gps,choice={useLocation:true}}={}){
 const events=[];
 const route=new QuickMapRoute({
  locate:async()=>{events.push("locate");return location;},
  listPins:()=>pins,
  chooseTarget:async recent=>{events.push(recent.map(pin=>pin.id));return choice;},
  createMapPin:point=>{events.push(["map",point]);return {id:"start"};},
  createGpsPin:point=>{events.push(["gps",point]);return {id:"newGps"};},
  startFast:(...ids)=>events.push(ids),onError:assert.fail
 });
 return {events,run:options=>route.run(clicked,options)};
}
test("closing the target dialog leaves the pins and route untouched",async()=>{
 const {run,events}=setup({choice:null});
 await run();
 assert.deepEqual(events,["locate",[]]);
});
test("a close, exactly 20 m or nearest of multiple existing pins is reused without duplication",async()=>{
 for(const pins of [[pin("near",10)],[pin("boundary",20)],[pin("beyond",20.001),pin("nearest",4),pin("near",12)]]){
  const {run,events}=setup({pins});
  await run();
  assert.deepEqual(events,["locate",pins.map(pin=>pin.id).reverse(),["map",clicked],["start",pins.length===3?"nearest":pins[0].id]]);
 }
});
test("GPS outside the reuse radius creates a saved GPS target after creating the map pin",async()=>{
 const {run,events}=setup({pins:[pin("outside",20.001)]});
 await run();
 assert.deepEqual(events,["locate",["outside"],["map",clicked],["gps",gps],["start","newGps"]]);
});
test("without GPS targets are sorted newest first and choosing a target creates only the map pin",async()=>{
 const {run,events}=setup({location:null,choice:{pinId:"old"},pins:[
  pin("old",10,"2026-11-29T15:00:00Z"),pin("new",30,"2026-11-30T18:00:00Z")
 ]});
 await run();
 assert.deepEqual(events,["locate",["new","old"],["map",clicked],["start","old"]]);
});
test("fallback cancellation or an empty list never creates a new pin or route",async()=>{
 for(const pins of [[],[pin("existing",5)]]){
  const {run,events}=setup({location:null,pins,choice:null});
  await run();
  assert.deepEqual(events,["locate",pins.map(pin=>pin.id)]);
 }
});
test("a searched pin can be selected even while GPS is available",async()=>{
 const {run,events}=setup({pins:[pin("saved",250)],choice:{pinId:"saved"}});
 await run();
 assert.deepEqual(events,["locate",["saved"],["map",clicked],["start","saved"]]);
});
test("temporary GPS start uses the supplied fix without geolocation and only saves after selection",async()=>{
 const saved=pin("saved",250);
 const selected=setup({pins:[saved],choice:{pinId:saved.id}});
 await selected.run({gpsStart:true});
 assert.deepEqual(selected.events,[["saved"],["gps",clicked],["newGps","saved"]]);
 const canceled=setup({pins:[saved],choice:null});
 await canceled.run({gpsStart:true});
 assert.deepEqual(canceled.events,[["saved"]]);
});
test("automatic routing sends one fast car request from map pin to GPS pin even after another mode",async()=>{
 const requests=[];
 const pins={map:clicked,gps,old:{lat:45,lng:8}};
 const plan=new ActiveCarRoute();
 plan.profile="motorway";plan.avoidTolls=true;plan.setEndpoint("start","old");plan.addWaypoint("old");
 const route=new CarRouteSession({plan,getPin:id=>pins[id],onChange(){},onError:assert.fail,
  calculate:async options=>{requests.push(options);return {distanceMeters:100,durationSeconds:20,
   geometry:{type:"LineString",coordinates:[[9,48],[0,0]]}};}});
 await route.setMode("pedestrian");
 await route.startFast("map","gps");
 assert.equal(requests.length,1);
 assert.equal(requests[0].mode,"car");assert.equal(requests[0].profile,"fast");
 assert.equal(requests[0].avoidTolls,false);
 assert.deepEqual(requests[0].waypoints,[clicked,gps]);
 assert.deepEqual(route.snapshot().waypointIds,[]);
});
