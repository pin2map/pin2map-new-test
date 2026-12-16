"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const domain=require("../domain/place-search.js");
const SearchService=require("../application/place-search-service.js");
const Nominatim=require("../adapters/geocoding/nominatim-geocoder.js");

test("place labels and cache keys are pure and retain historic display rules",()=>{
  const item={name:"Stuttgart",display_name:"Stuttgart, Baden-Württemberg, Deutschland",address:{city:"Stuttgart",state:"Baden-Württemberg",country:"Deutschland"},lat:"48.77",lon:"9.18"};
  assert.equal(domain.title(item),"Stuttgart");
  assert.equal(domain.detail(item),"Stuttgart, Baden-Württemberg, Deutschland");
  assert.equal(domain.kind({addresstype:"city",class:"place",osm_type:"node"}).label,"Stadt · Ortsmittelpunkt");
  assert.equal(domain.kind({addresstype:"city",class:"boundary",osm_type:"relation"}).label,"Stadt · Gebiet");
  assert.equal(domain.cacheKey("  STUTTGART   Mitte "),"stuttgart mitte");
});
test("expired and malformed cache entries disappear; recent entries survive",()=>{
  const now=100_000_000,ttl=24*3600000;
  const cache={fresh:{time:now-10,results:[]},expired:{time:now-ttl,results:[]},
    future:{time:now+100,results:[]},invalid:{time:now,results:null}};
  assert.deepEqual(Object.keys(domain.cleanCache(cache,now)),["fresh"]);
});
test("geocoder requests water classification tags and validates results",async()=>{
  let request;
  const geocoder=new Nominatim({language:"de",fetchImpl:async(url,options)=>{
    request={url:new URL(url),options};
    return {ok:true,json:async()=>[{lat:"48.77",lon:"9.18"},{lat:"bad",lon:"9"},{lat:"0",lon:"0"}]};
  }});
  const signal=new AbortController().signal;
  const result=await geocoder.search("Stuttgart & Umgebung",{signal});
  assert.equal(request.url.searchParams.get("q"),"Stuttgart & Umgebung");
  assert.equal(request.url.searchParams.get("addressdetails"),"1");
  assert.equal(request.url.searchParams.get("limit"),"25");
  assert.equal(request.url.searchParams.get("extratags"),"1");
  assert.equal(request.options.signal,signal);
  assert.equal(result.length,2);
});
test("pin search locations show the geographic hierarchy from country to locality",()=>{
  assert.equal(domain.locationSummary({name:"Victoriasee",display_name:"Victoriasee, Tansania"}),"Tansania");
  assert.equal(domain.locationSummary({name:"Victoriasee",address:{postcode:"49597"},
    display_name:"Victoriasee, Rieste, Samtgemeinde Bersenbrück, Landkreis Osnabrück, Niedersachsen, 49597, Deutschland"}),
    "Deutschland, Niedersachsen, Landkreis Osnabrück, Samtgemeinde Bersenbrück, Rieste");
  assert.equal(domain.locationSummary({name:"Testsee",address:{village:"Rieste",country:"Deutschland",
    state:"Niedersachsen",county:"Landkreis Osnabrück",municipality:"Samtgemeinde Bersenbrück"}}),
    "Deutschland, Niedersachsen, Landkreis Osnabrück, Samtgemeinde Bersenbrück, Rieste");
  assert.equal(domain.locationSummary({name:"49.2, 8.3"}),"");
});
test("pin results group countries and prioritize the visible region before farther matches",()=>{
  const hit=(name,lat,country,country_code,state)=>({name,lat,lon:9.18,
    address:{country,country_code,state}});
  const rows=[
    hit("Polen nah",51,"Polen","pl","Westpommern"),
    hit("Bayern",48.9,"Deutschland","de","Bayern"),
    hit("Baden-Württemberg fern",47.7,"Deutschland","","Baden-Württemberg"),
    hit("Polen fern",53,"Polen","pl","Westpommern"),
    hit("Baden-Württemberg sichtbar",48.77,"Deutschland","de","Baden-Württemberg"),
    {name:"Land unbekannt",lat:48.77,lon:9.18}
  ];
  const center={lat:48.77,lng:9.18};
  assert.deepEqual(domain.sortPinResults(rows,center,point=>point.lat===48.77).map(row=>row.name),[
    "Baden-Württemberg sichtbar","Baden-Württemberg fern","Bayern","Polen nah","Polen fern","Land unbekannt"
  ]);
  assert.deepEqual(domain.sortPinResults(rows,center).map(row=>row.name),[
    "Baden-Württemberg sichtbar","Bayern","Baden-Württemberg fern","Polen nah","Polen fern","Land unbekannt"
  ]);
  assert.equal(rows[0].name,"Polen nah");
});
test("pin distances are rounded up from the map center and use null for missing coordinates",()=>{
  const results=domain.sortPinResults([{lat:0,lon:0},{lat:0,lon:0.01},{lat:0,lon:0.04},{lat:0}],
    {lat:0,lng:0});
  assert.deepEqual(results.map(row=>row.distanceKm),[0,2,5,null]);
});
test("cached search works while provider is disabled; first network call writes cache",async()=>{
  let time=200_000_000,calls=0,saves=0,starts=0,ends=0;
  const geocoder={search:async()=>{calls++;return [{lat:"48",lon:"9"}];}};
  const search=new SearchService({geocoder,domain,now:()=>time});
  const state={geoCache:{}};
  assert.equal((await search.search("Stuttgart",{state,allowed:false})).kind,"disabled");
  const fetched=await search.search("Stuttgart",{state,allowed:true,
    onStart:()=>starts++,onFinish:()=>ends++,onCacheWrite:()=>saves++});
  assert.equal(fetched.kind,"results");
  assert.equal(fetched.fromCache,false);
  const cached=await search.search(" STUTTGART ",{state,allowed:false});
  assert.equal(cached.fromCache,true);
  assert.equal(calls,1);assert.equal(saves,1);assert.equal(starts,1);assert.equal(ends,1);
});
test("browser-local throttle preserves rate limit between different queries",async()=>{
  let time=200_000_000,calls=0;
  const search=new SearchService({geocoder:{search:async()=>{calls++;return [];}},domain,now:()=>time});
  const state={geoCache:{}};
  assert.equal((await search.search("one",{state,allowed:true})).kind,"results");
  assert.equal((await search.search("two",{state,allowed:true})).kind,"throttled");
  time+=1100;
  assert.equal((await search.search("two",{state,allowed:true})).kind,"results");
  assert.equal(calls,2);
});
test("latest search wins and a late previous result cannot overwrite the cache",async()=>{
  let time=200_000_000,resolveFirst,wasAborted=false;
  const geocoder={search:(query,{signal})=>{
    if(query==="old")return new Promise(resolve=>{
      resolveFirst=resolve;signal.addEventListener("abort",()=>{wasAborted=true;});
    });
    return Promise.resolve([{lat:"1",lon:"2"}]);
  }};
  const search=new SearchService({geocoder,domain,now:()=>time});
  const state={geoCache:{}};
  const old=search.search("old",{state,allowed:true});
  time+=1100;
  const next=await search.search("new",{state,allowed:true});
  resolveFirst([{lat:"3",lon:"4"}]);
  const former=await old;
  assert.equal(wasAborted,true);
  assert.equal(former.kind,"stale");
  assert.equal(next.kind,"results");
  assert.equal(state.geoCache.old,undefined);
  assert.deepEqual(state.geoCache.new.results,[{lat:"1",lon:"2"}]);
});
test("errors are reported without caching invalid provider results",async()=>{
  const search=new SearchService({geocoder:{search:async()=>{throw new Error("Offline");}},domain,now:()=>200_000_000});
  const state={geoCache:{}};
  assert.equal((await search.search("failed",{state,allowed:true})).kind,"error");
  assert.deepEqual(state.geoCache,{});
});

