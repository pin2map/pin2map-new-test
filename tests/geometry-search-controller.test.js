"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const create=require("../ui/geometry-search-controller.js");
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
function fixture(overrides={}){
 const calls=[],listeners=[],state={allowGeocode:true},input={focus:()=>calls.push("focus")};
 const element=id=>id==="searchInput"?input:({
   textContent:"",classList:{toggle:(...args)=>calls.push(["busy-class",...args])},
   style:{},getBoundingClientRect:()=>({left:20,top:20,bottom:45})});
 const ports={
   getElement:element,getState:()=>state,getMap:()=>({getViewport:()=>({center:{lat:50,lng:8}})}),
   areaFinder:{find:async()=>[],hierarchyAt:async()=>({rows:[],countryCode:"DE"}),
     findContaining:async()=>null},
   riverFinder:{find:async()=>[],resolve:async()=>null},
   riverGeometry:{resolve:()=>({name:"river",chains:[]})},
   plateSearch:{find:()=>[],resolve:async()=>({kind:"choices",choices:[]})},
   cancelPlace:()=>calls.push("cancelPlace"),
   hideResults:()=>calls.push("hide"),
   showResults:(rows,options)=>calls.push(["show",rows,options]),
   message:msg=>calls.push(["message",msg]),
   clearObjectPreview:()=>calls.push("clearPreview"),
   showObjectPreview:entry=>calls.push(["preview",entry]),
   showNotice:msg=>calls.push(["notice",msg]),
   ...overrides
 };
 const controller=create(ports);
 return {controller,calls,state,ports};
}
test("cancel aborts an old area request and ignores its late successful result",async()=>{
 const first=deferred(),signals=[];
 const f=fixture({areaFinder:{find:(q,{signal})=>{signals.push(signal);return first.promise;}}});
 const pending=f.controller.findGeometry("area","Harz");
 assert.equal(signals.length,1);
 f.controller.cancelGeometrySearch();
 assert.equal(signals[0].aborted,true);
 first.resolve([{name:"old",geojson:{type:"Polygon",coordinates:[]}}]);
 await pending;
 assert.ok(!f.calls.some(c=>Array.isArray(c)&&c[0]==="show"));
});
test("new area query wins over delayed previous query regardless of completion order",async()=>{
 const x=deferred(),y=deferred();
 const f=fixture({areaFinder:{find:q=>q==="old"?x.promise:y.promise}});
 const old=f.controller.findGeometry("area","old");
 const current=f.controller.findGeometry("lake","new");
 y.resolve([{name:"new lake"}]);await current;
 x.resolve([{name:"old area"}]);await old;
 const shows=f.calls.filter(c=>Array.isArray(c)&&c[0]==="show");
 assert.equal(shows.length,1);
 assert.equal(shows[0][1][0].name,"new lake");
 assert.equal(shows[0][1][0].__featureType,"lake");
});
test("partial hierarchy from cancelled request cannot overwrite point or visible results",async()=>{
 const q=deferred();let onPartial;
 const f=fixture({areaFinder:{hierarchyAt:(_p,opts)=>{onPartial=opts.onPartial;return q.promise;}}});
 const result=f.controller.findAreaAt({lat:50,lng:8});
 onPartial({countryCode:"DE",rows:[{name:"A"}]});
 assert.equal(f.controller.getAreaHierarchyPoint().lat,50);
 const before=f.calls.filter(c=>Array.isArray(c)&&c[0]==="show").length;
 f.controller.cancelGeometrySearch();
 onPartial({countryCode:"XX",rows:[{name:"stale"}]});
 q.resolve({countryCode:"XX",rows:[{name:"stale"}]});
 await result;
 assert.equal(f.calls.filter(c=>Array.isArray(c)&&c[0]==="show").length,before);
});
test("river choices show all relations or fall back to ways when none exist",async()=>{
 const relation={osmType:"relation",id:12,nameScore:100,tags:{name:"Fluss"}};
 const way={osmType:"way",id:13,nameScore:10,tags:{name:"Fluss"}};
 const other={...relation,id:14};
 const f=fixture({
   riverFinder:{
     find:async query=>query==="Fluss"?[relation,way,other]:[way],
     resolve:async selected=>({data:{},match:selected})
   },
   riverGeometry:{resolve:()=>({name:"Fluss",chains:[[[50,8],[51,9]]]})}
 });
 await f.controller.findGeometry("river","Fluss");
 const choices=f.calls.find(call=>call[0]==="show")[1];
 assert.deepEqual(choices.map(choice=>choice.candidate.id),[12,14]);
 await f.controller.chooseGeometryResult(choices[0]);
 const previews=f.calls.filter(x=>Array.isArray(x)&&x[0]==="preview");
 assert.equal(previews.length,1);
 assert.equal(previews[0][1].kind,"river");
 assert.equal(previews[0][1].label,"Fluss");
 await f.controller.findGeometry("river","Bach",{confirmRiver:true});
 assert.deepEqual(f.calls.filter(call=>call[0]==="show").at(-1)[1].map(choice=>choice.candidate.id),[13]);
});
test("choosing a river hit opens the relation list and reuses recent search results",async()=>{
 let searches=0;
 const candidate={osmType:"relation",id:12,nameScore:100,tags:{name:"Rio Grande",length:"98"},
  length:"98",display:"Rio Grande, Boca de Huérgano, Spanien"};
 const f=fixture({riverFinder:{find:async()=>{searches++;return [candidate];}}});
 const hit={__featureType:"pinSearch",watercourse:true,name:"Rio Grande",lat:43,lon:-5};
 await f.controller.chooseGeometryResult(hit);
 await f.controller.chooseGeometryResult(hit);
 assert.equal(searches,1);
 const rows=f.calls.filter(call=>call[0]==="show").map(call=>call[1][0]);
 assert.equal(rows.length,2);
 assert.equal(rows[0].location,"Spanien, Boca de Huérgano");
 assert.equal(rows[0].length,"98");
 assert.equal(rows[0].candidate.id,12);
});
test("plate lookup uses local catalog without network and requires permission for geometry",async()=>{
 let resolved=0;const f=fixture({plateSearch:{
   find:()=>[{code:"AB"}],resolve:async()=>{resolved++;return {kind:"choices",choices:[]};}
 }});
 f.controller.findPlateCode("AB");
 assert.equal(f.calls.filter(c=>Array.isArray(c)&&c[0]==="show").length,1);
 f.state.allowGeocode=false;
 await f.controller.choosePlateResult({code:"AB"});
 assert.equal(resolved,0);
 assert.ok(f.calls.some(x=>Array.isArray(x)&&x[0]==="message"&&x[1].includes("Nominatim")));
});

