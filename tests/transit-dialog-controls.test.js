"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const source=file=>fs.readFileSync(path.join(__dirname,"..",file),"utf8");
test("Transit controls use date, clock, now, departure/arrival, and explicit search in that order",()=>{
 const html=source("index.html");
 const section=html.slice(html.indexOf('<div class="transit-controls">'),html.indexOf('<div id="transitSearchActivity"'));
 const ids=["transitDate","transitClock","transitNow","transitWhen","transitSearch"];
 const positions=ids.map(id=>section.indexOf('id="'+id+'"'));
 assert.ok(positions.every(x=>x>=0));
 assert.deepEqual(positions,[...positions].sort((a,b)=>a-b));
 assert.match(section,/<option value="depart">Abfahrt<\/option><option value="arrive">Ankunft<\/option>/);
 assert.doesNotMatch(section,/option value="now"|Bitte wählen|Abfahrt ab|Ankunft bis/);
});
test("Transit mode and date/time changes never start the route search",()=>{
 const panel=source("ui/transit-route-panel.js");
 assert.match(panel,/field\.addEventListener\("change",update\)/);
 assert.match(panel,/this\.el\("transitSearch"\)\.addEventListener\("click"/);
 assert.equal((panel.match(/this\.onSearch\(\)/g)||[]).length,1);
});
test("Date and clock support a sustained touch or pointer press",()=>{
 const panel=source("ui/transit-route-panel.js");
 assert.match(panel,/pointerdown/);
 assert.match(panel,/pointercancel/);
 assert.match(panel,/pointermove/);
 assert.match(panel,/650\)/);
 assert.match(panel,/longPress\(dayInput\.parentElement/);
 assert.match(panel,/longPress\(nativeTime\.parentElement/);
});
test("Changing fields never requests a search and departure mode is initial state",()=>{
 const session=source("application/car-route-session.js");
 assert.match(session,/transitQuery=\{time:Date\.now\(\),arriveBy:false,when:"depart"\}/);
 assert.match(session,/setTransitQuery\(query\)\{[\s\S]*?this\.transitQuery=\{\.\.\.query\};this\.publish\(\);/);
 assert.doesNotMatch(session,/when==="now"/);
});
test("Search button has larger gap from the arrival/departure select",()=>{
 const css=source("styles.css");
 assert.match(css,/#app \.transit-route-active #transitSearch\{[^}]*margin-left:10px/);
});

test("iPad touch viewport inherits fixed document and disabled top-edge blur",()=>{
 const css=source("styles.css");
 assert.match(css,/@media \(hover:none\) and \(pointer:coarse\)\{/);
 assert.doesNotMatch(css,/@media \(max-width:430px\) and \(hover:none\) and \(pointer:coarse\)\{/);
 assert.match(css,/#app::before,#app::after\{\s*content:none!important/);
 assert.match(css,/#app\{\s*position:fixed!important/);
});
test("departure or arrival mode leaves more visible space before magnifier",()=>{
 const css=source("styles.css");
 assert.match(css,/grid-template-columns:minmax\(0,1\.15fr\) minmax\(0,\.72fr\) var\(--route-control-size\) minmax\(0,1fr\) calc\(var\(--route-control-size\) \+ 10px\)/);
});
