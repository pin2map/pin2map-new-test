"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const css=fs.readFileSync(path.resolve(__dirname,"../styles.css"),"utf8");
test("notice is centered below the shared scale position",()=>{
  const uncommented=css.replace(/\/\*[\s\S]*?\*\//g,"");
  assert.match(uncommented,/\.notice\{top:calc\(var\(--p2m-map-scale-top\) \+ 30px\)\}/);
  assert.equal((uncommented.match(/\.notice\{[^{}]*top:/g)||[]).length,1,
    "the notice should have one vertical owner");
  assert.match(uncommented,/\.notice\{position:absolute;z-index:1400;left:50%;transform:translateX\(-50%\);/);
  assert.match(uncommented,/\.notice\{max-width:calc\(100% - 24px\)\}/);
  assert.doesNotMatch(uncommented,/\.notice\{top:calc\(var\(--header-height\)/);
});
