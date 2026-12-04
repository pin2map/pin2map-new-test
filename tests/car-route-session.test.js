"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {ActiveCarRoute}=require("../domain/active-car-route.js");
const {CarRouteSession}=require("../application/car-route-session.js");
const {routeUrl}=require("../application/apple-maps-links.js");

test("Car route DOM/map modules expose actual constructors through the same APIs used by app.js",()=>{
 const app=require("node:fs").readFileSync(require("node:path").join(__dirname,"..","app.js"),"utf8");
 const map=require("../ui/car-route-map-view.js");
 const panel=require("../ui/car-route-panel.js");
 assert.equal(typeof map.CarRouteMapView,"function");
 assert.equal(typeof panel.CarRoutePanel,"function");
 assert.match(app,/new window\.Pin2MapCarRouteMapView\.CarRouteMapView\(/);
 assert.match(app,/new window\.Pin2MapCarRoutePanel\.CarRoutePanel\(/);
});
test("Auto: start, goal and exactly visited pin waypoints; same pin roundtrip allowed",()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");assert.equal(plan.ready(),false);
 plan.setEndpoint("target","a");assert.equal(plan.ready(),true);
 assert.deepEqual(plan.ids(),["a","a"]);
 assert.equal(plan.addWaypoint("a"),false);
 plan.setEndpoint("target","c");
 assert.equal(plan.addWaypoint("b"),true);assert.equal(plan.addWaypoint("b"),false);
 assert.deepEqual(plan.ids(),["a","b","c"]);
 plan.reverse();assert.deepEqual(plan.ids(),["c","b","a"]);
 plan.setOptions({profile:"country",avoidTolls:true});
 assert.equal(plan.snapshot().avoidTolls,true);
 assert.throws(()=>plan.setOptions({profile:"scenic"}),/noch nicht kombinierbar/);
 plan.reset();assert.equal(plan.ready(),false);
});
test("Auto: multi visible pins and fixed order; controls never create fictional pins",()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");plan.setEndpoint("target","z");
 assert.equal(plan.addVisible(["a","c","b","b","z"]),2);
 assert.deepEqual(plan.ids(),["a","c","b","z"]);
 assert.equal(plan.removeWaypoint("c"),true);
 assert.deepEqual(plan.ids(),["a","b","z"]);
});
test("ALL toggles exactly the selected hard pins on and back off, without map or route-provider access",()=>{
 const plan=new ActiveCarRoute();plan.setEndpoint("start","a");plan.setEndpoint("target","z");
 const session=new CarRouteSession({plan,getPin:id=>({id,lat:50,lng:10}),
  calculate:async()=>({geometry:{type:"LineString",coordinates:[[10,50],[11,51]]},distanceMeters:100,durationSeconds:50}),
  onChange:()=>{},onError:()=>{}});
 assert.deepEqual(session.toggleVisible(["a","b","c","z"]),{active:true,count:2});
 assert.deepEqual(session.snapshot().waypointIds,["b","c"]);
 assert.equal(session.snapshot().allVisibleActive,true);
 assert.deepEqual(session.toggleVisible([]),{active:false,count:0});
 assert.deepEqual(session.snapshot().waypointIds,[]);
 assert.equal(session.snapshot().allVisibleActive,false);
 session.clear();
 assert.equal(session.snapshot().ready,false);
});
test("Auto: sequential legs keep original distance and time, route colors may vary",async()=>{
 const pin=id=>({id,lat:50,lng:10,name:id});
 const plan=new ActiveCarRoute();const published=[],calls=[];
 const session=new CarRouteSession({plan,getPin:pin,
  calculate:async ({waypoints})=>{calls.push(waypoints.map(p=>p.id));
   return {geometry:{type:"LineString",coordinates:[[10,50],[11,51]]},distanceMeters:1000,durationSeconds:300};},
  onChange:state=>published.push(state),onError:error=>assert.fail(error)});
 plan.setEndpoint("start","a");plan.setEndpoint("target","c");plan.addWaypoint("b");
 await session.recalculate();
 assert.deepEqual(calls,[["a","b"],["b","c"]]);
 const view=session.snapshot();assert.equal(view.distanceMeters,2000);
 assert.equal(view.durationSeconds,600);assert.deepEqual(view.legs.map(x=>x.fromId),["a","b"]);
 assert.equal(view.loading,false);assert.equal(published.at(-1).ready,true);
});
test("Auto: older async response cannot replace newer itinerary",async()=>{
 const plan=new ActiveCarRoute();plan.setEndpoint("start","a");plan.setEndpoint("target","b");
 let resolveOne;const pending=new Promise(resolve=>{resolveOne=resolve;});
 const snapshots=[];
 let n=0;const session=new CarRouteSession({plan,getPin:id=>({id,lat:50,lng:10}),
  calculate:()=>++n===1?pending:Promise.resolve({geometry:{type:"LineString",coordinates:[[10,50],[11,51]]},distanceMeters:300,durationSeconds:60}),
  onChange:s=>snapshots.push(s),onError:err=>assert.fail(err)});
 const first=session.recalculate();const second=session.recalculate();
 await second;resolveOne({geometry:{type:"LineString",coordinates:[[10,50],[11,51]]},distanceMeters:999,durationSeconds:999});await first;
 assert.equal(session.snapshot().distanceMeters,300);
 assert.equal(session.snapshot().durationSeconds,60);
});
test("Apple route URL sends valid start/target, no hidden waypoint loss",()=>{
 const url=routeUrl({lat:53.1,lng:12.2},{lat:48.8,lng:9.2});
 const q=new URL(url);assert.equal(q.searchParams.get("saddr"),"53.100000,12.200000");
 assert.equal(q.searchParams.get("daddr"),"48.800000,9.200000");
 assert.equal(q.searchParams.get("dirflg"),"d");
});