test("legacy pin result names, full addresses, type symbols, and duplicate coordinates",()=>{
  const rows=[
    {name:"Stuttgart",display_name:"Stuttgart, Baden-Württemberg, Deutschland",
      addresstype:"city",class:"place",osm_type:"node",lat:"48.77777",lon:"9.11111"},
    {name:"Stuttgart",display_name:"Stuttgart, Baden-Württemberg, Deutschland",
      addresstype:"city",class:"boundary",osm_type:"relation",lat:"48.88888",lon:"9.22222"},
    {name:"Berlin",display_name:"Berlin, Deutschland",addresstype:"city",class:"place",osm_type:"node",lat:"52.5",lon:"13.4"}
  ];
  assert.equal(domain.title(rows[0]),"Stuttgart");
  assert.equal(domain.detail(rows[0]),"Stuttgart, Baden-Württemberg, Deutschland");
  assert.deepEqual(domain.kind(rows[0]),{label:"Stadt · Ortsmittelpunkt",symbol:"●"});
  assert.deepEqual(domain.kind(rows[1]),{label:"Stadt · Gebiet",symbol:"▧"});
  assert.deepEqual(domain.duplicateCoordinates(rows),[
    "Position: 48.77777, 9.11111","Position: 48.88888, 9.22222",""
  ]);
});
test("explicit service cancel invalidates outstanding results",async()=>{
  let resolveOld,aborted=false;
  const service=new SearchService({
    geocoder:{search:(_,{signal})=>new Promise(resolve=>{
      resolveOld=resolve;signal.addEventListener("abort",()=>aborted=true);
    })},
    domain,now:()=>200000000
  });
  const state={geoCache:{}},pending=service.search("Alt",{state,allowed:true});
  service.cancel();
  resolveOld([{lat:"48",lon:"9"}]);
  assert.equal((await pending).kind,"stale");
  assert.equal(aborted,true);
  assert.equal(state.geoCache.alt,undefined);
});

