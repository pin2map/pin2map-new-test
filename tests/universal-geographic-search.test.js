"use strict";
const assert=require("node:assert/strict"),test=require("node:test");
const domain=require("../domain/place-search.js");
const create=require("../application/geographic-search-service.js");
const Geocoder=require("../adapters/geocoding/nominatim-geocoder.js");

test("postcode classification preserves national syntax and leaves addresses intact",()=>{
 for(const [input,code,countryCode=""] of [
  ["70173","70173"],["2020","2020"],["8001","8001"],["0150","0150"],
  ["00-001","00-001"],["1012ab","1012 AB"],["sw1a1aa","SW1A 1AA"],
  ["k1a0b1","K1A 0B1"],["1100-053","1100-053"],["AT-2020","2020","at"]
 ])assert.deepEqual(domain.postalQuery(input),{code,countryCode},input);
 for(const input of ["Stuttgart","Au","HH","S","20","Hauptstraße 20","48.77, 9.18","Dordogne","Moldau"])
  assert.equal(domain.postalQuery(input),null,input);
});
test("catalogue results make no provider requests until an explicit alternative",async()=>{
 const requests=[];
 const places={cancel(){},async search(query,options){
  requests.push([query,options.postal]);return {kind:"results",results:[{name:query,lat:47,lon:9}]};
 }};
 const lookupPlate=query=>["AU","PO","20","S","HH","BGL","2020"].includes(query.toUpperCase())
  ?[{code:query,country:"DE"},{code:query,country:"AT"}]:[];
 const search=create({places,lookupPlate,getCenter:()=>({lat:48,lng:9})});
 for(const query of ["S","hh","BGL","20","Au","Po","2020"]){
  const answer=await search.search(query,{allowed:true});
  assert.equal(answer.results.length,2);
  assert.ok(answer.results.every(row=>row.__plateEntry));
  assert.deepEqual(answer.alternatives,query==="2020"?["geographic","postal"]:["geographic"]);
 }
 assert.deepEqual(requests,[]);
 assert.equal((await search.search("Au",{intent:"geographic"})).results[0].name,"Au");
 await search.search("2020",{intent:"postal"});
 await search.search("2020",{intent:"geographic"});
 for(const query of ["70173","Hamburg","Hauptstraße 20"])await search.search(query,{});
 assert.deepEqual(requests.map(([q,postal])=>[q,postal?.code]),[
  ["Au",undefined],["2020","2020"],["2020",undefined],["70173","70173"],
  ["Hamburg",undefined],["Hauptstraße 20",undefined]
 ]);
 assert.equal((await search.search("48.77, 9.18",{})).results[0].lat,48.77);
 assert.equal(requests.length,6);
});
test("postal results prefer a known country, use distance and exclude non-postcode boundaries",()=>{
 const make=(country,lat,type="postcode")=>({name:"2020",type,lat,lon:9,
  address:{country_code:country,postcode:"2020",town:"Stadt"}});
 const results=domain.postalResults([make("ch",49),make("fr",51),make("at",48),make("de",49,"city")],
  {code:"2020",countryCode:""},{lat:49,lng:9},"at");
 assert.deepEqual(results.map(x=>x.country),["at","ch","fr"]);
 assert.equal(results[0].name,"🇦🇹 2020 Stadt");
 assert.equal(results[1].distanceKm,0);
});
test("structured Nominatim postcode search uses no free-text parameter",async()=>{
 let request;
 const geocoder=new Geocoder({fetchImpl:async url=>{
  request=new URL(url);return {ok:true,json:async()=>[]};
 }});
 await geocoder.search("DE-70173",{postal:{code:"70173",countryCode:"de"}});
 assert.equal(request.searchParams.get("postalcode"),"70173");
 assert.equal(request.searchParams.get("countrycodes"),"de");
 assert.equal(request.searchParams.has("q"),false);
});