test("Pin route buttons toggle each role independently including roundtrip and ALL",()=>{
 const plan=new ActiveCarRoute(),session=new CarRouteSession({plan,getPin:id=>({id,lat:50,lng:10}),calculate:async()=>({distanceMeters:1,durationSeconds:1}),onChange:()=>{},onError:err=>assert.fail(err)});
 session.endpoint("start","a");session.endpoint("start","a");assert.equal(plan.startId,null);
 session.endpoint("start","a");session.endpoint("target","a");session.endpoint("target","a");assert.equal(plan.startId,"a");assert.equal(plan.targetId,null);
 session.waypoint("b");session.waypoint("c");session.waypoint("b");assert.deepEqual(plan.waypointIds,["c"]);
 session.endpoint("target","z");session.toggleVisible(["b"]);assert.equal(session.snapshot().allVisibleActive,true);session.waypoint("b");assert.equal(session.snapshot().allVisibleActive,false);
 session.endpoint("start","a");assert.equal(plan.startId,null);assert.equal(plan.targetId,"z");assert.equal(session.snapshot().ready,false);assert.deepEqual(session.snapshot().legs,[]);session.clear();
});

test("OPT changes the visit sequence and FIX restores insertion order with fixed endpoints",()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");plan.setEndpoint("target","z");
 plan.addVisible(["c","b"]);
 const longitudes={a:0,b:1,c:2,z:3};
 const session=new CarRouteSession({plan,getPin:id=>({id,lat:0,lng:longitudes[id]}),
  calculate:async()=>({distanceMeters:1,durationSeconds:1}),onChange:()=>{},onError:assert.fail});
 session.setOrder("optimal");
 assert.deepEqual(session.snapshot().ids,["a","b","c","z"]);
 session.setOrder("fixed");
 assert.deepEqual(session.snapshot().ids,["a","c","b","z"]);
});

test("elapsed marks use section durations and a changed time profile does not recalculate the route",async()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");plan.setEndpoint("target","z");
 const geometry={type:"LineString",coordinates:[[0,0],[1,0],[3,0]]};
 let calls=0;
 const session=new CarRouteSession({plan,getPin:id=>({id,lat:0,lng:0}),
  calculate:async()=>{calls++;return {geometry,distanceMeters:1000,durationSeconds:3600,
   timeSections:[{coordinates:[[0,0],[1,0]],seconds:1800},{coordinates:[[1,0],[3,0]],seconds:1800}]};},
  onChange:()=>{},onError:assert.fail});
 await session.recalculate();
 assert.deepEqual(session.snapshot().timeMarkers,[{lat:0,lng:1,hour:null},{lat:0,lng:3,hour:1}]);
 session.setTimeProfile("quick");
 assert.equal(session.snapshot().durationSeconds,3420);
 assert.equal(session.snapshot().timeMarkers.length,1);
 assert.equal(session.snapshot().legs[0].geometry,geometry);
 assert.equal(calls,1);
});