test("all device queries share 25 as maximum; legacy 40-result caches are capped",async()=>{
  let calls=0;
  const geocoder={resultLimit:25,search:async()=>{calls++;return [];}};
  const svc=new SearchService({geocoder,domain,now:()=>200_000_000});
  const forty=Array.from({length:40},(_,i)=>({lat:String(i),lon:"8"}));
  const state={geoCache:{stuttgart:{time:200_000_000,results:forty}}};
  const result=await svc.search("Stuttgart",{state,allowed:false});
  assert.equal(result.fromCache,true);
  assert.equal(result.results.length,25);
  assert.equal(state.geoCache.stuttgart.results.length,40,
    "legacy cache data remains untouched");
  assert.equal(calls,0);
});
test("legacy eight-result cache is refreshed with consent, while offline copy survives",async()=>{
  let calls=0,now=200_000_000;
  const geocoder={resultLimit:25,search:async()=>{
    calls++;
    return Array.from({length:25},(_,i)=>({lat:String(i),lon:"9"}));
  }};
  const oldResults=Array.from({length:8},(_,i)=>({lat:String(i),lon:"8"}));
  const state={geoCache:{berlin:{time:now,results:oldResults}}};
  const svc=new SearchService({geocoder,domain,now:()=>now});
  const offline=await svc.search("Berlin",{state,allowed:false});
  assert.equal(offline.results.length,8);
  assert.equal(calls,0);
  const online=await svc.search("Berlin",{state,allowed:true});
  assert.equal(online.results.length,25);
  assert.equal(online.fromCache,false);
  assert.equal(state.geoCache.berlin.requestLimit,25);
  assert.equal(state.geoCache.berlin.results.length,25);
  assert.equal(calls,1);
  const cached=await svc.search("Berlin",{state,allowed:true});
  assert.equal(cached.fromCache,true);
  assert.equal(cached.results.length,25);
  assert.equal(calls,1);
});
test("active search keeps usable legacy results when provider refresh fails",async()=>{
  const results=[{lat:"52.52",lon:"13.4"}];
  const state={geoCache:{berlin:{time:200_000_000,results}}};
  const svc=new SearchService({geocoder:{search:async()=>{throw new Error("Offline");}},
    domain,now:()=>200_000_000});
  assert.deepEqual(await svc.search("Berlin",{state,allowed:true}),
    {kind:"results",results,fromCache:true});
});
test("provider responses over 25 are capped and cached with request limit",async()=>{
  const svc=new SearchService({geocoder:{resultLimit:25,search:async()=>
    Array.from({length:40},(_,i)=>({lat:String(i),lon:"1"}))},
    domain,now:()=>200_000_000});
  const state={geoCache:{}};
  const found=await svc.search("Paris",{state,allowed:true});
  assert.equal(found.results.length,25);
  assert.equal(state.geoCache.paris.results.length,25);
  assert.equal(state.geoCache.paris.requestLimit,25);
});

