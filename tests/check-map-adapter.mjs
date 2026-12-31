import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('../map-adapter-leaflet.js',import.meta.url),'utf8');
const markerEvents={};
const marker={options:{},addTo:()=>marker,setLatLng:p=>calls.push(['markerPos',p]),getLatLng:()=>({lat:5,lng:6}),setIcon:icon=>calls.push(['markerIcon',icon]),getElement:()=>({id:'pin'}),on:(name,cb)=>{markerEvents[name]=cb;},off:(name)=>calls.push(['markerOff',name]),setZIndexOffset:value=>calls.push(['zIndex',value])};
const elements=[];
const control={onAdd:null,addTo(){this.onAdd();return this;},remove(){}};
const L={map:()=>map,control:()=>control,DomUtil:{create:(tag,classes,parent)=>{const e={tag,classes,setAttribute(){},style:{}};if(parent)elements.push(e);return e;}},tileLayer:(url,options)=>({addTo(){calls.push(['basemap',url,options]);return this;}}),marker:()=>marker,divIcon:options=>options,polyline:()=>({addTo(){return this;},setLatLngs:p=>calls.push(['linePos',p])}),DomEvent:{disableClickPropagation:()=>calls.push(['stopClick']),disableScrollPropagation:()=>calls.push(['stopScroll']),on:()=>calls.push(['stopDown']),stopPropagation:()=>{},stop:()=>{}}};
L.gridLayer=options=>({
  on(){return this;},
  addTo(target){
    assert.equal(target,map);
    assert.equal(typeof this.createTile,'function');
    calls.push(['basemap',null,options]);
    return this;
  }
});
const scope={window:{L}};
runInNewContext(readFileSync(new URL('../domain/basemaps.js',import.meta.url),'utf8'),scope);
runInNewContext(source,scope);
const Adapter=scope.window.Pin2MapLeafletAdapter;
assert.equal(typeof Adapter,'function');
const calls=[];
const events={};
const center={lat:48.8,lng:9.2};
let zoom=12;
const map={
  setView:(p,z,options)=>calls.push(['setView',p,z,options]),
  dragging:{enabled:()=>true,disable:()=>calls.push(['panDisabled']),enable:()=>calls.push(['panEnabled'])},
  hasLayer:()=>true,removeLayer:()=>calls.push(['removeLayer']),setZoomAround:()=>calls.push(['zoomAround']),
  getCenter:()=>center,getZoom:()=>zoom,
  getContainer:()=>({id:'map',classList:{toggle(){}}}),getSize:()=>({x:400,y:300}),
  latLngToContainerPoint:p=>({x:p.lat*2,y:p.lng*3}),
  containerPointToLatLng:p=>({lat:p.x/2,lng:p.y/3}),
  panBy:(p,options)=>calls.push(['panBy',p,options]),
  fitBounds:(pairs,options)=>calls.push(['fitBounds',pairs,options]),
  zoomIn:()=>calls.push(['zoomIn']),zoomOut:()=>calls.push(['zoomOut']),
  invalidateSize:()=>calls.push(['invalidateSize']),
  on:(name,cb)=>{events[name]=cb;},off:(name,cb)=>calls.push(['off',name,cb]),
  remove:()=>calls.push(['destroy'])
};
const mounted=Adapter.mount('map',{center:{lat:48.8,lng:9.2},zoom:12});
assert.equal(mounted.map,map);
assert.equal(calls.at(-1)[0],'setView');
const adapter=new Adapter(map);
assert.deepEqual(JSON.parse(JSON.stringify(adapter.getViewport())),{center,zoom:12});
assert.deepEqual(JSON.parse(JSON.stringify(adapter.project({lat:2,lng:3}))),{x:4,y:9});
assert.deepEqual(JSON.parse(JSON.stringify(adapter.unproject({x:4,y:9}))),{lat:2,lng:3});
adapter.panBy({x:4,y:-5},{animate:false});
assert.equal(calls.at(-1)[0],'panBy');
assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1)[1])),[4,-5]);
adapter.setView({center:{lat:48,lng:9},zoom:10},{animate:false});
assert.equal(calls.at(-1)[0],'setView');
assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1)[1])),[48,9]);
assert.equal(calls.at(-1)[2],10);
let seen=0;
const off=adapter.on('move',()=>seen++);
events.move();assert.equal(seen,1);
off();assert.equal(calls.at(-1)[0],'off');
const pin=adapter.createMarker({lat:2,lng:3},{draggable:false});
assert.equal(pin,marker);
adapter.setMarkerPosition(pin,{lat:4,lng:5});
assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1)[1])),[4,5]);
assert.deepEqual(JSON.parse(JSON.stringify(adapter.getMarkerPosition(pin))),{lat:5,lng:6});
adapter.setMarkerAppearance(pin,{html:'<div></div>',title:'Test'});
assert.equal(pin.options.title,'Test');
assert.equal(calls.at(-1)[0],'markerIcon');
assert.equal(adapter.getMarkerElement(pin).id,'pin');
let draggingPosition;
const offMarker=adapter.onMarker(pin,'drag',p=>draggingPosition=p);
markerEvents.drag({target:pin});
assert.deepEqual(JSON.parse(JSON.stringify(draggingPosition)),{lat:5,lng:6});
offMarker();assert.equal(calls.at(-1)[0],'markerOff');
const line=adapter.createLine([[2,3],{lat:4,lng:5}]);
adapter.setLinePositions(line,[[6,7]]);
assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1)[1])),[[6,7]]);
adapter.zoomAround({lat:2,lng:3},14);
assert.equal(calls.at(-1)[0],'zoomAround');
adapter.setPanEnabled(false);assert.equal(calls.at(-1)[0],'panDisabled');
adapter.setPanEnabled(true);assert.equal(calls.at(-1)[0],'panEnabled');
const selectors=[];
assert.equal(adapter.isMapSurface({closest(selector){selectors.push(selector);return null;}}),true);
assert.equal(adapter.isMapSurface({closest:()=>({className:'leaflet-marker-icon'})}),false);
assert.equal(adapter.isMapSurface(null),false);
assert.ok(selectors[0].includes('.leaflet-marker-icon'));
adapter.stopMarkerEventPropagation({});
assert.equal(calls.at(-1)[0],'stopDown');
assert.equal(adapter.hasOverlay(pin),true);
adapter.removeOverlay(pin);assert.equal(calls.at(-1)[0],'removeLayer');
adapter.setBasemap('street');
assert.equal(calls.at(-1)[0],'basemap');
adapter.setBasemap('topo');
assert.equal(calls.at(-1)[0],'basemap');
assert.ok(calls.some(c=>c[0]==='removeLayer'));
for(const id of ['humanitarian','invalid']){
  adapter.setBasemap(id);
  assert.equal(adapter.activeBasemap,'street');
  assert.equal(calls.at(-1)[1],'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
}
adapter.addZoomControls({onFitAll:()=>{},onUndo:()=>calls.push(['undo']),onRedo:()=>calls.push(['redo'])});
const buttons=elements.filter(el=>el.tag==="button");
assert.equal(buttons.length,5);
const indicator=elements.find(el=>el.classes==="pin-zoom-level");
assert.equal(indicator.textContent,"12");
zoom=15.75;
events.zoom();
assert.equal(indicator.textContent,"15,75");
assert.equal(buttons[0].title,'Zurück zur letzten Ansicht');
assert.equal(buttons[0].disabled,true);
assert.equal(buttons[1].disabled,true);
adapter.updateZoomRedo(true);
assert.equal(buttons[1].disabled,false);
adapter.updateZoomRedo(false);
assert.equal(buttons[1].disabled,true);
adapter.updateZoomUndo(true);
assert.equal(buttons[0].disabled,false);
adapter.updateZoomUndo(false);
assert.equal(buttons[0].disabled,true);
let mapClick;
adapter.onMapClick(position=>{mapClick=position;});
events.click({latlng:{lat:10,lng:20}});
assert.deepEqual(JSON.parse(JSON.stringify(mapClick)),{lat:10,lng:20});
let nativeContextBlocked=false;
events.contextmenu({type:"contextmenu",latlng:{lat:30,lng:40},originalEvent:{
  target:{closest:()=>false},preventDefault:()=>{nativeContextBlocked=true;}
}});
assert.equal(nativeContextBlocked,true);
assert.deepEqual(JSON.parse(JSON.stringify(mapClick)),{lat:30,lng:40});
events.contextmenu({type:"contextmenu",latlng:{lat:50,lng:60},originalEvent:{target:{closest:()=>true}}});
events.contextmenu({type:"contextmenu",latlng:{lat:60,lng:70},originalEvent:{
  _simulated:true,target:{closest:()=>false}
}});
assert.deepEqual(JSON.parse(JSON.stringify(mapClick)),{lat:30,lng:40});
let cancellations=0;
const unbind=adapter.on('dragstart zoomstart',()=>cancellations++);
events.dragstart();events.zoomstart();
assert.equal(cancellations,2);
unbind();
assert.equal(calls.filter(c=>c[0]==='off').length,3);
adapter.zoomIn();adapter.zoomOut();adapter.invalidateSize();adapter.destroy();
assert.deepEqual(calls.slice(-4).map(x=>x[0]),['zoomIn','zoomOut','invalidateSize','destroy']);
console.log('Leaflet adapter contract checks passed.');
