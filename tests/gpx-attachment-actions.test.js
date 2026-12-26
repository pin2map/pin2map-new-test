"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const gpx=require("../application/gpx-attachment-export.js");
const Actions=require("../ui/pin-gpx-actions.js");
test("existing GPX attachment export preserves source bytes, name, and fallback",()=>{
 const pin={id:"x",name:"Berg",gpxAttachment:{filename:"Berg Tour.gpx",
   sourceGpx:"<gpx>original</gpx>",chains:[[[1,2],[3,4]]]}};
 let encoded=0;
 assert.deepEqual(gpx.prepare(pin,{pins:[pin],rivers:[{id:"r"}]},()=>{encoded++;return "generated";}),
  {content:"<gpx>original</gpx>",filename:"Berg Tour.gpx"});
 assert.equal(encoded,0);
 delete pin.gpxAttachment.sourceGpx;
 assert.deepEqual(gpx.prepare(pin,{pins:[],rivers:[{id:"r"}]},project=>{
   encoded++;
   assert.deepEqual(project.rivers,[]);
   assert.deepEqual(project.pins,[pin]);
   return "generated";
 }),{content:"generated",filename:"Berg Tour.gpx"});
 assert.equal(encoded,1);
 pin.gpxAttachment.filename="../\u003cevil\u003e.gpx";
 assert.equal(gpx.prepare(pin,{},()=>"x").filename,"..--evil-.gpx");
 assert.throws(()=>gpx.prepare({}, {},()=>""),/GPX-Anhang/);
});
test("GPX overlay and export are controlled through one isolated UI controller",()=>{
 const handlers={},attributes={},events=[],notice=[];
 const buttons={};
 for(const id of ["pinGpxRoute","pinGpxExport","pinGpxHideAll"]){
   buttons[id]={append(){},replaceChildren(){},setAttribute(k,v){attributes[id+":"+k]=v;},
     addEventListener(type,fn){handlers[id+":"+type]=fn;}};
 }
 let pin={id:"a",gpxAttachment:{chains:[[[1,2],[3,4]]]}};
 const actions=new Actions({getElement:id=>buttons[id],getPin:()=>pin,
   icon:name=>name,mapPort:{show:(id,chains)=>events.push(["show",id,chains]),clear:id=>events.push(["clear",id])},
   prepareExport:p=>({content:"GPX-"+p.id,filename:"name.gpx"}),
   download:(content,name)=>events.push(["download",content,name]),
   onNotice:message=>notice.push(message)});
 actions.bind();
 handlers["pinGpxRoute:click"]();
 assert.equal(attributes["pinGpxRoute:aria-label"],"Route verbergen");
 assert.equal(attributes["pinGpxRoute:aria-pressed"],"true");
 handlers["pinGpxExport:click"]();
 assert.deepEqual(events.at(-1),["download","GPX-a","name.gpx"]);
 handlers["pinGpxRoute:click"]();
 assert.equal(attributes["pinGpxRoute:aria-label"],"Route anzeigen");
 assert.equal(attributes["pinGpxRoute:aria-pressed"],"false");
 handlers["pinGpxRoute:click"]();
 pin={id:"b",gpxAttachment:{chains:[[[5,6],[7,8]]]}};
 handlers["pinGpxRoute:click"]();
 assert.deepEqual([...actions.activePins],["a","b"]);
 actions.reconcile(id=>id==="b"?pin:null);
 assert.deepEqual(events.at(-1),["clear","a"]);
 assert.deepEqual([...actions.activePins],["b"]);
 handlers["pinGpxHideAll:click"]();
 assert.equal(actions.activePins.size,0);
 assert.equal(buttons.pinGpxHideAll.disabled,true);
 assert.deepEqual(notice,[]);
});

test("every supported route mode prepares one independent track with separate real parts and gaps",()=>{
 const geometry={type:"MultiLineString",coordinates:[[[9,48],[9.1,48]],[[9.2,48],[9.3,48]]]};
 const geometryGaps=[[[8.9,48],[9,48]],[[9.1,48],[9.2,48]]];
 for(const [mode,label] of [["car","Auto"],["bicycle","Fahrrad"],["pedestrian","Zu Fuß"],["transit","ÖPNV"]]){
  const route={mode,legs:[{geometry,geometryGaps}],durationSeconds:600};
  const track=gpx.prepareLine(route,[],"private");
  assert.equal(track.kind,"track");
  assert.equal(track.name,"Route - "+label);
  assert.deepEqual(track.trackGaps,[0,2]);
  assert.deepEqual(track.chains,[
   [[48,8.9],[48,9]],[[48,9],[48,9.1]],[[48,9.1],[48,9.2]],[[48,9.2],[48,9.3]]
  ]);
  assert.match(track.note,/ km · Geplante Dauer 0 h 10 min/);
  assert.equal(gpx.prepareLine(route,[{...track,layerId:"private"}],"private").name,track.name+" (2)");
  assert.equal(gpx.prepareLine(route,[{...track,layerId:"different"}],"private").name,track.name);
 }
 assert.equal(gpx.prepareLine({mode:"transit",legs:[{geometryGaps}]},[],"private"),null);
});