test("route fit selects a continuous map area clear of visible controls",()=>{
 const {freeRouteRect}=require("../ui/car-route-map-view.js");
 // DOMRect edge properties can be inherited rather than enumerable.
 const map=Object.create({left:0,top:0,right:390,bottom:844});
 const search={left:60,top:0,right:330,bottom:57};
 const panel={left:11,top:536,right:379,bottom:826};
 const open=freeRouteRect(map,[search,panel],100,200);
 const closed=freeRouteRect(map,[search],100,200);
 assert.deepEqual(open,{left:0,top:57,right:390,bottom:536});
 assert.deepEqual(closed,{left:0,top:57,right:390,bottom:844});
});

test("route fit keeps a centered corridor when fixed controls occupy one side",()=>{
 const {freeRouteRect}=require("../ui/car-route-map-view.js");
 const map={left:0,top:0,right:400,bottom:600};
 const control={left:0,top:0,right:60,bottom:600};
 assert.deepEqual(freeRouteRect(map,[control],100,200),{left:60,top:0,right:340,bottom:600});
});

test("direction flags can select an acceptable corridor without adding an itinerary leg",async()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");plan.setEndpoint("target","z");
 const pins={a:{lat:48,lng:9},z:{lat:49,lng:10}};
 const flag={lat:48.5,lng:9.8,radiusMeters:6000};
 const coords=[[9,48],[10,49]];
 const route=(coordinates,durationSeconds,distanceMeters)=>({
  geometry:{type:"LineString",coordinates},durationSeconds,distanceMeters
 });
 const baseline=route(coords,5400,140000);
 const calls=[];
 const session=new CarRouteSession({plan,getPin:id=>pins[id],getGuides:()=>[flag],
  calculate:async request=>{
   calls.push(request);
   if(!request.shapePoints)return baseline;
   const via=request.shapePoints.map(point=>[point.lng,point.lat]);
   return route([coords[0],...via,coords[1]],6000,150000);
  },onChange:()=>{},onError:assert.fail,onGuideWarning:assert.fail});
 await session.recalculate();
 assert.equal(calls.length,5);
 assert.deepEqual(calls.map(call=>call.waypoints),Array(5).fill([pins.a,pins.z]));
 assert.ok(calls.slice(1).every(call=>call.shapePoints.length===2));
 assert.notDeepEqual(calls[1].shapePoints,calls[2].shapePoints);
 const result=session.snapshot();
 assert.deepEqual(result.ids,["a","z"]);
 assert.equal(result.legs.length,1);
 assert.equal(result.legs[0].durationSeconds,6000);
});

test("wide flags need no reroute and a flag that requires too much detour preserves the baseline",()=>{
 const {assignGuides,candidates,selectLeg}=require("../domain/route-guide-corridor.js");
 const route=(coordinates,durationSeconds)=>({geometry:{coordinates},durationSeconds,distanceMeters:100000});
 const baseline=route([[9,48],[10,48]],3600);
 const flag={lat:48.10,lng:9.5,radiusMeters:15000};
 assert.deepEqual(candidates(assignGuides([baseline],[flag])[0]),[]);
 flag.radiusMeters=4000;
 const assigned=assignGuides([baseline],[flag])[0];
 assert.equal(candidates(assigned).length,2);
 const nearby=route([[9,48],[9.5,48.09],[10,48]],3800);
 const excessive=route(nearby.geometry.coordinates,20000);
 assert.equal(selectLeg(baseline,[excessive],assigned),baseline);
 assert.equal(selectLeg(baseline,[excessive,nearby],assigned),nearby);
});

test("removing a flag or an older route calculation cannot replace the current baseline",async()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");plan.setEndpoint("target","z");
 let flags=[{lat:48.5,lng:9.8,radiusMeters:6000}],finishProbe,beginProbe;
 const pending=new Promise(resolve=>{finishProbe=resolve;});
 const begun=new Promise(resolve=>{beginProbe=resolve;});
 const pins={a:{lat:48,lng:9},z:{lat:49,lng:10}};
 const geometry={coordinates:[[9,48],[10,49]]};
 const baseline={geometry,durationSeconds:5400,distanceMeters:140000};
 const session=new CarRouteSession({plan,getPin:id=>pins[id],getGuides:()=>flags,
  calculate:request=>{if(!request.shapePoints)return Promise.resolve(baseline);beginProbe();return pending;},
  onChange:()=>{},onError:assert.fail});
 const old=session.recalculate();
 await begun;
 flags=[];
 await session.recalculate();
 finishProbe({...baseline,durationSeconds:6000,geometry:{coordinates:[[9,48],[9.8,48.5],[10,49]]}});
 await old;
 assert.equal(session.snapshot().legs[0].geometry,geometry);
});

