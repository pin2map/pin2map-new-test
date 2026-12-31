"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const marker=require("../ui/pin-marker-view.js");
const read=name=>fs.readFileSync(path.join(__dirname,"..",name),"utf8");
test("compact 30x40 pin retains three status sectors and a transparent 52x56 hitbox",()=>{
 const pin={id:"p",name:"Test",categoryId:"city",note:"Eine Notiz",noteLinks:[{start:0,end:4,href:"obsidian://note/a"}],gpxKey:"track",noteImages:[null,null,{href:"https://example.org/a"}]};
 const look=marker.appearance({pin,color:"#2474b7",selected:true});
 assert.match(look.html,/pin-marker selected/);
 assert.match(look.html,/viewBox="0 0 30 40"/);
 for(const type of ["note","url","image"])assert.ok(look.html.includes("pin-sector-"+type));
 assert.match(look.html,/stroke="#fff"/);
 assert.match(look.html,/fill="#d94f55"/);
 assert.match(look.html,/fill="#2979d1"/);
 assert.ok(look.html.includes('fill="var(--p2m-transfer-green)"'));
 assert.ok(!look.html.includes("pin-status-column"));
 const css=read("styles.css");
 assert.match(css,/\.pin-marker\{[^}]*width:30px;height:40px/);
 assert.match(read("map-adapter-leaflet.js"),/iconSize:\[52,56\],iconAnchor:\[26,39\]/);
 assert.doesNotMatch(css,/#map \.leaflet-marker-icon\.pin-icon\{[^}]*background:rgba\(255,224,0,\.55\)/);
 assert.match(read("map-adapter-leaflet.js"),/iconAnchor:\[0,47\]/);
});
test("note, link and gallery content maps to the corresponding sector colors",()=>{
 const fills={note:"#d94f55",url:"#2979d1",image:"var(--p2m-transfer-green)"};
 for(let mask=0;mask<8;mask++){
  if((mask&2)&&!(mask&1))continue; // A link always has visible note text.
  const pin={id:"p",note:mask&1?"Notiz":"",noteLinks:mask&2?[{start:0,end:5,href:"mailto:a@example.org"}]:[],
   noteImages:mask&4?[null,{href:"https://example.org/a"},null]:undefined};
  const flags=marker.statusFlags(pin);
  assert.deepEqual(flags,{note:!!(mask&1),url:!!(mask&2),image:!!(mask&4)});
  const html=marker.appearance({pin,color:"#333333"}).html;
  for(const [type,active] of Object.entries(flags)){
   const re=new RegExp('class="pin-sector-'+type+'"[^>]*fill="([^"]+)"');
   const match=html.match(re);
   assert.ok(match,"sector always present "+type);
   assert.equal(match[1],active?fills[type]:"#e8edf2");
  }
  assert.ok(!html.includes("pin-status-badge"));
 }
});
test("a newly imported attached GPX route does not occupy the gallery sector",()=>{
 const pin={id:"p",name:"PV_Tour_4",note:"",url:"",
  gpxAttachment:{filename:"PV_Tour_4.gpx",chains:[[[48,9],[48.1,9.1]]]}};
 const flags=marker.statusFlags(pin);
 assert.deepEqual(flags,{note:false,url:false,image:false});
 const html=marker.appearance({pin,color:"#326cc2"}).html;
 assert.match(html,/class="pin-sector-image"[^>]*fill="#e8edf2"/);
 assert.match(html,/class="pin-sector-note"[^>]*fill="#e8edf2"/);
 assert.match(html,/class="pin-sector-url"[^>]*fill="#e8edf2"/);
});
test("optional GPX row and weather link are isolated from persistence",()=>{
 const html=read("index.html"),details=read("ui/pin-details.js"),css=read("styles.css");
 assert.match(html,/id="pinGpxActions" class="pin-gpx-actions hidden"/);
 assert.doesNotMatch(html,/id="pinWeatherBlock"/);
 assert.match(html,/id="pinMobileNoteEditor" class="pin-note-editor hidden"/);
 assert.doesNotMatch(html,/id="pinNoteInsertDate"/);
 assert.doesNotMatch(html,/id="pinNoteInsertTime"/);
 assert.match(details,/https:\/\/weather\.apple\.com/);
 assert.match(details,/pin\.gpxKey\|\|pin\.gpxTrackId/);
 assert.match(css,/#pinPanel \.pin-gpx-actions/);
 assert.match(css,/#pinPanel button:is\(\[aria-expanded="true"\],\[aria-pressed="true"\],\.is-active\)/);
});

test("every internal pin-dialog view has a shared, device-independent blue open state",()=>{
 const css=read("styles.css"),html=read("index.html"),deleteUI=read("ui/pin-delete-dialog.js");
 const commonDelete=read("ui/object-delete-dialog.js");
 assert.match(css,/#pinPanel button:is\(\[aria-expanded="true"\],\[aria-pressed="true"\],\.is-active\)/);
 assert.match(css,/#pinPanel #deletePin\.p2m-icon-control\[aria-expanded="true"\]/);
 assert.match(css,/--p2m-button-bg:#1764bf;--p2m-button-ink:#fff;--p2m-button-border:#1764bf/);
 assert.match(html,/id="deletePin"[^>]*aria-haspopup="dialog"[^>]*aria-controls="deleteDialog"[^>]*aria-expanded="false"/);
 assert.match(deleteUI,/extends Base/);
 assert.match(commonDelete,/setOpened\(true\)/);
 assert.match(commonDelete,/const onClose=\(\)=>\{\s*setOpened\(false\)/);
 assert.match(css,/#deleteDialog\{[^}]*background-color:var\(--p2m-pin-dialog-surface\)/);
 assert.match(css,/#pinPanel\{[^}]*background:var\(--p2m-pin-dialog-surface\)/);
 assert.match(css,/:root\{--p2m-pin-dialog-surface:#f7f8fa\}/);
});
