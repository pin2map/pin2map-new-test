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
test("local plate matches appear immediately alongside ambiguous geographic matches",async()=>{
 const requests=[],partials=[];
 const places={cancel(){},async search(query,options){
  requests.push([query,options.postal]);return {kind:"results",results:[{name:"Au",lat:47,lon:9}]};
 }};
 const lookupPlate=query=>["AU","20","ABCDE"].includes(query.toUpperCase())?[{code:query}]:[];
 const search=create({places,lookupPlate,getCenter:()=>({lat:48,lng:9})});
 const answer=await search.search("Au",{onPartial:rows=>partials.push(rows)});
 assert.equal(partials[0][0].__plateEntry.code,"Au");
 assert.deepEqual(answer.results.map(x=>x.name||x.code),["Au","Au"]);
 assert.equal((await search.search("20",{})).results[0].__plateEntry.code,"20");
 assert.equal(requests.length,1,"Do not submit a numeric-only plate as free text");
 assert.equal((await search.search("48.77, 9.18",{})).results[0].lat,48.77);
 assert.equal(requests.length,1,"Coordinates need no external search");
 assert.equal((await search.search("ABCDE",{})).results.at(-1).__plateEntry.code,"ABCDE");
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
