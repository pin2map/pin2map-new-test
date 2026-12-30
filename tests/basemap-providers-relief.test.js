"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const path=require("node:path");

function mount(){
  const records=[],removed=[],panes={};
  const map={
    getCenter:()=>({lat:48,lng:9}),getZoom:()=>6,
    removeLayer(layer){removed.push(layer);},
    getPane:id=>panes[id]||null,
    createPane(id){return panes[id]={style:{}};}
  };
  const L={
    gridLayer(options){
      const layer=this.tileLayer(null,options);
      layer.on=()=>layer;
      return layer;
    },
    tileLayer(url,options){
      const item={url,options,style:{},getContainer(){return {style:this.style};},
        addTo(target){assert.equal(target,map);records.push(this);return this;}};
      return item;
    }
  };
  const window={L,Pin2MapBasemaps:require("../domain/basemaps.js")};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../map-adapter-leaflet.js"),"utf8"),
    {window});
  return {adapter:new window.Pin2MapLeafletAdapter(map),records,removed,panes};
}
test("five raster sources live only in the Leaflet adapter",()=>{
  const x=mount();
  const cases=[
    ["international","World_Street_Map",19],
    ["street","tile.openstreetmap.org",19],
    ["osm-de","tile.openstreetmap.de",19],
    ["topo","a.tile.opentopomap.org",17],
    ["satellite","World_Imagery",19]
  ];
  for(const [id,host,maxZoom] of cases){
    x.adapter.setBasemap(id);
    if(id==="topo")assert.equal(typeof x.adapter.basemapLayer.createTile,"function");
    else assert.match(x.adapter.basemapLayer.url,new RegExp(host.replaceAll(".","\\.")));
    assert.equal(x.adapter.basemapLayer.options.maxZoom,maxZoom);
    assert.ok(x.adapter.basemapLayer.options.attribution);
  }
  assert.equal(x.removed.length,4);
  x.adapter.setBasemap("osm-de");
  for(const entry of [/FOSSGIS/,/opendatacommons.org/,/creativecommons.org/,/openstreetmap.org\/fixthemap/])
    assert.match(x.adapter.basemapLayer.options.attribution,entry);
  for(const old of ["humanitarian","invalid"]){
    x.adapter.setBasemap(old);
    assert.match(x.adapter.basemapLayer.url,/tile\.openstreetmap\.org/);
  }
});
test("historical Esri hillshade compositing, draw order, and clean off/on transitions",()=>{
  const x=mount();
  x.adapter.setBasemap("street",{esriRelief:true});
  const base=x.adapter.basemapLayer,relief=x.adapter.reliefOverlay,pane=x.panes.p2mEsriReliefPane;
  assert.equal(base.style.filter,"saturate(0.68) contrast(0.94) brightness(1.04)");
  assert.ok(relief.url.includes("Elevation/World_Hillshade"));
  assert.equal(relief.options.pane,"p2mEsriReliefPane");
  assert.equal(relief.options.minZoom,1);
  assert.equal(relief.options.maxNativeZoom,15);
  assert.equal(relief.options.maxZoom,19);
  assert.equal(relief.options.opacity,.4);
  assert.equal(base.options.pane,relief.options.pane);
  assert.ok(base.options.zIndex>relief.options.zIndex);
  assert.equal(pane.style.zIndex,"200");
  assert.equal(pane.style.pointerEvents,"none");
  assert.equal(pane.style.isolation,"isolate");
  assert.equal(base.style.mixBlendMode,"multiply");
  x.adapter.setBasemap("satellite",{esriRelief:true});
  assert.ok(x.removed.includes(base));
  assert.ok(x.removed.includes(relief));
  assert.equal(x.adapter.reliefOverlay,null);
  x.adapter.setBasemap("topo",{esriRelief:false});
  assert.equal(x.adapter.reliefOverlay,null);
  assert.equal(x.adapter.basemapLayer.style.filter,undefined);
});
test("UI exposes all basemap choices and an independently persisted overlay setting",()=>{
  const html=fs.readFileSync(path.join(__dirname,"../index.html"),"utf8");
  const app=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
  const domain=fs.readFileSync(path.join(__dirname,"../domain/project-model.js"),"utf8");
  for(const id of require("../domain/basemaps.js").ids)
    assert.match(html,new RegExp('data-basemap="'+id+'"'));
  assert.match(html,/id="esriReliefToggle"/);
  assert.match(app,/onReliefChange:enabled/);
  assert.ok(app.includes("state.esriRelief=enabled;setTileLayer();save()"));
  assert.match(domain,/esriRelief:false/);
});