test("pin name prefers full street and house number, not standalone house number",()=>{
  const street={
    name:"49",display_name:"49, Bilser Str., Hamburg, Deutschland",
    address:{house_number:"49",road:"Bilser Str.",city:"Hamburg"}
  };
  assert.equal(domain.title(street),"49","search list legacy title unchanged");
  assert.equal(domain.pinName(street),"Bilser Str. 49");
  assert.equal(domain.pinName({name:"49",address:{house_number:"49",pedestrian:"Bilser Str."}}),"Bilser Str. 49");
  assert.equal(domain.pinName({name:"49",display_name:"49, Bilser Str., Hamburg, Deutschland",address:{house_number:"49",city:"Hamburg"}}),"Bilser Str. 49");
  assert.equal(domain.pinName({name:"49",display_name:"49, Hamburg, Deutschland",address:{house_number:"49",city:"Hamburg"}}),"49");
  assert.equal(domain.pinName({name:"Hamburg",address:{city:"Hamburg"}}),"Hamburg");
  assert.equal(domain.pinName({name:"Bilser Str.",address:{road:"Bilser Str."}}),"Bilser Str.");
});

test("named place pins preserve the submitted wording and keep the provider address",()=>{
 const result={category:"amenity",name:"Zentralgarage",display_name:"Zentralgarage, Hauptstraße, Stuttgart",
  address:{road:"Hauptstraße",house_number:"23",city:"Stuttgart"}};
 assert.equal(domain.pinName(result,"Zentralgarage Stuttgart"),"Zentralgarage Stuttgart");
 assert.match(domain.fullAddress(result),/Stuttgart/);
 assert.equal(domain.pinName({...result,category:"place",name:"23"},"Stuttgart Hauptstraße 23"),"Stuttgart Hauptstraße 23");
});

test("coordinate input parses decimal degrees and compass-prefixed degrees minutes seconds",()=>{
  const {parseCoordinates}=require("../domain/place-search.js");
  assert.deepEqual(parseCoordinates("65.834279, 153.413086"),{lat:65.834279,lng:153.413086});
  assert.deepEqual(parseCoordinates("n4 28 30 e9 10 28"),
    {lat:4+28/60+30/3600,lng:9+10/60+28/3600});
  assert.deepEqual(parseCoordinates("S4 28 30.7 W9 10 28.2"),
    {lat:-(4+28/60+30.7/3600),lng:-(9+10/60+28.2/3600)});
  for(const query of ["n90 0 1 e9 0 0","n4 60 0 e9 0 0","n4 1 60 e9 0 0","91, 10","Stuttgart"])
    assert.equal(parseCoordinates(query),null);
});

test("river segments are grouped within a country without folding in places or other countries",()=>{
  const make=(osm_id,country_code,lat,watercourse)=>({
    name:"Neckar",osm_id,address:{country_code},lat,lon:9,watercourse
  });
  const result=domain.sortPinResults([
    make(1,"de",50,true),make(2,"de",49,true),make(3,"de",49,false),make(4,"fr",48,true)
  ],{lat:49,lng:9});
  assert.deepEqual(result.map(row=>row.osm_id),[2,3,4]);
});