test("ferries form their own stages and restart the driving clock after each crossing",async()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");plan.setEndpoint("target","z");
 const stages=[false,true,false,true,false];
 const coords=Array.from({length:6},(_,i)=>[9+i/10,48]);
 const sessions=[];
 const session=new CarRouteSession({plan,getPin:id=>({id,lat:48,lng:id==="a"?9:9.5}),
  calculate:async()=>({geometry:{type:"LineString",coordinates:coords},distanceMeters:50000,
   durationSeconds:12600,timeSections:stages.map((ferry,i)=>({ferry,seconds:ferry?900:3600,
    distanceMeters:10000,coordinates:coords.slice(i,i+2)}))}),
  onChange:snapshot=>sessions.push(snapshot),onError:assert.fail});
 await session.recalculate();
 const {legs,timeMarkers}=sessions.at(-1);
 assert.deepEqual(legs.map(leg=>leg.ferry),stages);
 assert.deepEqual(legs.map(leg=>leg.durationSeconds),[3600,900,3600,900,3600]);
 assert.deepEqual(timeMarkers.map(marker=>marker.hour),[null,1,null,1,null,1]);
 assert.equal(legs[0].fromId,"a");
 assert.equal(legs[4].toId,"z");
 assert.deepEqual(legs.map(leg=>leg.geometry.coordinates),stages.map((_,i)=>coords.slice(i,i+2)));
 session.setTimeProfile("slow");
 assert.deepEqual(session.snapshot().legs.map(leg=>leg.durationSeconds),[4680,900,4680,900,4680]);
});

test("a partial approach outside the white flag corridor keeps the baseline",()=>{
 const {assignGuides,selectLeg}=require("../domain/route-guide-corridor.js");
 const baseline={mode:"bicycle",multiLaneMeters:0,geometry:{coordinates:[[9,48],[10,48]]},
  durationSeconds:3600,distanceMeters:80000};
 const closer={...baseline,geometry:{coordinates:[[9,48],[9.5,48.22],[10,48]]},
  durationSeconds:5600,distanceMeters:120000};
 const guides=assignGuides([baseline],[{lat:48.30,lng:9.5,radiusMeters:4000}])[0];
 assert.equal(selectLeg(baseline,[closer],guides),baseline);
 assert.equal(selectLeg(baseline,[{...closer,multiLaneMeters:300}],guides),baseline);
});

test("ferry with its own time marks resets the road clock on either side",()=>{
 const {timeMarkers}=require("../domain/active-car-route.js");
 const leg=(from,to,durationSeconds,ferry=false)=>({
  geometry:{coordinates:[[from,48],[to,48]]},durationSeconds,ferry
 });
 const marks=timeMarkers([leg(0,1,2400),leg(1,4,5400,true),leg(4,5,1800)]);
 assert.deepEqual(marks.map(mark=>mark.hour),[null,null,1,null,null]);
 assert.deepEqual(marks.map(mark=>mark.lng),[.75,2,3,4,5]);
});

test("moving any route pin recalculates with current coordinates and preserves route roles",async()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");plan.setEndpoint("target","z");plan.addWaypoint("w");
 const pins={a:{lat:48,lng:9},w:{lat:48,lng:9.5},z:{lat:48,lng:10},other:{lat:48,lng:11}};
 const requests=[];
 const session=new CarRouteSession({plan,getPin:id=>pins[id],onChange:()=>{},onError:assert.fail,
  calculate:async({waypoints})=>{
   const coordinates=waypoints.map(({lng,lat})=>[lng,lat]);requests.push(coordinates);
   return {geometry:{coordinates},distanceMeters:1000,durationSeconds:60};
  }});
 await session.recalculate();
 for(const id of ["w","a","z"]){
  pins[id]={...pins[id],lat:49};
  await session.pinMoved(id);
  assert.equal(session.snapshot().legs.length,2);
  assert.deepEqual(session.snapshot().ids,["a","w","z"]);
  assert.deepEqual(requests.slice(-2),[["a","w"],["w","z"]].map(ids=>ids.map(id=>[pins[id].lng,pins[id].lat])));
 }
 await session.pinMoved("other");
 assert.equal(requests.length,8);
});

