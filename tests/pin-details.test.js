"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
require("../domain/note-links.js");
require("../ui/object-dialog-core.js");
const PinDetails=require("../ui/pin-details.js");
const ops=require("../application/pin-operations.js");
const domain=require("../domain/project-model.js");
function fixture(){
 const events={},elements={};
 for(const id of ["pinPanel","pinNotesBlock","pinUrlBlock","pinNotes","pinUrl","pinUrlButton","pinUrlSave","pinUrlOpen","pinWikipedia","pinWeather","pinWeatherBlock","pinRouteStart","pinRouteTarget","pinRoutingStartBlock","pinRoutingTargetBlock","pinDetailTitle","pinGpxActions"]){
  const el={value:"",textContent:"",replaceChildren(...nodes){this.textContent=nodes.map(node=>node.textContent).join("");},disabled:false,attrs:{},classes:new Set(id==="pinUrlBlock"?["hidden"]:[]),
   addEventListener(name,handler){(events[id]??={})[name]=handler;},
   setAttribute(k,v){this.attrs[k]=v;},
   setCustomValidity(){},reportValidity(){},
   classList:{toggle(name,enabled){if(enabled)this.el.classes.add(name);else this.el.classes.delete(name);},contains(name){return this.el.classes.has(name);}}};
  el.classList.el=el;elements[id]=el;
 }
 let notes=[],urls=[],wiki=0,layout=0;
 const controller=new PinDetails({getElement:id=>elements[id],document:{activeElement:null,createTextNode:textContent=>({textContent}),createTreeWalker:()=>({nextNode:()=>null}),createRange:()=>({})},
  onNote:value=>notes.push(value),onWikipedia:()=>wiki++,onLayout:()=>layout++});
 controller.bind();
 const fire=(id,kind="click",value)=>{if(value!==undefined)elements[id][id==="pinNotes"?"textContent":"value"]=value;events[id][kind]({target:elements[id]});};
 return {controller,elements,fire,notes,urls,get wiki(){return wiki},get layout(){return layout}};
}
test("notes are edited inline without a replacement textarea or save dialog",()=>{
 const f=fixture();f.controller.render({id:"p",note:"Alt",url:""});
 assert.equal(f.elements.pinNotes.textContent,"Alt");
 f.fire("pinNotes","input","Zeile 1\nZeile 2");
 assert.deepEqual(f.notes,["Zeile 1\nZeile 2"]);
 f.controller.render({id:"p",note:"Zeile 1\nZeile 2",url:""});
 assert.equal(f.elements.pinNotes.textContent,"Zeile 1\nZeile 2");
});
test("details persist on existing pin without IndexedDB schema change",()=>{
 const project=domain.defaultProject();
 const p=ops.createPin(project,{id:"a",lat:48,lng:9}, {validatePosition:domain.position,cleanText:domain.cleanText});
 const created=p.createdAt;
 ops.updateDetails(project,"a",{note:"Mehrere\nZeilen",noteLinks:[{start:0,end:7,href:"https://example.org/"}]},{now:()=>"2026-11-12T10:00:00Z"});
 assert.equal(p.note,"Mehrere\nZeilen");
 assert.deepEqual(p.noteLinks,[{start:0,end:7,href:"https://example.org/"}]);
 assert.equal(p.createdAt,created);
 assert.equal(p.updatedAt,"2026-11-12T10:00:00Z");
 assert.equal(ops.updateDetails(project,"missing",{note:"ignored"}),null);
});
test("the pin footer, offline shell and safe iOS font contract exist",()=>{
 const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
 const html=read("index.html"),sw=read("sw.js"),css=read("styles.css");
 const section=html.split('<section id="pinPanel"')[1].split("</section>")[0];
 assert.ok(section.includes('id="pinNotes"'));
 assert.ok(section.includes('class="pin-navigation-row"'));
 assert.equal((section.match(/ disabled/g)||[]).length,0,
   "All three pin routing actions must be enabled");
 assert.match(section,/id="pinRouteWaypoint"[^>]*aria-pressed="false"/);
 assert.match(section,/id="pinRouteStart"[^>]*aria-pressed="false"/);
 assert.match(section,/id="pinRouteTarget"[^>]*data-pin-icon="goal"[^>]*aria-pressed="false"/);
 assert.match(section,/id="pinGpxRoute"[^>]*aria-pressed="false"/);
 assert.match(section,/id="pinGpxExport"[^>]*type="button"/);
 assert.doesNotMatch(html,/id="pinUrl(?:Open|Block|Button)?"/);
 assert.ok(section.includes('id="pinWeather"'));
 assert.match(section,/id="pinWeather"[^>]*aria-pressed="false"/);
 assert.match(css,/#pinPanel \.pin-detail-region #pinNotes\{[^}]*height:145px/);
 assert.match(css,/@media\(max-width:700px\)\{\s*#pinPanel \.pin-detail-region #pinNotes\{font-size:16px/);
 assert.ok(css.includes("@media(hover:none) and (pointer:coarse)"),"iPhone landscape must retain 16px notes");
 assert.ok(sw.includes('"./ui/pin-details.js"'));
 assert.ok(html.indexOf('./ui/pin-details.js')<html.indexOf('./app.js'));
});

test("routing Start/Ziel toggles are exclusive, reversible and leave note contents untouched",()=>{
 const f=fixture();f.controller.render({id:"p",note:"Unverändert",url:""});
 f.fire("pinRouteStart");
 assert.equal(f.controller.routingMode,"start");
 assert.equal(f.elements.pinNotesBlock.classes.has("hidden"),true);
 assert.equal(f.elements.pinRoutingStartBlock.classes.has("hidden"),false);
 assert.equal(f.elements.pinRoutingTargetBlock.classes.has("hidden"),true);
 assert.equal(f.elements.pinRouteStart.attrs["aria-pressed"],"true");
 assert.equal(f.elements.pinDetailTitle.textContent,"Routing Start");
 f.fire("pinRouteTarget");
 assert.equal(f.controller.routingMode,"target");
 assert.equal(f.elements.pinRoutingStartBlock.classes.has("hidden"),true);
 assert.equal(f.elements.pinRoutingTargetBlock.classes.has("hidden"),false);
 assert.equal(f.elements.pinRouteStart.attrs["aria-pressed"],"false");
 assert.equal(f.elements.pinRouteTarget.attrs["aria-pressed"],"true");
 assert.equal(f.elements.pinDetailTitle.textContent,"Routing Ziel");
 f.fire("pinRouteTarget");
 assert.equal(f.controller.routingMode,null);
 assert.equal(f.elements.pinNotesBlock.classes.has("hidden"),false);
 assert.equal(f.elements.pinNotes.textContent,"Unverändert");
 assert.equal(f.elements.pinDetailTitle.textContent,"Pin Notizen");
 assert.equal(f.notes.length,0,"Routing toggles never persist or mutate pin notes");
});
test("weather and routing modes remain exclusive and pin changes clear routing state",()=>{
 const f=fixture();f.controller.render({id:"p",note:"P",url:""});
 f.fire("pinRouteStart");f.fire("pinWeather");
 assert.equal(f.controller.weatherMode,true);
 assert.equal(f.controller.routingMode,null);
 assert.equal(f.elements.pinRoutingStartBlock.classes.has("hidden"),true);
 assert.equal(f.elements.pinWeatherBlock.classes.has("hidden"),false);
 f.fire("pinRouteTarget");
 assert.equal(f.controller.weatherMode,false);
 assert.equal(f.controller.routingMode,"target");
 assert.equal(f.elements.pinWeatherBlock.classes.has("hidden"),true);
 f.controller.render({id:"other",note:"Other",url:""});
 assert.equal(f.controller.routingMode,null);
 assert.equal(f.elements.pinRouteTarget.attrs["aria-pressed"],"false");
 assert.equal(f.elements.pinNotesBlock.classes.has("hidden"),false);
});
