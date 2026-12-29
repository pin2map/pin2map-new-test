"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const transfer=require("../application/project-transfer.js");
function base(){
  return {layers:[{id:"private",name:"Privat",color:"#808080",visible:true},
    {id:"work",name:"Arbeit",color:"#123456",visible:true}],
    pins:[{id:"pinA",lat:50.1,lng:8.7,name:"Frankfurt",layerId:"work",note:"Behalten"}],
    areas:[{id:"areaA",name:"Gebiet",layerId:"work",kind:"area",
      geometry:{type:"Polygon",coordinates:[[[8,50],[9,50],[9,51],[8,50]]]},note:"",url:""}],
    rivers:[{id:"riverA",name:"Fluss",layerId:"work",
      chains:[[[50,8],[51,9]]],note:"",url:""}],
    favorites:[{id:"fav1",name:"Favorit",lat:50,lng:8}],
    viewport:{lat:51,lng:9,zoom:8},allowGeocode:true,basemap:"street",
    geoCache:{q:{time:1,results:[]}}};
}
test("full pin2map NEW round trip preserves all project collections, metadata, favorites and viewport",()=>{
  const state=base();
  const saved=transfer.encodeProject(state);
  const result=transfer.parseProject(saved,"archive.pin2map");
  assert.deepEqual(result.project,state);
  assert.equal(result.legacy,false);
  assert.equal(JSON.parse(saved).format,"pin2map-new");
});
test("merge preserves original data and remaps colliding IDs and layers",()=>{
  const one=base(),two=base();
  const merged=transfer.merge(one,two);
  assert.equal(merged.pins.length,2);
  assert.equal(merged.areas.length,2);
  assert.equal(merged.rivers.length,2);
  assert.equal(merged.favorites.length,2);
  assert.equal(merged.layers.length,3);
  assert.equal(new Set(merged.pins.map(p=>p.id)).size,2);
  assert.equal(new Set(merged.areas.map(p=>p.id)).size,2);
  assert.equal(merged.pins[0].layerId,"work");
  assert.notEqual(merged.pins[1].layerId,"work");
  assert.deepEqual(one,base());
});
test("legacy .pin2map reads resolved coordinates and reports unresolved entries without embedding raw sources",()=>{
  const file={format:"pin2map",version:1,
    list:"# 📍 [Red] Reise\n50.1122, 8.6821 (Frankfurt)\n@Schwarzwald (Gebiet)\nBerlin\n",
    cache:{source:"keep"},categoryVisibility:{Reise:false},rivers:[{name:"old",chains:[]}]};
  const result=transfer.parseProject("PIN2MAP\n"+JSON.stringify(file),"reise.pin2map");
  assert.equal(result.legacy,true);
  assert.equal(result.project.pins.length,1);
  assert.equal(result.project.pins[0].name,"Frankfurt");
  assert.equal(result.project.pins[0].lat,50.1122);
  assert.equal(result.project.layers[1].name,"Reise");
  assert.equal(result.project.layers[1].visible,false);
  assert.equal(result.unresolved,2);
  assert.equal(result.project.legacySources,undefined);
  const roundTrip=transfer.parseProject(transfer.encodeProject(result.project));
  assert.equal(roundTrip.project.legacySources,undefined);
  assert.doesNotMatch(transfer.encodeProject(result.project),/"legacySources"|"original"/);
});
test("never silently accept malformed or unsupported project files",()=>{
  assert.throws(()=>transfer.parseProject('{"x":true}'),/Unbekanntes/);
  assert.throws(()=>transfer.parseProject('not JSON'),/Ungültige/);
  const project=base();project.pins[0].lat=1234;
  assert.throws(()=>transfer.encodeProject(project),/Koordinaten/);
  const absent=base();absent.layers=absent.layers.filter(x=>x.id!=="private");
  assert.throws(()=>transfer.encodeProject(absent),/private Ebene/);
});
test("GPX export uses coordinates and escapes labels",()=>{
  const state=base();state.pins[0].name='A & <B>';
  const xml=transfer.encodeGpx(state);
  assert.match(xml,/<wpt lat="50.1" lon="8.7"><name>A &amp; &lt;B&gt;<\/name><\/wpt>/);
  assert.match(xml,/<trkpt lat="50" lon="8">/);
  assert.doesNotMatch(xml,/fav1|Gebiet/);
});
test("new GPX input contains strict waypoints and tracks",()=>{
  class Elem{
    constructor(tag,attrs={},children=[],text=""){
      this.tag=tag;this.attrs=attrs;this.children=children;
      this.textContent=text;this.localName=tag;
    }
    getAttribute(k){return this.attrs[k]??null;}
    getElementsByTagNameNS(ns,name){
      const descend=element=>element.children.flatMap(child=>
        [...(child.tag===name?[child]:[]),...descend(child)]);
      return descend(this);
    }
  }
  const root=new Elem("gpx",{},[
    new Elem("wpt",{lat:"49.1",lon:"8.4"},[new Elem("name",{},[],"Wegpunkt")]),
    new Elem("trk",{},[
      new Elem("name",{},[],"Weg"),
      new Elem("trkseg",{},[
        new Elem("trkpt",{lat:"49",lon:"8"},[new Elem("ele",{},[],"260")]),
        new Elem("trkpt",{lat:"50",lon:"9"},[new Elem("ele",{},[],"78")])
      ])
    ])
  ]);
  class Parser{
    parseFromString(){
      return {
        documentElement:root,
        getElementsByTagName:()=>[],
        getElementsByTagNameNS:(ns,name)=>root.getElementsByTagNameNS(ns,name)
      };
    }
  }
  const read=transfer.gpxRead("<gpx/>",Parser);
  assert.equal(read.project.pins.length,0);
  assert.equal(read.project.rivers.length,1);
  assert.deepEqual(read.project.rivers[0].chains,[[[49,8],[50,9]]]);
  assert.equal(read.project.rivers[0].waypoints[0].name,"Wegpunkt");
});

