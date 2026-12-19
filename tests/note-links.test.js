"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {getLinks,normalizeHref,normalizeRanges,replaceText}=require("../domain/note-links.js");

test("plain text keeps line breaks and combines custom links with automatic URLs",()=>{
  const note="🗺 Karte\n(https://example.org/a_(b)), https://example.net.";
  const links=getLinks(note,[{start:3,end:8,href:"obsidian://open?vault=Maps"}]);
  assert.deepEqual(links.map(link=>note.slice(link.start,link.end)),
    ["Karte","https://example.org/a_(b)","https://example.net"]);
});

test("unlinking an automatic URL retains literal text",()=>{
  const note="https://example.org";
  assert.deepEqual(getLinks(note,[{start:0,end:note.length,href:null}]),[]);
  assert.equal(getLinks(note,[]).length,1);
});

test("edits inside one link and before another update only the affected ranges",()=>{
  const ranges=[{start:0,end:4,href:"https://first.example/"},{start:5,end:9,href:"https://second.example/"}];
  const edit=replaceText("Nord West",ranges,{start:1,end:3,text:"ü"});
  assert.equal(edit.note,"Nüd West");
  assert.deepEqual(edit.noteLinks,[{...ranges[0],end:3},{...ranges[1],start:4,end:8}]);
  const deleted=replaceText(edit.note,edit.noteLinks,{start:0,end:3,text:""});
  assert.equal(deleted.note," West");
  assert.deepEqual(deleted.noteLinks,[{...ranges[1],start:1,end:5}]);
});

test("invalid ranges and executable URL schemes cannot create links",()=>{
  for(const href of ["javascript:alert(1)","data:text/html,test","file:///tmp/test","not a URL"])
    assert.equal(normalizeHref(href),null);
  assert.deepEqual(normalizeRanges("abcdef",[
    {start:0,end:3,href:"https://example.org"},{start:2,end:4,href:"https://example.net"},
    {start:4,end:5,href:"javascript:alert(1)"},{start:4,end:9,href:"https://example.com"}
  ]),[{start:0,end:3,href:"https://example.org/"}]);
});

test("renaming a URL preserves neighboring hyperlinks and unlinking keeps the new label",()=>{
  const {setLink}=require("../domain/note-links.js");
  const original="https://example.org und Karte";
  const updated=setLink(original,[{start:24,end:29,href:"https://maps.example/"}],{
    start:0,end:19,label:"Tourismusbüro",href:"https://travel.example/"
  });
  assert.equal(updated.note,"Tourismusbüro und Karte");
  assert.deepEqual(getLinks(updated.note,updated.noteLinks).map(link=>link.href),
    ["https://travel.example/","https://maps.example/"]);
  const unlinked=setLink(updated.note,updated.noteLinks,{
    start:0,end:13,label:"Tourismusbüro",href:null
  });
  assert.equal(unlinked.note,updated.note);
  assert.deepEqual(getLinks(unlinked.note,unlinked.noteLinks).map(link=>link.href),["https://maps.example/"]);
});

test("linked pin, lake and river notes remain paired through object updates, backup and sync replay",async()=>{
  const pins=require("../application/pin-operations.js");
  const features=require("../domain/project-features.js");
  const transfer=require("../application/project-transfer.js");
  const {changes}=require("../domain/project-change-journal.js");
  const {replay}=require("../application/project-sync-replay.js");
  const project={
    layers:[{id:"private",name:"Privat"}],
    pins:[{id:"pin",lat:48,lng:9,layerId:"private"}],
    areas:[{id:"lake",kind:"lake",geometry:{type:"Polygon",coordinates:[]},layerId:"private"}],
    rivers:[{id:"river",chains:[[[48,9],[48.1,9.1]]],layerId:"private"}]
  };
  const initial=structuredClone(project);
  const patch={note:"Karte",noteLinks:[{start:0,end:5,href:"https://example.org/"}]};
  pins.updateDetails(project,"pin",patch);
  features.change(project,"area","lake",patch);
  features.change(project,"river","river",patch);
  pins.updateDetails(project,"pin",{note:"🗺 Karte"});
  assert.equal(project.pins[0].noteLinks[0].start,3);
  assert.equal(project.areas[0].noteLinks[0].start,0);
  const restored=transfer.parseProject(transfer.encodeProject(project)).project;
  assert.deepEqual(restored,project);
  const operations=changes(initial,restored).map(op=>({...op,expectedVersion:0}));
  assert.equal(operations.length,3);
  const synced=await replay({project:initial,checkpoint:{cursor:1,versions:{}},
    batches:[{cursor:2,operations}]});
  for(const collection of ["pins","areas","rivers"])
    assert.deepEqual(synced.project[collection],project[collection]);
});

test("notes recognize HTTP, www and email and support explicit app URLs",()=>{
  const text="http://example.org/a, www.example.net. und fred@example.com!";
  assert.deepEqual(getLinks(text,[]).map(link=>link.href),[
    "http://example.org/a","https://www.example.net/","mailto:fred@example.com"
  ]);
  assert.equal(normalizeHref("obsidian://open?vault=Privat"),"obsidian://open?vault=Privat");
  assert.equal(normalizeHref("mailto:fred@example.com"),"mailto:fred@example.com");
  assert.equal(normalizeHref("javascript:alert(1)"),null);
});