test("alternatives retain hard stops and selection changes the displayed itinerary",async()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");plan.setEndpoint("target","z");plan.addWaypoint("w");
 const pins={a:{lat:48,lng:9},w:{lat:48,lng:9.5},z:{lat:48,lng:10}};
 const session=new CarRouteSession({plan,getPin:id=>pins[id],onChange:()=>{},onError:assert.fail,
  calculate:async({mode,waypoints})=>{
   const points=waypoints.map(({lng,lat})=>[lng,lat]);
   const primary={mode,geometry:{coordinates:points},distanceMeters:1000,durationSeconds:60,ascentMeters:5};
   return {...primary,alternatives:[{...primary,geometry:{coordinates:[points[0],[9.25,49],points[1]]},ascentMeters:15,
    durationSeconds:80}]};
  }});
 session.mode="bicycle";
 await session.recalculate();
 assert.equal(session.snapshot().variants.length,3);
 assert.equal(session.snapshot().variants[1].ascentMeters,20);
 session.selectVariant(1);
 const snapshot=session.snapshot();
 assert.deepEqual(snapshot.legs.map(({fromId,toId})=>[fromId,toId]),[["a","w"],["w","z"]]);
 assert.equal(snapshot.durationSeconds,140);
 assert.equal(snapshot.ascentMeters,20);
});

test("active-travel cache reuses matching legs and invalidates a moved pin's coordinates",async()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");plan.setEndpoint("target","z");plan.addWaypoint("w");
 const pins={a:{lat:48,lng:9},w:{lat:48,lng:9.5},z:{lat:48,lng:10}};
 const requests=[];
 const session=new CarRouteSession({plan,getPin:id=>pins[id],onChange:()=>{},onError:assert.fail,
  calculate:async({waypoints})=>{
   const coordinates=waypoints.map(({lng,lat})=>[lng,lat]);
   requests.push(coordinates);
   return {geometry:{coordinates},distanceMeters:1000,durationSeconds:60};
  }});
 session.mode="bicycle";
 await session.recalculate();
 await session.recalculate();
 assert.equal(requests.length,2);
 pins.z={lat:49,lng:10};
 await session.pinMoved("z");
 assert.equal(requests.length,3);
 assert.deepEqual(requests.at(-1),[[9.5,48],[10,49]]);
});

test("deleting a waypoint recalculates the remaining route and deleting an endpoint allows a replacement",async()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");plan.setEndpoint("target","c");plan.addWaypoint("b");
 const pins=new Map(["a","b","c","d"].map((id,index)=>[id,{id,lat:48+index,lng:9}]));
 const requested=[];
 const session=new CarRouteSession({plan,getPin:id=>pins.get(id),onChange:()=>{},onError:assert.fail,
  calculate:async({waypoints})=>{
   requested.push(waypoints.map(pin=>pin.id));
   return {geometry:{type:"LineString",coordinates:waypoints.map(pin=>[pin.lng,pin.lat])},
    durationSeconds:60,distanceMeters:100};
  }});
 await session.recalculate();
 pins.delete("b");await session.pinsChanged();
 assert.deepEqual(requested,[["a","b"],["b","c"],["a","c"]]);
 assert.deepEqual(plan.ids(),["a","c"]);
 pins.delete("a");await session.pinsChanged();
 assert.equal(plan.startId,null);
 assert.equal(plan.targetId,"c");
 plan.setEndpoint("start","d");await session.recalculate();
 assert.deepEqual(requested.at(-1),["d","c"]);
});

