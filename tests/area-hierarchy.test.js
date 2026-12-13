"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {existsSync,readFileSync}=require("node:fs");
const {resolve}=require("node:path");
const {sort,categoryId,categoryLabel,iconPath,isGeographic}=require("../domain/area-hierarchy.js");

test("all 52 map-tap stages sort regardless of their arrival order",()=>{
 const ordered=[
  "continent","country","province","region","state_district","county","municipal_district",
  "municipality","city","town","borough","village","suburb","quarter","neighbourhood",
  "hamlet","isolated_dwelling","farm","locality","city_block","square","street","house",
  "sea","archipelago","island","peninsula","islet","mountain_range","valley",
  "landscape_region","national_park","nature_park","nature_reserve","wood","wetland",
  "glacier","lake","reservoir","pond","military","aerodrome","industrial","commercial",
  "residential","park","garden","cemetery","pitch","camp_site","other_area","other_object"
 ].map((kind,id)=>({kind,name:"Gleich",id}));
 assert.equal(ordered.length,52);
 assert.deepEqual(sort([...ordered].reverse(),"de"),ordered);
 const shell=readFileSync(resolve(__dirname,"../sw.js"),"utf8");
 for(const [index,row] of ordered.entries()){
  const id=categoryId(row,"de"),path=iconPath(id);
  assert.match(path,new RegExp("/"+String(index+1).padStart(2,"0")+"-"));
  assert.ok(existsSync(resolve(__dirname,"..",path)),path);
  assert.ok(shell.includes('"'+path+'"'),"Missing offline asset: "+path);
  assert.notEqual(categoryLabel(id),"Gebiet");
  assert.equal(isGeographic(id),index>=23);
 }
 assert.equal(iconPath("future-category"),"./assets/area-categories/52-other-object.svg");
 assert.equal(iconPath("future-category","other-area"),"./assets/area-categories/51-other-area.svg");
 assert.equal(iconPath(undefined),null);
});

test("context distinguishes regions, protected polygons and inland waters",()=>{
 const values=[
  {kind:"region",name:"Verwaltung"},
  {kind:"region",sortTags:{place:"region"},name:"Landschaft"},
  {kind:"protected_area",sortTags:{boundary:"national_park"},name:"Nationalpark"},
  {kind:"protected_area",sortTags:{boundary:"protected_area",protection_title:"Naturpark"},name:"Naturpark"},
  {kind:"protected_area",sortTags:{leisure:"nature_reserve"},name:"Naturschutzgebiet"},
  {kind:"lake",name:"See"},
  {kind:"lake",sortTags:{water:"reservoir"},name:"Stausee"},
  {kind:"lake",sortTags:{water:"pond"},name:"Teich"},
  {kind:"protected_area",sortTags:{boundary:"protected_area"},name:"Unbestimmtes Schutzgebiet"},
  {kind:"mystery",name:"A"}
 ];
 assert.deepEqual(sort([...values].reverse(),"de"),values);
});

test("address types and country-specific OSM levels classify administrative polygons",()=>{
 const between=(kind,name)=>({kind,name});
 for(const [country,level,earlier,later] of [
  ["DE",5,"region","county"],["AT",6,"state_district","municipal_district"],
  ["CH",4,"country","region"],["FR",4,"state","state_district"],
  ["NO",4,"state_district","municipal_district"],["US",6,"state_district","municipal_district"],
  ["AU",6,"municipal_district","city"]
 ]){
  const row={kind:"administrative",name:"B",sortTags:{admin_level:String(level)}};
  const a=between(earlier,"A"),c=between(later,"C");
  assert.deepEqual(sort([c,row,a],country),[a,row,c],country);
 }
 const typed={kind:"administrative",name:"B",sortTags:{admin_level:"4",addressType:"city"}};
 const country={kind:"administrative",name:"Country",sortTags:{addressRank:4}};
 assert.deepEqual(sort([typed,between("state","A"),country],"us").map(x=>x.name),["Country","A","B"]);
});

test("equal categories use display name, then stable identity, without losing rows",()=>{
 const a={kind:"city",name:"Aachen",osmType:"relation",osmId:3};
 const b={kind:"city",name:"Bern",osmType:"relation",osmId:1};
 const c={kind:"city",name:"Bern",osmType:"relation",osmId:2};
 const unknown={kind:"future_provider_category",name:"A"};
 assert.deepEqual(sort([unknown,c,b,a],"ch"),[a,b,c,unknown]);
});