test("lake results keep their type in area search and map hierarchy",async()=>{
 const point={lat:50,lng:8};
 const row={kind:"lake",name:"Testsee",osmType:"way",osmId:42};
 const lake={category:"natural",type:"water",osm_type:"way",osm_id:42,name:"Testsee",
   geojson:{type:"Polygon",coordinates:[[[7,49],[9,49],[9,51],[7,49]]]}};
 const f=fixture({areaFinder:{
   find:async()=>[lake],
   hierarchyAt:async()=>({rows:[row],countryCode:"DE"}),
   findContaining:async()=>lake
 }});
 await f.controller.findGeometry("area","Testsee");
 const offered=f.calls.find(c=>c[0]==="show")[1][0];
 assert.equal(offered.__featureType,"lake");
 await f.controller.chooseGeometryResult(offered);
 await f.controller.findAreaAt(point);
 await f.controller.chooseGeometryResult({...row,__featureType:"areaHierarchy"});
 const previews=f.calls.filter(c=>c[0]==="preview").map(c=>c[1]);
 assert.deepEqual(previews.map(x=>x.featureKind),["lake","lake"]);
 assert.equal(previews[1].preserveViewport,true);
 assert.equal(previews[1].anchorPoint,point);
});

test("cartographic hierarchy sorts every partial and final snapshot by category and name",async()=>{
 const rows=[
  {kind:"protected_area",name:"Nationalpark",sortTags:{boundary:"national_park"}},
  {kind:"city",name:"Zürich"},
  {kind:"country",name:"Schweiz"},
  {kind:"city",name:"Bern"},
  {kind:"state",name:"Bern"}
 ];
 const f=fixture({areaFinder:{hierarchyAt:async(_point,{onPartial})=>{
  onPartial({rows:[rows[1],rows[2],rows[4]],countryCode:"ch"});
  return {rows,countryCode:"ch"};
 }}});
 await f.controller.findAreaAt({lat:47,lng:8});
 const names=f.calls.filter(c=>c[0]==="show").map(c=>c[1].map(r=>r.name));
 assert.deepEqual(names,[["Schweiz","Bern","Zürich"],["Schweiz","Bern","Bern","Zürich","Nationalpark"]]);
});

