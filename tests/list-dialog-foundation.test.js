"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const palette=require("../application/layer-palette.js");
const operations=require("../application/layer-operations.js");
const Core=require("../ui/list-dialog-core.js");
const read=p=>fs.readFileSync(path.join(__dirname,"..",p),"utf8");
test("palette has exactly nine approved defaults and three independent signal colors",()=>{
 assert.deepEqual(palette.DEFAULT_STANDARD,[
 "#0E5D1F","#1E90FF","#FF8C00","#008B8B","#FF0000",
 "#000000","#8A2BE2","#FFD700","#002E7A"]);
 assert.deepEqual(palette.DEFAULT_SIGNALS,{red:"#F5222D",yellow:"#FFC400",green:"#19BD39"});
 const p={layers:[{id:"private",name:"Privat",color:"#808080",visible:true}]};
 assert.equal(palette.colors(p).standard.length,9);
 palette.setColor(p,"standard",0,"#abcdef");
 palette.setColor(p,"signals","red","#ff0001");
 assert.equal(palette.colors(p).standard[0],"#ABCDEF");
 assert.equal(palette.colors(p).signals.red,"#FF0001");
 assert.equal(palette.colors({layers:p.layers}).standard[0],"#0E5D1F",
  "Personal palette must not modify defaults");
 assert.throws(()=>palette.setColor(p,"standard",9,"#123456"));
 assert.throws(()=>palette.setColor(p,"signals","yellow","not-a-color"));
});
test("reset restores standard colors, follows Privat defaults and preserves explicit colors and signals",()=>{
 const p={layers:[{id:"private",color:"#0E5D1F"},{id:"existing",color:"#123456"}]};
 palette.setColor(p,"standard",0,"#ABCDEF");
 palette.setColor(p,"signals","red","#112233");
 assert.equal(p.layers[0].color,"#ABCDEF");
 const loaded=JSON.parse(JSON.stringify(p));
 palette.repairPrivate(loaded);
 assert.equal(loaded.layers[0].color,"#ABCDEF");
 palette.resetStandard(loaded);
 assert.deepEqual(loaded.colorSettings.standard,palette.DEFAULT_STANDARD);
 assert.equal(loaded.layers[0].color,"#0E5D1F");
 assert.equal(loaded.layers[1].color,"#123456");
 assert.equal(loaded.colorSettings.signals.red,"#112233");
 operations.renameAndColor(loaded,"private","Privat","#FAFAFA",x=>x,palette.hex);
 palette.setColor(loaded,"standard",0,"#ABCDEF");
 palette.resetStandard(loaded);
 assert.equal(loaded.layers[0].color,"#FAFAFA");
});
test("new layer color follows saved allocation index even after deletion or manual recolor",()=>{
 const p={layers:[{id:"private",name:"Privat",color:"#808080",visible:true}]};
 let index=palette.nextLayerColorIndex(p);
 assert.equal(index,0);
 const first={id:"layer-1",name:"Ebene 1",color:"#2563EB",visible:true};
 p.layers.push(first);palette.recordLayer(p,first,index);
 first.color="#FF6F61";
 p.layers=p.layers.filter(l=>l.id!=="layer-1");
 assert.equal(palette.nextLayerColorIndex(p),1,
  "Do not rewind on deletion or infer slot from manually changed display color");
 const next={id:"layer-2",name:"Ebene 2",color:"#FFCBA4",visible:true};
 p.layers.push(next);palette.recordLayer(p,next,1);
 assert.equal(palette.nextLayerColorIndex(p),2);
 assert.equal(palette.nextLayerNumber(p),3);
});
test("safe layer deletion removes pins and geometry, preserves other layers and rejects private removal",()=>{
 const p={layers:[{id:"private",name:"Privat",color:"#808080"},{id:"a",name:"A",color:"#2563EB"}],
 pins:[{id:"p1",layerId:"a"},{id:"p2",layerId:"private"}],
 areas:[{id:"g1",layerId:"a",kind:"lake"}],
 rivers:[{id:"r1",layerId:"a"}]};
 assert.equal(operations.removeEntireLayer(p,"private"),false);
 assert.equal(p.areas.length,1);
 assert.equal(operations.renameAndColor(p,"private","New","#2563EB",x=>x,palette.hex),false);
  assert.ok(operations.renameAndColor(p,"private","Privat","#E64294",x=>x,palette.hex));
  assert.equal(p.privateColorCustomized,true);
  assert.equal(p.layers[0].color,"#E64294");
 assert.ok(operations.renameAndColor(p,"a","B","#FFCBA4",x=>x,palette.hex));
 assert.equal(p.layers[1].name,"B");
 assert.equal(operations.deleteContents(p,"a"),true);
 assert.deepEqual(p.pins.map(x=>x.id),["p2"]);
 assert.equal(p.areas.length,0);assert.equal(p.rivers.length,0);
 assert.equal(p.layers.length,2);
 assert.equal(operations.removeEntireLayer(p,"a"),true);
 assert.deepEqual(p.layers.map(x=>x.id),["private"]);
});
test("Favorites and Layers both derive all UI behavior from one shared list core",()=>{
 const fav=read("ui/map-favorites-panel.js"),layers=read("ui/layer-view.js");
 assert.match(fav,/class MapFavoritesPanel extends Core/);
 assert.match(layers,/class LayerView extends Core/);
 assert.doesNotMatch(fav,/keepEditorVisible\(\)\{/);
 assert.doesNotMatch(layers,/keepEditorVisible\(\)\{/);
 assert.doesNotMatch(fav,/addEventListener\("input",\(\)=>\{/);
 assert.match(read("ui/list-dialog-core.js"),/bindFilter\(\)/);
 assert.match(read("ui/list-dialog-core.js"),/actionEditor\(/);
 assert.match(read("ui/list-dialog-core.js"),/finishRender\(/);
 assert.match(read("ui/list-dialog-core.js"),/Pin2MapDialogViewport/);
 assert.doesNotMatch(read("ui/list-dialog-core.js"),/visualViewport/);
});
test("filter resets without hiding default entries or losing user focus",()=>{
 const names=[{name:"Arbeit",date:"11.11.2026"},{name:"Bahnhöfe",date:"12.11.2026"}];
 assert.deepEqual(Core.search(names,"Bahn",x=>x.name).map(x=>x.index),[1]);
 assert.equal(Core.search(names,"",x=>x.name).length,2);
});

test("central list reordering is reusable by Layers, Favorites and future Filters",()=>{
 const core=read("ui/list-dialog-core.js");
 const layer=read("ui/layer-view.js"),favorite=read("ui/map-favorites-panel.js");
 assert.match(core,/wireReorder\(/);
 assert.match(core,/pointerdown/);assert.match(core,/list-reorder-insert/);
 assert.match(layer,/this\.wireReorder\(/);
 assert.match(favorite,/this\.wireReorder\(/);
 assert.match(read("styles.css"),/list-reorder-active/);
});

test("Layers merge owns the helper slot and confirmation lives in the separate target dialog",()=>{
 const html=read("index.html"),layer=read("ui/layer-view.js"),app=read("app.js");
 const p=html.slice(html.indexOf('id="layersPanel"'),html.indexOf('id="settingsPanel"'));
 const helper=p.slice(p.indexOf('id="layersHelpers"'),p.indexOf('id="layersList"'));
 const header=p.slice(p.indexOf('class="favorites-head"'),p.indexOf('id="layersHelpers"'));
 assert.equal((p.match(/id="layersUnite"/g)||[]).length,1);
 assert.ok(helper.indexOf('id="layersVisibilityCycle"')<helper.indexOf('id="layersUnite"'));
 assert.ok(helper.indexOf('id="layersUnite"')<helper.indexOf('class="layer-reorder-help"'));
 assert.doesNotMatch(header,/id="layersUnite"/);
 assert.match(header,/id="layersSearchClear"/);
 assert.match(helper,/1 Sek\. halten und an neue Pos\. verschieben\./);
 assert.match(helper,/Zum Zusammenführen das Symbol antippen/);
 const controls=read("ui/map-view-controls.js");
 assert.match(app,/mapViewControls\.bindSettingsAndLayerActions\(\)/);
 assert.match(controls,/this\.listen\("addLayer","click",\(\)=>this\.layerView\.footerAction\(\)\)/);
 assert.match(controls,/this\.listen\("layersCloseBottom","click",\(\)=>this\.layerView\.footerCancel\(\)\)/);
 assert.match(controls,/this\.listen\("layersUnite","click",\(\)=>this\.layerView\.beginMerge\(\)\)/);
 assert.match(layer,/confirmMerge\(targetId\)/);
 assert.match(layer,/this\.mergeMode\?"Zusammenführen":"\+ Ebene hinzufügen"/);
 assert.doesNotMatch(layer,/banner\.append\(this\.labeledButton/);
});

test("v232 saved twelve-color defaults migrate to nine standard colors without recoloring layers",()=>{
 const old=["#2563EB","#FFCBA4","#2AA198","#FF6F61","#8FD3FF",
  "#D9A441","#4F8A66","#7ED957","#C8A2FF","#FFE234","#9B5DE5","#FF8C32"];
 const legacy={layers:[{id:"private",color:"#808080"},{id:"a",color:old[5]}],
  colorSettings:{standard:[...old],signals:{red:"#F5222D",yellow:"#FFC400",green:"#19BD39"}}};
 assert.deepEqual(palette.colors(legacy).standard,palette.DEFAULT_STANDARD);
 assert.equal(legacy.layers[1].color,old[5],"Existing layer color is never changed by palette migration");
 legacy.colorSettings.standard[3]="#123456";
 assert.equal(palette.colors(legacy).standard[3],"#123456",
  "User customizations stay intact when legacy defaults are migrated");
 palette.setColor(legacy,"standard",0,"#abcdef");
 assert.equal(legacy.colorSettings.standard.length,9);
 assert.equal(legacy.layers[0].color,"#ABCDEF");
});
test("new nine-color allocation cycles after the ninth slot",()=>{
 const state={layers:[{id:"private",color:"#808080"}],layerAllocation:{paletteIndex:8}};
 assert.equal(palette.nextLayerColorIndex(state),0);
 state.layerAllocation.paletteIndex=11;
 assert.equal(palette.nextLayerColorIndex(state),3,
  "An older 12-color allocation index normalizes to the nine-color cycle");
});

test("new layer editor uses the shared date-hour suggestion; merge control stays visible but disabled when fewer than two layers exist",()=>{
 const html=read("index.html"),layer=read("ui/layer-view.js");
 assert.match(layer,/input\.value=creating\?this\.getSuggestedName\(\):layer\.name/);
 assert.match(read("app.js"),/getSuggestedName:\(\)=>[\s\S]{0,180}window\.Pin2MapLayerCreation\.suggestedName\(\)/);
 assert.match(layer,/holdMs:1000/);
 assert.match(layer,/unite\.disabled=!shown/);
 assert.match(layer,/participants\.length>=2&&participants\.some\(layer=>layer\.id!=="private"\)/);
 assert.match(html,/id="layersUnite"[^>]*disabled/);
 assert.match(html,/1 Sek\. halten und an neue Pos\. verschieben\./);
 assert.match(html,/Zum Zusammenführen das Symbol antippen\./);
 assert.doesNotMatch(html,/id="layersUnite"[^>]*class="hidden"/);
 const css=read("styles.css");
 assert.match(css,/\.layer-eye\.is-invisible svg/);
 assert.equal((css.match(/grid-template-columns:repeat\(9,minmax\(0,1fr\)\)/g)||[]).length>=2,true);
});

test("saved nine-color palettes and existing layer colors remain intact until an explicit reset",()=>{
 const prior=["#FF0000","#1E90FF","#32CD32","#FFD700","#FF8C00",
  "#8A2BE2","#FF1493","#008B8B","#8B4513"];
 const saved={layers:[{id:"private",color:"#808080"},{id:"existing",color:"#FF1493"}],
  colorSettings:{standard:prior.slice()}};
 assert.equal(palette.colors(saved).standard[6],"#FF1493");
 assert.equal(saved.layers[1].color,"#FF1493",
  "Previously created layers must not be recolored automatically");
 saved.colorSettings.standard[6]="#C34567";
 assert.equal(palette.colors(saved).standard[6],"#C34567",
  "A customized seventh slot is not overwritten");
});
test("temporary pink preview pins blink without animating Leaflet's hitbox",()=>{
 const css=read("styles.css"),adapter=read("map-adapter-leaflet.js");
 assert.match(adapter,/className:"pin-icon p2m-temporary-pin"/);
 assert.match(adapter,/style="color:#FF40FF"/);
 assert.match(css,/#map \.leaflet-marker-icon\.pin-icon\.p2m-temporary-pin \.pin-marker-shape\s*\{/);
 assert.match(css,/animation:p2m-temporary-pin-blink 1\.3s ease-in-out infinite/);
 assert.match(css,/@media \(prefers-reduced-motion:reduce\)\s*\{[\s\S]*?#map \.leaflet-marker-icon\.pin-icon\.p2m-temporary-pin \.pin-marker-shape\s*\{\s*animation:none/);
 assert.doesNotMatch(css,/#map \.leaflet-marker-icon\.pin-icon\.p2m-temporary-pin\s*\{[^}]*animation:/,
  "The interactive 52x56 Leaflet marker must not animate");
});

test("temporary area and lake polygons as well as river strokes blink, not river touch corridors",()=>{
 const adapter=read("map-adapter-leaflet.js"),css=read("styles.css");
 assert.match(adapter,/interactive:false,className:"p2m-temporary-geometry-visible"/,
  "GeoJSON polygon layer must get its CSS class during path construction");
 assert.match(adapter,/color:"#FF40FF",weight:5,opacity:0\.96,interactive:false,\s*className:"p2m-temporary-geometry-visible"/,
  "River centerline must have a transient-only CSS class");
 assert.match(adapter,/color:"#FF40FF",weight:24,opacity:0\.015,\s*interactive:true,bubblingMouseEvents:false,\s*className:"p2m-temporary-river-hit"/,
  "River touch corridor must be a separate, unanimated path");
 assert.match(css,/#map \.leaflet-overlay-pane path\.p2m-temporary-geometry-visible\s*\{\s*animation:p2m-temporary-pin-blink 1\.3s ease-in-out 3;/);
 assert.match(css,/@media \(prefers-reduced-motion:reduce\)[\s\S]*?#map \.leaflet-overlay-pane path\.p2m-temporary-geometry-visible\s*\{\s*animation:none;/);
 assert.doesNotMatch(css,/\.p2m-temporary-river-hit\s*\{[^}]*animation:/,
  "Touch corridor must never blink");
});