test("predecessor cache rehydrates named pins, polygons and drawn rivers offline",()=>{
  const polygon={type:"Polygon",coordinates:[[[8,50],[9,50],[9,51],[8,50]]]};
  const doc={format:"pin2map",version:1,
    list:"# 📍 [Red] Reise\\nFrankfurt (Stadt)\\n@Spessart (Wald)\\nBlaue Donau\\n",
    cache:{
      "Frankfurt (Stadt)":{kind:"pin",lat:50.11,lon:8.68,note:"Notiz",
        pinUrl:"https://example.org",createdAt:"2025-12-01"},
      "@Spessart (Wald)":{kind:"area",geometry:polygon}
    },
    rivers:[{name:"Donau",chains:[[[48.1,11.1],[48.2,11.2]]]}]};
  // Use actual predecessor list newlines.
  doc.list=doc.list.replaceAll("\\n","\n");
  const result=transfer.parseProject(JSON.stringify(doc),"reise.pin2map");
  assert.equal(result.project.pins.length,1);
  assert.equal(result.project.pins[0].name,"Stadt");
  assert.equal(result.project.pins[0].note,"Notiz");
  assert.equal(result.project.areas.length,1);
  assert.deepEqual(result.project.areas[0].geometry,polygon);
  assert.equal(result.project.rivers.length,1);
  assert.equal(result.project.rivers[0].name,"Donau");
  assert.equal(result.unresolved,1);
});