test("ordinary results arrive before river metadata, with exact OSM deduplication and cancellation",async()=>{
 let finish,lookups=0,signal;
 const partials=[];
 const ordinary={osm_type:"relation",osm_id:1,name:"Moldau",addresstype:"municipality"};
 const way={osm_type:"way",osm_id:22,name:"Moldau",type:"river",lat:49,lon:14};
 const relation=(id,name,lat)=>({id,osmType:"relation",tags:{name,waterway:"river"},lat,lon:14});
 const places={cancel(){},async search(){return {kind:"results",results:[ordinary,way]};}};
 const search=create({places,lookupPlate:()=>[],getCenter:()=>({lat:49,lng:14}),
  findWatercourses:(_,options)=>{
   lookups++;signal=options.signal;
   assert.deepEqual(options.knownWays,[22]);
   return new Promise(resolve=>{finish=resolve;});
  }
 });
 const pending=search.search("Moldau",{allowed:true,onPartial:rows=>partials.push(rows)});
 await Promise.resolve();
 assert.deepEqual(partials[0].map(row=>row.osm_id),[1,22]);
 finish({coveredWays:new Set(["22"]),candidates:[relation(25,"Moldau",49),relation(26,"Moldau",46)]});
 const answer=await pending;
 assert.deepEqual(answer.results.map(x=>x.osm_id),[1,25,26]);
 assert.deepEqual((await search.search("Moldau",{allowed:true})).results,answer.results);
 assert.equal(lookups,1);
 const changed=search.search("Dordogne",{allowed:true});
 await Promise.resolve();search.cancel();
 assert.equal(signal.aborted,true);
 finish({coveredWays:new Set(),candidates:[]});
 assert.deepEqual(await changed,{kind:"stale"});
});
test("postcode, address, catalogue and coordinates do not start river discovery",async()=>{
 const search=create({places:{cancel(){},async search(){return {kind:"results",results:[]};}},
  lookupPlate:value=>value==="HH"?[{code:"HH"}]:[],getCenter:()=>({}),
  findWatercourses:()=>assert.fail("Unexpected metadata request")});
 for(const input of ["HH","70173","Hauptstraße 20","48.77, 9.18"])
  await search.search(input,{allowed:true});
});
test("shared public geocoder pacing spaces starts and discards an aborted queued request",async()=>{
 let clock=100,requests=[];
 const fetch=Geocoder.pacedTransport(async url=>requests.push([url,clock]),{
  now:()=>clock,wait:ms=>{clock+=ms;return Promise.resolve();}
 });
 const url="https://nominatim.openstreetmap.org/search";
 const a=fetch(url),aborted=new AbortController(),b=fetch(url,{signal:aborted.signal});
 const c=fetch(url);
 aborted.abort();
 await assert.rejects(b,{name:"AbortError"});
 await Promise.all([a,c]);
 assert.deepEqual(requests,[[url,100],[url,1200]]);
});

test("postcode and ambiguous plate provider responses use a session cache without project writes",async()=>{
 const Places=require("../application/place-search-service.js");
 const state={geoCache:{}};
 let writes=0,requests=0;
 const places=new Places({domain,throttleMs:0,geocoder:{async search(){
  requests++;return [{name:"Ort",lat:49,lon:8}];
 }}});
 const options={state,allowed:true,sessionOnly:true,onCacheWrite:()=>writes++};
 assert.equal((await places.search("HH",options)).fromCache,false);
 assert.equal((await places.search("HH",options)).fromCache,true);
 assert.equal(writes,0);
 assert.deepEqual(state.geoCache,{});
 assert.equal(requests,1);
});

test("failed river metadata preserves even nearby unverified OSM identities",async()=>{
 const raw=[
  {osm_type:"relation",osm_id:1,name:"Neckar",type:"river",lat:49.12,lon:9.2,address:{country_code:"de"}},
  {osm_type:"way",osm_id:2,name:"Neckar",type:"river",lat:49.1,lon:9.2,address:{country_code:"de"}},
  {osm_type:"way",osm_id:3,name:"Neckar",type:"river",lat:48.2,lon:8.6,address:{country_code:"de"}},
  {osm_type:"way",osm_id:4,name:"Rio Tinto",type:"river",lat:37,lon:-6,address:{country_code:"es"}},
  {osm_type:"way",osm_id:5,name:"Río Tinto",type:"river",lat:42,lon:-8,address:{country_code:"es"}}
 ];
 const search=create({places:{cancel(){},search:async()=>({kind:"results",results:raw})},lookupPlate:()=>[],
  getCenter:()=>({lat:49,lng:9}),findWatercourses:async()=>{throw Error("Unavailable");}});
 const rows=(await search.search("Neckar",{allowed:true})).results.map(row=>({...row,watercourse:true}));
 assert.deepEqual(domain.sortPinResults(rows,{lat:49,lng:9}).map(row=>row.osm_id).sort(),[1,2,3,4,5]);
});
