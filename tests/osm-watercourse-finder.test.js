"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const river=require("../adapters/geocoding/osm-watercourse-finder.js");
test("predecessor river variants include international alternatives",()=>{
  assert.ok(river.aliases("Amazonas").includes("Rio Amazonas"));
  assert.ok(river.aliases("Weichsel").includes("Wisła"));
  assert.ok(river.aliases("Dnjepr").includes("Dnipro"));
});
test("river tags and relation scores prefer full named waterways",()=>{
  assert.equal(river.nameScore({name:"Weser"},["Weser"]),140);
  assert.equal(river.nameScore({alt_name:"Dordogne"},["Dordogne"]),140);
  assert.equal(river.kindScore({waterway:"canal"}),-35);
});
test("finder recognizes OSM relation and returns ranked geometry candidates",async()=>{
  const calls=[];
  const finder=new river.OsmWatercourseFinder({minimumNominatimIntervalMs:0,
    fetchImpl:async url=>{
      calls.push(url);
      if(url.includes("/search?"))return {ok:true,json:async()=>[
        {osm_type:"relation",osm_id:12,lat:"50",lon:"10",display_name:"Weser"},
        {osm_type:"way",osm_id:13,lat:"50",lon:"10",display_name:"Weser"}
      ]};
      if(url.includes("/relation/12.json"))return {ok:true,json:async()=>({elements:[
        {type:"relation",id:12,tags:{type:"waterway",name:"Weser",waterway:"river"}}
      ]})};
      if(url.includes("/way/13.json"))return {ok:true,json:async()=>({elements:[
        {type:"way",id:13,tags:{waterway:"stream",name:"Weser"}}
      ]})};
      throw Error("Unexpected: "+url);
    }});
  const result=await finder.find("Weser",{center:{lat:50,lng:10}});
  assert.equal(result[0].osmType,"relation");
  assert.equal(result[0].id,12);
  assert.ok(calls.some(url=>url.includes("/relation/12.json")));
});

test("metadata discovery covers reference rivers without geometry requests",async()=>{
 const fixtures=[["Rio Tinto",4],["Dordogne",3],["Moldau",2],["Neckar",1]];
 for(const [name,count] of fixtures){
  let requests=0;
  const finder=new river.OsmWatercourseFinder({fetchImpl:async url=>{
   requests++;
   const query=new URL(url).searchParams.get("data");
   assert.match(query,/out tags center 80/);
   assert.doesNotMatch(query,/out geom/);
   return {ok:true,json:async()=>({elements:[
    ...Array.from({length:count},(_,i)=>({id:i+10,type:"relation",
      center:{lat:48+i,lon:8},tags:{name,type:"waterway",waterway:"river"}})),
    ...(name==="Neckar"?[{type:"way",id:909}]:[])
   ]})};
  }});
  const result=await finder.findCandidates(name,{knownWays:[909]});
  assert.equal(requests,1);
  assert.equal(result.candidates.length,count);
  assert.equal(result.coveredWays.has("909"),name==="Neckar");
 }
});

test("choosing a way with multiple matching parent relations defers geometry until disambiguation",async()=>{
 const urls=[];
 const finder=new river.OsmWatercourseFinder({fetchImpl:async url=>{
  urls.push(url);
  return {ok:true,json:async()=>({elements:[1,2].map(id=>({
   id,type:"relation",tags:{name:"Moldau",type:"waterway"}
  }))})};
 }});
 const result=await finder.resolve({id:9,osmType:"way",tags:{name:"Moldau"}},{query:"Moldau"});
 assert.deepEqual(result.choices.map(choice=>choice.id),[1,2]);
 assert.equal(urls.length,1);
 assert.match(urls[0],/way\/9\/relations\.json$/);
});

test("country-qualified Rio Tinto uses one accent-aware, country-scoped metadata query",async()=>{
 const requests=[];
 const finder=new river.OsmWatercourseFinder({fetchImpl:async url=>{
  requests.push(new URL(url).searchParams.get("data"));
  return {ok:true,json:async()=>({elements:[
   {id:25,type:"relation",center:{lat:42,lon:-8},tags:{name:"Río Tinto",waterway:"river",type:"waterway"}},
   {id:26,type:"relation",center:{lat:37,lon:-6},tags:{name:"Río Tinto",waterway:"river",type:"waterway"}}
  ]})};
 }});
 for(const [name,code] of [["Rio Tinto Spanien","ES"],["rio tinto Honduras","HN"]]){
  const result=await finder.findCandidates(name);
  assert.deepEqual(result.candidates.map(item=>item.address.country_code),[code.toLowerCase(),code.toLowerCase()]);
  assert.ok(requests.at(-1).includes('"ISO3166-1"="'+code+'"'));
  assert.ok(requests.at(-1).includes("[ií"));
 }
 assert.equal(requests.length,2);
});
