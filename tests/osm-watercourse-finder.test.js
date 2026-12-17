"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const river=require("../adapters/geocoding/osm-watercourse-finder.js");
const row=(osm_type,osm_id,name,type="river")=>({osm_type,osm_id,name,type,category:"waterway",lat:"50",lon:"10"});
const parent=(id,refs,name="Weser")=>({type:"relation",id,tags:{type:"waterway",name},
  members:refs.map(ref=>({type:"way",ref,role:"main_stream"}))});
const ok=value=>({ok:true,json:async()=>value});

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

test("bounded search preserves homonyms, removes only verified members and reuses metadata",async()=>{
  const requests=[];
  const finder=new river.OsmWatercourseFinder({minimumNominatimIntervalMs:0,fetchImpl:async url=>{
    requests.push(new URL(url));
    const query=requests.at(-1).searchParams;
    if(query.has("data")){
      assert.match(query.get("data"),/^\[out:json\]\[timeout:5\];way\(id:13,14,15\);rel\(bw\)/);
      assert.doesNotMatch(query.get("data"),/name|out geom/);
      return ok({elements:[parent(12,[13,14]),parent(90,[15],"Anderer Fluss"),parent(91,[99])]});
    }
    assert.equal(query.get("dedupe"),"1");
    assert.equal(query.get("limit"),"40");
    assert.equal(query.get("accept-language"),"de,int,en");
    assert.equal(query.get("namedetails"),"1");
    if(query.get("q")==="Weser")return ok([row("relation",12,"Weser"),row("way",13,"Weser"),row("way",14,"Weser"),row("way",15,"Weser")]);
    return ok([row("relation",12,"Weser"),row("relation",22,"Weser"),row("relation",23,"Westliche Lesum")]);
  }});
  for(let i=0;i<2;i++){
    const result=await finder.find("Weser");
    assert.deepEqual(result.map(c=>[c.osmType,c.id]),[["relation",12],["relation",22],["way",15]]);
  }
  assert.equal(requests.length,4);
});

test("geographic enrichment uses one scoped variant and reuses the initial rows",async()=>{
  const requests=[];
  const finder=new river.OsmWatercourseFinder({minimumNominatimIntervalMs:0,fetchImpl:async url=>{
    requests.push(new URL(url));return ok([row("relation",25,"Río Tinto"),row("relation",26,"Rio Tinto")]);
  }});
  const result=await finder.findCandidates("Rio Tinto Spanien",{seed:[row("relation",25,"Río Tinto")]});
  assert.deepEqual(result.candidates.map(item=>item.id),[25,26]);
  assert.equal(requests.length,1);
  assert.equal(requests[0].searchParams.get("countrycodes"),"es");
  assert.equal(requests[0].searchParams.get("q"),"Rio Tinto River");
});

test("on selecting a way, only verified matching parents are offered",async()=>{
  const urls=[];
  const finder=new river.OsmWatercourseFinder({fetchImpl:async url=>{
    urls.push(url);return ok({elements:[parent(1,[9],"Moldau"),parent(2,[9],"Moldau"),
      parent(3,[8],"Moldau"),parent(4,[9],"Elbe")]});
  }});
  const result=await finder.resolve({id:9,osmType:"way",tags:{name:"Moldau"}},{query:"Moldau"});
  assert.deepEqual(result.choices.map(choice=>choice.id),[1,2]);
  assert.equal(urls.length,1);
  assert.match(urls[0],/way\/9\/relations\.json$/);
});

test("503 preserves accumulated results, avoids more name requests and rejects stale lookups",async()=>{
  let requests=0;
  const finder=new river.OsmWatercourseFinder({minimumNominatimIntervalMs:0,fetchImpl:async()=>{
    return ++requests===1?ok([row("relation",1,"Colorado")]):{ok:false,status:503};
  }});
  assert.equal((await finder.find("Colorado"))[0].id,1);
  assert.equal(requests,2);
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(finder.find("Main",{signal:controller.signal}),{name:"AbortError"});
  assert.equal(requests,2);
});

test("Rhine discovery recovers the verified relation when Nominatim lists only segments",async()=>{
  const lookups=[];
  const relation={type:"relation",id:1236597,tags:{type:"waterway",name:"Rhein",wikidata:"Q584"}};
  const finder=new river.OsmWatercourseFinder({minimumNominatimIntervalMs:0,fetchImpl:async value=>{
    const url=new URL(value);
    if(url.hostname==="nominatim.openstreetmap.org")return ok([row("way",50,"Rhein")]);
    if(url.searchParams.has("data")){
      assert.match(url.searchParams.get("data"),/rel\["wikidata"="Q584"\]/);
      lookups.push("overpass");
      return ok({elements:[{...relation,tags:{...relation.tags,wikidata:"Q1"}}]});
    }
    assert.equal(url.pathname,"/api/0.6/relation/1236597.json");
    lookups.push("osm");
    return ok({elements:[relation]});
  }});
  const matches=await finder.find("Rhein");
  assert.deepEqual(lookups,["overpass","osm"]);
  assert.deepEqual(matches.filter(item=>item.osmType==="relation").map(item=>item.id),[1236597]);
});