test("successive transit continuations keep only the current before/after comparison",async()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");plan.setEndpoint("target","b");
 const journeys=["base","first","second"].map((name,i)=>({
  name,start:0,end:(i+1)*60000,legs:[{index:0,durationSeconds:i+1,distanceMeters:100}]
 }));
 const session=new CarRouteSession({plan,getPin:id=>({id,lat:50,lng:10}),calculate:async()=>{},
  onChange:()=>{},onError:assert.fail,transitSearch:{
   continueJourney:async original=>({branch:0,journey:journeys[journeys.indexOf(original)+1]})
  }});
 session.mode="transit";
 session.transitJourneys=[journeys[0]];
 await session.continueTransit(0,{delay:20});
 assert.equal(session.snapshot().transit.active,journeys[1]);
 session.compareTransit("original");
 assert.equal(session.snapshot().transit.active,journeys[0]);
 session.compareTransit("alternative");
 await session.continueTransit(0,{delay:30});
 assert.deepEqual(session.snapshot().transit.comparison,
  {branch:0,original:journeys[1],alternative:journeys[2],active:"alternative"});
 session.compareTransit("original");
 assert.equal(session.snapshot().transit.active,journeys[1]);
 session.clear();
 assert.equal(session.snapshot().transit,null);
});

test("route views restore the last profile and selection and keep flag scopes distinct",async()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");plan.setEndpoint("target","b");
 const pins={a:{lat:48,lng:9},b:{lat:49,lng:10}};
 const requests=[];
 const session=new CarRouteSession({plan,getPin:id=>pins[id],onChange:()=>{},onError:assert.fail,
  calculate:async request=>{
   requests.push([request.mode,request.profile,request.activeProfile]);
   const leg={geometry:{coordinates:[[9,48],[10,49]]},durationSeconds:120,distanceMeters:200};
   return {...leg,alternatives:[{...leg,geometry:{coordinates:[[9,48],[9.5,48.1],[10,49]]}}]};
  }});
 await session.recalculate();
 const firstCar=session.guideKey();
 await session.options({profile:"country"});
 const country=session.guideKey();
 assert.notEqual(firstCar,country);
 await session.setMode("bicycle");
 await session.setActiveProfile("gravel");
 const choiceA=session.guideKey();
 session.selectVariant(1);
 const choiceB=session.guideKey();
 assert.notEqual(choiceA,choiceB);
 const originalRequests=requests.length;
 await session.setMode("car");
 assert.equal(session.guideKey(),country);
 await session.options({profile:"fast"});
 assert.equal(session.guideKey(),firstCar);
 await session.setMode("bicycle");
 assert.equal(session.guideKey(),choiceB);
 const saved=session.exportSet();
 session.clear();
 await session.restoreSet(saved);
 assert.equal(session.guideKey(),choiceB);
 assert.equal(session.snapshot().legs.length,1);
 assert.equal(requests.length,originalRequests);
});

test("precise flags are required route endpoints in car, bicycle and pedestrian modes",async()=>{
 for(const mode of ["car","bicycle","pedestrian"]){
  const plan=new ActiveCarRoute();
  plan.setEndpoint("start","a");plan.setEndpoint("target","b");
  const pins={a:{lat:48,lng:9},b:{lat:48,lng:9.01}};
  const flag={id:"flag",lat:48.001,lng:9.005,radiusMeters:350,precise:true};
  const requests=[],errors=[];
  let badConnection=false;
  const session=new CarRouteSession({plan,getPin:id=>pins[id],onChange:()=>{},onError:error=>errors.push(error),
   getGuides:()=>[flag],calculate:async({waypoints,shapePoints})=>{
    requests.push({waypoints,shapePoints});
    return {durationSeconds:90,distanceMeters:1000,geometry:{type:"LineString",
     coordinates:waypoints.map(point=>[point.lng,point.lat+(badConnection&&point===flag?.001:0)])}};
   }});
  session.mode=mode;
  await session.recalculate();
  assert.deepEqual(requests.map(x=>x.waypoints),[[pins.a,pins.b],[pins.a,flag],[flag,pins.b]]);
  assert.ok(requests.every(request=>request.shapePoints===undefined));
  const [leg]=session.snapshot().legs;
  assert.equal(session.snapshot().legs.length,1);
  assert.deepEqual(leg.geometry.coordinates,[[9,48],[flag.lng,flag.lat],[9.01,48]]);
  assert.equal(leg.fromId,"a");
  assert.equal(leg.toId,"b");
  assert.equal(leg.durationSeconds,180);
  assert.deepEqual(session.plan.ids(),["a","b"]);
  badConnection=true;
  session.routeCache.clear();
  await session.guidesChanged();
  assert.equal(session.snapshot().failed,true);
  assert.deepEqual(session.snapshot().legs,[]);
  assert.match(errors[0],/verpflichtende Richtungsflagge/);
 }
});