test("both river entry points show the same relations including alternative names",async()=>{
 const relations=[100,80,40].map((nameScore,id)=>({osmType:"relation",id,nameScore,tags:{name:"Mississippi"}}));
 const f=fixture({riverFinder:{find:async()=>relations}});
 await f.controller.findGeometry("river","Mississippi");
 await f.controller.chooseGeometryResult({__featureType:"pinSearch",watercourse:true,name:"Mississippi"});
 assert.deepEqual(f.calls.filter(c=>c[0]==="show").map(c=>c[1].map(r=>r.candidate.id)),[[0,1,2],[0,1,2]]);
});

test("plate resolution uses only the transient port and ignores aborted responses",async()=>{
 const query=deferred(),entry={kind:"area",label:"B (Berlin)"};
 const f=fixture({plateSearch:{resolve:()=>query.promise},showPlatePreview:value=>f.calls.push(["plate",value])});
 const pending=f.controller.choosePlateResult({code:"B"});
 f.controller.cancelPlateSearch();
 query.resolve(entry);
 await pending;
 assert.equal(f.calls.some(c=>c[0]==="plate"||c[0]==="preview"),false);
 await f.controller.choosePlateResult({code:"B"});
 assert.deepEqual(f.calls.filter(c=>c[0]==="plate"||c[0]==="preview"),[["plate",entry]]);
});

test("area and river geometry loads use the search-field indicator until completion",async()=>{
 const area=deferred(),river=deferred();
 const f=fixture({
   areaFinder:{lookupPolygon:()=>area.promise},
   riverFinder:{resolve:()=>river.promise},
   riverGeometry:{resolve:()=>({name:"Rhein",chains:[[[50,8],[51,9]]]})}
 });
 const busy=()=>f.calls.filter(call=>call[0]==="busy-class").at(-1);
 const pendingArea=f.controller.chooseGeometryResult({
   __featureType:"pinSearch",canCreateArea:true,name:"Fläche",osm_type:"relation",osm_id:30
 });
 assert.deepEqual(busy(),["busy-class","hidden",false]);
 area.resolve({name:"Fläche",geojson:{type:"Polygon",coordinates:[]}});
 await pendingArea;
 assert.deepEqual(busy(),["busy-class","hidden",true]);
 const candidate={osmType:"relation",id:1236597,tags:{name:"Rhein"}};
 const pendingRiver=f.controller.chooseGeometryResult({__featureType:"river",candidate,name:"Rhein"});
 assert.deepEqual(busy(),["busy-class","hidden",false]);
 river.resolve({data:{},match:candidate});
 await pendingRiver;
 assert.deepEqual(busy(),["busy-class","hidden",true]);
});