test("visible-only export excludes hidden layers, pins, geometry and favorites",()=>{
  const state=base();
  state.layers[1].visible=false;
  const filtered=transfer.exportSubset(state,{visible:true});
  assert.equal(filtered.pins.length,0);
  assert.equal(filtered.areas.length,0);
  assert.equal(filtered.rivers.length,0);
  assert.equal(filtered.favorites.length,0);
  assert.equal(filtered.layers.length,1);
  const everything=transfer.exportSubset(state,{visible:false});
  assert.equal(everything.pins.length,1);
  assert.equal(everything.favorites.length,1);
});
test("all NEW exports drop legacy backup source even when unresolved entries were present",()=>{
  const state=base();
  state.legacySources=[{filename:"old.pin2map",
    original:{payload:"a".repeat(2000)},unresolved:["@Unbekannt"]}];
  const full=transfer.exportSubset(state);
  assert.equal(full.legacySources,undefined);
  assert.equal(state.legacySources.length,1);
  const json=transfer.encodeProject(state);
  assert.doesNotMatch(json,/legacySources|@Unbekannt|old.pin2map/);
  assert.ok(json.length<1500,"compact export excludes predecessor backup");
  assert.equal(transfer.parseProject(json).project.legacySources,undefined);
  assert.equal(transfer.merge(base(),state).legacySources,undefined);
});
test("GPX start-pin import creates an attached route at first trackpoint",()=>{
  class Element{
    constructor(name,attrs={},children=[],content=""){
      this.localName=name;this.attrs=attrs;this.children=children;this.textContent=content;
    }
    getAttribute(k){return this.attrs[k]??null;}
    getElementsByTagNameNS(ns,name){
      const descend=el=>el.children.flatMap(c=>[
        ...(c.localName===name?[c]:[]),...descend(c)]);
      return descend(this);
    }
  }
  const points=Array.from({length:353},(_,i)=>
    new Element("trkpt",{lat:String(43.756605+i*.00001),lon:String(4.83463+i*.00001)}));
  const root=new Element("gpx",{},[new Element("trk",{},[
    new Element("name",{},[],"GPSies Track"),
    new Element("trkseg",{},points)
  ])]);
  class Parser{parseFromString(){return{
    documentElement:root,getElementsByTagName:()=>[],
    getElementsByTagNameNS:(ns,name)=>root.getElementsByTagNameNS(ns,name)
  };}}
  const data=transfer.gpxRead("<gpx/>",Parser,
    {filename:"PV_Tour_4.gpx"});
  assert.equal(data.project.rivers.length,1);
  assert.equal(data.project.pins.length,0);
  const track=data.project.rivers[0];
  assert.equal(track.name,"PV_Tour_4");
  assert.equal(track.chains[0].length,353);
  root.children.unshift(
    new Element("wpt",{lat:"44",lon:"5"},[new Element("name",{},[],"Start")]),
    new Element("wpt",{lat:"45",lon:"6"},[new Element("name",{},[],"Zwischenpunkt")])
  );
  const hike=transfer.gpxRead("<gpx/>",Parser,{filename:"Tour.gpx",startPinOnly:true}).project;
  assert.equal(hike.pins.length,1);
  assert.deepEqual([hike.pins[0].lat,hike.pins[0].lng],[44,5]);
  assert.equal(hike.pins[0].gpxAttachment.chains[0].length,353);
  assert.equal(transfer.gpxRead("<gpx/>",Parser).project.rivers[0].waypoints.length,2);
  const restored=transfer.parseProject(transfer.encodeProject(data.project));
  assert.deepEqual(restored.project.rivers[0],track);
  const exported=transfer.encodeGpx(restored.project);
  assert.equal((exported.match(/<trkpt /g)||[]).length,353);
  assert.doesNotMatch(exported,/<wpt lat="43.756605" lon="4.83463">/);
});
test("UI never launches share sheet from a download-only export",()=>{
  const fs=require("node:fs"),path=require("node:path");
  const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
  const html=fs.readFileSync(path.join(__dirname,"../index.html"),"utf8");
  const download=fs.readFileSync(path.join(__dirname,"../ui/project-transfer-controller.js"),"utf8");
  assert.doesNotMatch(download.slice(download.indexOf("    download("),download.indexOf("    async exportRecovery()")),/share|handOffProjectFile/);
  assert.match(download,/link\.download=name/);
  assert.match(html,/name="transferScope" value="visible"/);
  assert.doesNotMatch(html,/id="transferImportHike"/);
  const actions=fs.readFileSync(path.join(__dirname,"../ui/pin-gpx-actions.js"),"utf8");
  assert.match(actions,/pin\?\.gpxAttachment/);
  assert.match(actions,/toggle\(\)/);
  assert.match(app,/onTrackDownload/);
});

