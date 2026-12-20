"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const css=fs.readFileSync(path.join(__dirname,"..","styles.css"),"utf8");
const rule=selector=>{
  const start=css.indexOf(selector+"{");
  assert.ok(start>=0,"missing CSS block: "+selector);
  return css.slice(start+selector.length+1,css.indexOf("}",start));
};
test("pin editor shared selector owns all compact action dimensions",()=>{
  assert.ok(css.includes("#pinPanel button:is(#deletePin,#movePin,#closePin,#showPinLayer,#pinLayerTrigger,#pinWikipedia),"));
});
test("delete action remains available and the footer OK is size-token driven",()=>{
  const del=rule("#pinPanel #deletePin.p2m-icon-control");
  const ok=rule("#pinPanel .pin-actions #closePin.pin-ok-button");
  assert.ok(del.includes("--p2m-button-bg:#bc2837;--p2m-button-ink:#fff"));
  assert.ok(ok.includes("background:var(--p2m-confirm-background)!important;color:#245b30!important"));
  const html=fs.readFileSync(path.join(__dirname,"..","index.html"),"utf8");
  assert.ok(!html.includes('id="pinCreated"')&&!html.includes('id="pinUpdated"'));
  assert.ok(html.includes('id="deletePin"'));
  assert.doesNotMatch(html,/id="cancelPin"/);
  assert.match(html,/id="deletePin"[^>]*data-pin-icon="map-pin-off"/);
});