test("putting a white flag on the actively selected route keeps the route and sends no requests",async()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");plan.setEndpoint("target","b");
 const pins={a:{lat:48,lng:9},b:{lat:48,lng:9.02}};
 let flags=[],requests=0;
 const geometry=coordinates=>({type:"LineString",coordinates});
 const baseline={durationSeconds:90,distanceMeters:1500,geometry:geometry([[9,48],[9.02,48]])};
 const alternative={durationSeconds:150,distanceMeters:2000,geometry:geometry([[9,48],[9.01,48.01],[9.02,48]])};
 const session=new CarRouteSession({plan,getPin:id=>pins[id],getGuides:()=>flags,onChange:()=>{},onError:assert.fail,
  calculate:async()=>{requests++;return {...baseline,alternatives:[alternative]};}});
 await session.setMode("bicycle");
 session.selectVariant(1);
 const flag={lat:48.01,lng:9.01,radiusMeters:350};
 flags=[flag];
 await session.guidesChanged({added:flag});
 assert.equal(requests,1);
 assert.equal(session.snapshot().selectedVariant,1);
 assert.equal(session.snapshot().legs[0].geometry,alternative.geometry);
});

test("white direction flags reject a new loop back to a junction but allow a through route",()=>{
 const {assignGuides,selectLeg}=require("../domain/route-guide-corridor.js");
 const a=[9,48],junction=[9.01,48],b=[9.02,48],near=[9.01,48.006];
 const make=coordinates=>({geometry:{coordinates},durationSeconds:120,distanceMeters:2000});
 const baseline=make([a,junction,b]);
 const flag={lat:near[1],lng:near[0],radiusMeters:350};
 const [guides]=assignGuides([baseline],[flag]);
 const loop=make([a,junction,near,[9.013,48.012],junction,b]);
 const through=make([a,near,b]);
 assert.equal(selectLeg(baseline,[loop],guides),baseline);
 assert.equal(selectLeg(baseline,[loop,through],guides),through);
});

test("white flag searches a different heading when the first pair of probes misses",async()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");plan.setEndpoint("target","b");
 const pins={a:{lat:48,lng:9},b:{lat:48,lng:9.4}};
 const flag={lat:48.035,lng:9.2,radiusMeters:8500};
 const requests=[];
 const route=(coordinates,durationSeconds)=>({geometry:{type:"LineString",coordinates},durationSeconds,distanceMeters:30000});
 const ends=[[9,48],[9.4,48]];
 const session=new CarRouteSession({plan,getPin:id=>pins[id],getGuides:()=>[flag],
  onChange:()=>{},onError:assert.fail,onGuideWarning:assert.fail,calculate:async({shapePoints})=>{
   if(!shapePoints)return route(ends,1200);
   requests.push(shapePoints);
   if(requests.length<=2)return route(ends,1200);
   return route([ends[0],...shapePoints.map(point=>[point.lng,point.lat]),ends[1]],1300);
  }});
 await session.recalculate();
 assert.equal(requests.length,6);
 assert.ok(requests.every(points=>points.length===2));
 assert.equal(session.snapshot().legs[0].durationSeconds,1300);
});

test("a white flag rejects a side road between different junctions on both long and short routes",()=>{
 const {assignGuides,selectLeg}=require("../domain/route-guide-corridor.js");
 const entry=[9.098,48],exit=[9.102,48],flag={lat:48.019,lng:9.1,radiusMeters:2000};
 for(const start of [[9,48],[8,48]]){
  const finish=[9.2,48],near=[flag.lng,flag.lat];
  const route=coordinates=>({geometry:{coordinates},durationSeconds:1500,distanceMeters:25000});
  const baseline=route([start,entry,exit,finish]);
  const [guides]=assignGuides([baseline],[flag],{preferNearby:true});
  const excursion=route([start,entry,near,exit,finish]);
  const through=route([start,[9.06,48.012],near,[9.14,48.012],finish]);
  assert.equal(selectLeg(baseline,[excursion],guides),baseline);
  assert.equal(selectLeg(baseline,[excursion,through],guides),through);
 }
});