test("import and export ignore empty layers but keep private and all occupied layers",()=>{
 const project=base();
 project.layers.push({id:"empty",name:"Leere Ebene",visible:true,color:"#123456"});
 project.layers.push({id:"hidden-empty",name:"Versteckte Leere",visible:false,color:"#123456"});
 project.layers.push({id:"area-only",name:"Nur Fläche",visible:true,color:"#123456"});
 project.areas.push({id:"areaB",name:"Fläche",kind:"area",layerId:"area-only",
   geometry:{type:"Polygon",coordinates:[[[8,50],[9,50],[9,51],[8,50]]] }});
 const encoded=transfer.encodeProject(project);
 const round=transfer.parseProject(encoded).project;
 assert.deepEqual(round.layers.map(l=>l.id),["private","work","area-only"]);
 assert.equal(round.areas.length,2);
 assert.equal(round.pins.length,1);
 assert.deepEqual(project.layers.map(l=>l.id),["private","work","empty","hidden-empty","area-only"],
   "export must not mutate the user's project");
 const visible=transfer.exportSubset(project,{visible:true});
 assert.deepEqual(visible.layers.map(l=>l.id),["private","work","area-only"]);
 const merged=transfer.merge(base(),project);
 assert.ok(!merged.layers.some(l=>l.name==="Leere Ebene"||l.name==="Versteckte Leere"));
 assert.equal(merged.areas.length,3);
});
test("private layer is retained in an otherwise empty imported project",()=>{
 const project={layers:[{id:"private",name:"Privat",visible:true},
   {id:"empty",name:"Test",visible:true}],pins:[],areas:[],rivers:[],favorites:[]};
 assert.deepEqual(transfer.parseProject(transfer.encodeProject(project)).project.layers.map(l=>l.id),["private"]);
});

