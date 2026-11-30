"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {choose,connections,signature,footMeters}=require("../application/transit-journey-selection.js");
const day=(date,time)=>Date.parse(date+"T"+time+":00+01:00");
function route(date,start,end,riders,walk){
 const startMs=day(date,start),endMs=day(date,end);
 return {start:startMs,end:endMs,legs:[
  {mode:"WALK",start:startMs,end:startMs+60000,distanceMeters:walk},
  ...riders.map(([mode,line,a,b])=>({mode,line,start:day(date,a),end:day(date,b),distanceMeters:0}))
 ]};
}
test("Prag: bus 51 to Hanspaulka outranks longer final walks",()=>{
 const date="2026-11-30";
 const tram=route(date,"09:10","09:49",[["TRAM","26","09:16","09:39"]],1091);
 const bus=route(date,"09:14","09:43",[["SUBWAY","C","09:16","09:17"],["SUBWAY","A","09:21","09:30"],["BUS","51","09:37","09:42"]],735);
 assert.equal(choose([tram,bus])[0],bus);
});
test("Stuttgart: bus 43 to Schottstrasse wins over 1.9 km final walk",()=>{
 const date="2026-11-30";
 const foot=route(date,"07:33","08:14",[["SUBWAY","U1","07:35","07:47"]],1983);
 const bus=route(date,"07:36","08:06",[["SUBWAY","U14","07:38","07:46"],["BUS","43","07:50","08:05"]],296);
 assert.equal(choose([foot,bus])[0],bus);
});
test("Brest: last-mile bus 12 to Berry remains preferred",()=>{
 const date="2026-11-30";
 const old=route(date,"09:15","10:38",[["BUS","20","09:25","09:40"],["BUS","4","09:51","10:30"]],1349);
 const good=route(date,"09:15","10:36",[["BUS","20","09:25","09:40"],["BUS","4","09:51","10:20"],["BUS","12","10:25","10:35"]],951);
 assert.equal(choose([old,good])[0],good);
});
test("Wahlwies: six-minute train interchange retains 23:17 Sunday arrival",()=>{
 const date="2026-12-06";
 const good=route(date,"19:59","23:17",[["SUBWAY","U12","20:03","20:15"],["REGIONAL_RAIL","IC87","20:26","22:26"],["SUBURBAN","S6","22:32","22:41"],["SUBURBAN","S61","22:51","23:01"]],2215);
 const next=route(date,"20:50","00:17",[["SUBWAY","U6","20:54","21:06"],["REGIONAL_RAIL","IC87","21:16","23:34"],["SUBURBAN","S61","23:51","00:01"]],2096);
 // The second arrival is on the next day; use corrected epoch boundaries.
 next.end+=86400000;
 next.legs.at(-1).end+=86400000;
 assert.equal(choose([good,next])[0],good);
 assert.ok(connections(good).some(c=>c.gap===6&&c.warning&&!c.unsafe));
});
test("Hamburg: 22:00 ICE/ECE route retained; 2-minute ICE change excluded",()=>{
 const date="2026-12-04";
 const good=route(date,"15:37","22:00",[["SUBWAY","U12","15:41","15:52"],["REGIONAL_RAIL","ICE 118","16:04","20:14"],["REGIONAL_RAIL","ECE 4","20:27","21:35"],["SUBWAY","U1","21:42","21:50"]],1650);
 const risky=route(date,"15:40","21:45",[["REGIONAL_RAIL","ICE 116","16:00","19:30"],["REGIONAL_RAIL","ICE 70","19:32","21:10"]],900);
 assert.ok(connections(risky).some(c=>c.unsafe));
 assert.deepEqual(choose([risky,good]),[good]);
});
test("through-running services are not transfer risks",()=>{
 const trip={start:0,end:600000,legs:[{mode:"REGIONAL_RAIL",line:"ICE 1",tripId:"a",start:0,end:300000},
  {mode:"REGIONAL_RAIL",line:"ICE 1",tripId:"a",stayOnBoard:true,start:300000,end:600000}]};
 assert.deepEqual(connections(trip),[]);
 assert.deepEqual(choose([trip]),[trip]);
});
test("arrival-by searches prefer later door departure",()=>{
 const date="2026-11-30";
 const early=route(date,"08:00","08:30",[["BUS","10","08:03","08:29"]],0);
 const late=route(date,"08:10","08:40",[["BUS","20","08:13","08:39"]],0);
 assert.equal(choose([early,late],{arriveBy:true})[0],late);
 assert.equal(choose([early,late])[0],early);
});
test("no unsafe options are offered as silent fallback",()=>{
 const unsafe={start:0,end:1200000,legs:[{mode:"REGIONAL_RAIL",line:"ICE 1",start:0,end:600000},
 {mode:"REGIONAL_RAIL",line:"ICE 2",start:720000,end:1200000}]};
 assert.deepEqual(choose([unsafe]),[]);
 assert.deepEqual(choose([]),[]);
 assert.equal(footMeters(unsafe),0);
 assert.ok(signature(unsafe).includes("ICE 1"));
});