test("a regional white flag lets the router bypass local side streets between its approach and exit",async()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");plan.setEndpoint("target","b");
 const start=[9,48],finish=[10,48],pins={a:{lng:start[0],lat:start[1]},b:{lng:finish[0],lat:finish[1]}};
 const flag={lat:48.03,lng:9.5,radiusMeters:8000};
 const approach=[9.44,48.025],exit=[9.56,48.025];
 const baseline=[start,finish];
 const through=[start,approach,[9.5,48.025],exit,finish];
 const sideStreets=[start,approach,[9.48,48.037],[9.5,48.03],[9.52,48.037],exit,finish];
 const route=(coordinates,durationSeconds)=>({geometry:{type:"LineString",coordinates},
  durationSeconds,distanceMeters:75000});
 const session=new CarRouteSession({plan,getPin:id=>pins[id],getGuides:()=>[flag],
  onChange:()=>{},onError:assert.fail,onGuideWarning:assert.fail,calculate:async({shapePoints})=>{
   if(!shapePoints)return route(baseline,3600);
   const [before,after]=shapePoints;
   return before.lng<9.46&&after.lng>9.54?route(through,3630):route(sideStreets,3800);
  }});
 await session.recalculate();
 assert.equal(session.snapshot().legs.length,1);
 assert.deepEqual(session.snapshot().legs[0].geometry.coordinates,through);
});

test("reversing transit starts a fresh search with the same query and active flags",async()=>{
 const plan=new ActiveCarRoute();
 plan.setEndpoint("start","a");
 plan.setEndpoint("target","b");
 plan.setOptions({profile:"country",avoidTolls:true});
 const pins={a:{lat:48,lng:9},b:{lat:49,lng:10}};
 const flags=[{lat:48.2,lng:9.1}];
 const calls=[];
 const session=new CarRouteSession({plan,getPin:id=>pins[id],calculate:assert.fail,
  getGuides:key=>key==="transit:1"?flags:[],onChange(){},onError:assert.fail,
  transitSearch:{search:async request=>{
   calls.push(request);
   return {journeys:[{legs:[],guideCount:0},{legs:[],guideCount:1}],selected:0};
  }}
 });
 await session.setMode("transit");
 const query={time:Date.UTC(2026,10,30,12),arriveBy:true,when:"arrive"};
 session.setTransitQuery(query);
 await session.startTransitSearch();
 session.selectVariant(1);
 await session.reverse();
 assert.equal(calls.length,2);
 assert.deepEqual(calls[1].waypoints,[pins.b,pins.a]);
 assert.deepEqual(calls[1].query,query);
 assert.deepEqual(calls[1].guides,flags);
 assert.equal(session.snapshot().selectedVariant,1);
 assert.equal(plan.profile,"country");
 assert.equal(plan.avoidTolls,true);
});

test("journal snapshot retains route intent and active comparison without runtime state",()=>{
 const plan=new ActiveCarRoute();
 const guide={id:"flag",lat:50,lng:10,precise:true};
 const session=new CarRouteSession({plan,getPin:()=>null,onError:()=>{},onChange:()=>{},
  getGuides:key=>{assert.equal(key,session.guideKey());return [guide];},
  calculate:()=>assert.fail("journal snapshot must not calculate")});
 assert.equal(session.snapshotForJournal(),null);
 plan.setEndpoint("start","a");
 assert.equal(session.snapshotForJournal().plan.targetId,null);
 plan.setEndpoint("target","z");
 plan.addWaypoint("b");
 plan.setOptions({profile:"country",avoidTolls:true});
 session.mode="transit";
 session.selectedVariant=1;
 session.loading=true;
 session.transitQuery={time:1796383200000,arriveBy:true,when:"arrive"};
 session.transitComparison={branch:1,active:"alternative",original:{legs:[]},
  alternative:{legs:[{from:"A",to:"B"}]}};
 const snapshot=session.snapshotForJournal();
 assert.deepEqual(snapshot,{
  plan:{startId:"a",targetId:"z",waypointIds:["b"],order:"fixed",profile:"country",avoidTolls:true},
  mode:"transit",timeProfile:"standard",activeProfiles:{bicycle:"everyday",pedestrian:"normal"},
  selectedVariant:1,allVisibleActive:false,guides:{"transit:1":[guide]},
  transit:{query:session.transitQuery,journey:session.transitComparison.alternative,
   comparison:session.transitComparison}
 });
 session.transitComparison.active="original";
 assert.equal(snapshot.transit.comparison.active,"alternative");
 session.mode="bicycle";
 assert.equal(session.snapshotForJournal().transit,null);
});