test("iPad file picker does not pre-filter .pin2map or .gpx files",()=>{
 const fs=require("node:fs"),path=require("node:path");
 const html=fs.readFileSync(path.join(__dirname,"../index.html"),"utf8");
 const app=fs.readFileSync(path.join(__dirname,"../ui/project-transfer-controller.js"),"utf8");
 const input=html.match(/<input[^>]*id="transferFileInput"[^>]*>/)?.[0];
 assert.ok(input,"import input exists");
 assert.doesNotMatch(input,/\saccept=/,"native iPad file chooser must not gray out custom extension");
 assert.match(app,/file\.size>50\*1024\*1024/,"size guard remains in the transfer UI controller");
 assert.match(app,/this\.transfer\.parseProject\(contents,file\.name\)/,
   "invalid files are rejected by content parser after selection");
 assert.match(app,/this\.transfer\.gpxRead\(contents/);
});

test("add import places every pin, area and river in ONE new file-named layer",()=>{
  const current=base(),incoming=base();
  incoming.pins.push({id:"second",name:"Start mit GPX",lat:48,lng:9,layerId:"private",
    gpxAttachment:{filename:"Tour.gpx",chains:[[[48,9],[48.1,9.1]]] }});
  incoming.viewport={lat:1,lng:2,zoom:3};incoming.basemap="topo";
  incoming.favorites.push({id:"newFav",name:"Other favorite"});
  const copy=JSON.parse(JSON.stringify(current));
  const merged=transfer.addInNewLayer(current,incoming,"Wanderung 2.0.PIN2MAP");
  const target=merged.layers.find(l=>l.name==="Wanderung 2.0");
  assert.ok(target);
  assert.equal(merged.layers.length,current.layers.length+1);
  assert.equal(merged.pins.length,current.pins.length+incoming.pins.length);
  assert.equal(merged.areas.length,current.areas.length+incoming.areas.length);
  assert.equal(merged.rivers.length,current.rivers.length+incoming.rivers.length);
  for(const kind of ["pins","areas","rivers"]){
    for(const obj of merged[kind].slice(current[kind].length))assert.equal(obj.layerId,target.id);
    assert.equal(new Set(merged[kind].map(o=>o.id)).size,merged[kind].length);
  }
  assert.deepEqual(merged.pins[0],current.pins[0]);
  assert.deepEqual(merged.favorites,current.favorites);
  assert.deepEqual(merged.viewport,current.viewport);
  assert.equal(merged.basemap,current.basemap);
  assert.deepEqual(current,copy,"add must not mutate the existing project");
  assert.equal(merged.pins.at(-1).gpxAttachment.filename,"Tour.gpx");
});
test("repeated file imports use distinct layer names and remap IDs",()=>{
  let state=base();
  state=transfer.addInNewLayer(state,base(),"PV_Tour_4.gpx");
  state=transfer.addInNewLayer(state,base(),"PV_Tour_4.gpx");
  assert.deepEqual(state.layers.slice(0,3).map(l=>l.name),["Privat","PV_Tour_4.gpx (2)","PV_Tour_4.gpx"]);
  assert.equal(new Set([...state.layers,...state.pins,...state.areas,...state.rivers].map(x=>x.id)).size,
    state.layers.length+state.pins.length+state.areas.length+state.rivers.length);
});
test("add does not create a blank layer for a project without geographic objects",()=>{
  const empty={layers:[{id:"private",name:"Privat"}],pins:[],areas:[],rivers:[],favorites:[]};
  assert.throws(()=>transfer.addInNewLayer(base(),empty,"empty.pin2map"),/keine Pins, Flächen oder Flüsse/);
});
test("full replacement retains imported favorites and view, without remapping objects",()=>{
  const imported=base();
  imported.basemap="topo";imported.viewport={lat:40,lng:-3,zoom:11};
  imported.pins[0].name="Aus importierter Datei";
  const restored=transfer.parseProject(transfer.encodeProject(imported)).project;
  assert.deepEqual(restored,imported);
  assert.equal(restored.pins[0].id,"pinA");
  assert.equal(restored.favorites[0].id,"fav1");
});
test("UI explicitly distinguishes replace from add-in-one-layer",()=>{
 const fs=require("node:fs"),path=require("node:path");
 const app=fs.readFileSync(path.join(__dirname,"../ui/project-transfer-controller.js"),"utf8");
 const session=fs.readFileSync(path.join(__dirname,"../application/project-transfer-session.js"),"utf8");
 const html=fs.readFileSync(path.join(__dirname,"../index.html"),"utf8");
 assert.match(app,/this\.pending=\{\.\.\.result,filename\}/);
 assert.match(session,/this\.transfer\.addInNewLayer\(previous,incoming,filename,options\)/);
 assert.match(html,/id="transferAdd"[^>]*>Hinzufügen: Neue Ebene mit Importnamen/);
 assert.match(html,/id="transferReplace"[^>]*>Alles ersetzen: Gesamtes Projekt laden/);
});

test("routing sets retain their layers and remap their endpoint and cached leg IDs on import",()=>{
  const source=base();
  source.layers.push({id:"routing",name:"Reisen",color:"#1764bf",visible:true});
  source.pins.push({id:"pinB",lat:51,lng:9,layerId:"work",name:"Ziel"});
  const plan={startId:"pinA",targetId:"pinB",waypointIds:[],profile:"fast",order:"fixed"};
  const view={variants:[{legs:[{fromId:"pinA",toId:"pinB"}]}],transitJourneys:[]};
  source.routingSets=[{id:"saved",name:"Frankfurt → Ziel",layerId:"routing",
    routing:{plan,mode:"car",activeProfiles:{},views:[["car:fast:0:standard",view]]},guides:{}}];
  const parsed=transfer.parseProject(transfer.encodeProject(source)).project;
  assert.ok(parsed.layers.some(layer=>layer.id==="routing"));
  for(const result of [transfer.merge(base(),parsed),transfer.addInNewLayer(base(),parsed,"Reisen")]){
    const [set]=result.routingSets;
    const savedPlan=set.routing.plan;
    assert.notEqual(savedPlan.startId,"pinA");
    assert.notEqual(savedPlan.targetId,"pinB");
    assert.equal(result.pins.find(pin=>pin.id===savedPlan.targetId).name,"Ziel");
    assert.ok(result.layers.some(layer=>layer.id===set.layerId));
    assert.deepEqual(set.routing.views[0][1].variants[0].legs[0],{fromId:savedPlan.startId,toId:savedPlan.targetId});
  }
});

test("Obsidian import reads complete pin blocks and links to the source note",()=>{
  const link="obsidian://open?vault=Reisen&file=Frankreich%2FTour.md";
  const markdown=[
    "# Tagebuch","![[Foto.jpg]]","",
    "#### Hafen","48.1, -9.2","03.12.2026 • 12:34","https://example.org/alt",
    "Am Wasser","","Zweite Zeile","","---",
    "Text zwischen den Pins","#### Ohne Koordinaten","anderer Text",
    "#### Markt","49, 9.3","04.12.2026 • 09:10","Markttag","","---","Text danach",
    "#### Unvollständig","50, 9","04.12.2026 • 10:11","Ohne Ende"
  ].join("\r\n");
  const {filename,project}=transfer.obsidianRead(markdown,link);
  assert.equal(filename,"Tour");
  assert.deepEqual(project.pins.map(({id,layerId,...pin})=>pin),[
    {name:"Hafen",lat:48.1,lng:-9.2,createdAt:new Date(2026,11,3,12,34).toISOString(),
      note:"Am Wasser\n\nZweite Zeile\n\nObsidian-Quelle",noteLinks:[{start:25,end:40,href:link}]},
    {name:"Markt",lat:49,lng:9.3,createdAt:new Date(2026,11,4,9,10).toISOString(),
      note:"Markttag\n\nObsidian-Quelle",noteLinks:[{start:10,end:25,href:link}]}
  ]);
  assert.doesNotThrow(()=>transfer.safeProject(project));
});

test("Obsidian import rejects invalid source links and ignores fenced examples and invalid blocks",()=>{
  const block="#### Hafen\n48, 9\n03.12.2026 • 12:34\nText\n\n---";
  const link="obsidian://open?vault=Reisen&file=Tour";
  assert.throws(()=>transfer.obsidianRead(block,"https://example.org"),/Obsidian-Link/);
  assert.throws(()=>transfer.obsidianRead(block,"obsidian://new?vault=Reisen&file=Tour"),/Obsidian-Link/);
  for(const sample of ["```md\n"+block+"\n```",block.replace("48, 9","91, 9"),
    block.replace("03.12.","31.02."),block.replace("\n\n---","\n---")]){
    assert.throws(()=>transfer.obsidianRead(sample,link),/vollständigen Pin-Blöcke/);
  }
});


test("restore a valid pin2map backup larger than the individual GPX import limit",async()=>{
  const project=base();
  const sourceGpx="x".repeat(26*1024*1024);
  project.pins=Array.from({length:2},(_,i)=>({...project.pins[0],id:"pin"+i,
    gpxAttachment:{sourceGpx,chains:[[[50,8],[50.1,8.1]]]}}));
  const file=transfer.encodeProject(project);
  assert.ok(Buffer.byteLength(file)>50*1024*1024);
  const Controller=require("../ui/project-transfer-controller.js");
  const controller=new Controller({document:{},transfer});
  const restored=await controller.read({name:"Sicherung.pin2map",size:Buffer.byteLength(file),text:async()=>file});
  assert.deepEqual(restored.project.pins,project.pins);
});

test("visible-only backup honours layer object filters and full backup retains all objects",()=>{
  const project=base();
  const layer=project.layers.find(layer=>layer.id===project.pins[0].layerId);
  layer.visible=true;
  layer.objectVisibility="waters";
  assert.equal(transfer.exportSubset(project,{visible:true}).pins.some(pin=>pin.layerId===layer.id),false);
  assert.equal(transfer.parseProject(transfer.encodeProject(project)).project.pins.length,project.pins.length);
});

test("layer export includes hidden object types in the selected layer and excludes other layers",()=>{
  const project=base();
  const layerId=project.pins[0].layerId;
  project.layers.find(layer=>layer.id===layerId).objectVisibility="waters";
  const selected=transfer.exportSubset(project,{layerId,mapMode:"rivers"});
  assert.deepEqual(selected.pins,project.pins.filter(pin=>pin.layerId===layerId));
  assert.deepEqual(selected.areas,project.areas.filter(area=>area.layerId===layerId));
  assert.deepEqual(selected.rivers,project.rivers.filter(river=>river.layerId===layerId));
  assert.ok(selected.layers.every(layer=>layer.id==="private"||layer.id===layerId));
  assert.equal(transfer.exportSubset(project,{visible:true,mapMode:"rivers"}).pins.length,0);
});

test("framed Obsidian notes retain Markdown rules and apparent metadata through import",()=>{
  const link="obsidian://open?vault=Reisen&file=Tour";
  const body="## Titel\n\n**Text**\n\n---\n\n#### Kein neuer Pin\n48, 9\n03.12.2026 • 12:34\n\n\n";
  const lines=body.split("\n").length;
  const markdown="---\n#### Hafen\n48, 9\n03.12.2026 • 12:34\n<!-- pin2map-note-lines:"+lines+" -->\n"+body;
  const {project}=transfer.obsidianRead(markdown,link);
  assert.equal(project.pins.length,1);
  const [pin]=project.pins;
  assert.equal(pin.note,body+"\n\nObsidian-Quelle");
  assert.equal(pin.note.slice(pin.noteLinks[0].start,pin.noteLinks[0].end),"Obsidian-Quelle");
});
