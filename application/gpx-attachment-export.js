"use strict";
/* GPX track preparation. No DOM, Leaflet, storage, or provider assumptions. */
(function(root){
  function prepare(pin,project,encodeGpx){
    const attachment=pin?.gpxAttachment;
    if(!attachment?.chains?.length)throw new TypeError("GPX-Anhang fehlt");
    if(typeof encodeGpx!=="function")throw new TypeError("GPX-Exportport fehlt");
    const content=attachment.sourceGpx||
      encodeGpx({...project,pins:[pin],rivers:[]});
    const safe=String(attachment.filename||pin.name||"GPX-Route")
      .replace(/[^a-zA-Z0-9_äöüÄÖÜß. -]/g,"-").replace(/\.gpx$/i,"").slice(0,90);
    return {content,filename:(safe||"GPX-Route")+".gpx"};
  }
  function prepareRoute({legs,mode},start,target,pins,layerId){
    const chains=legs.flatMap(leg=>{
      const geometry=leg.geometry;
      const lines=geometry?.type==="LineString"?[geometry.coordinates]:
        geometry?.type==="MultiLineString"?geometry.coordinates:[];
      return lines.filter(line=>line.length>=2).map(line=>line.map(([lon,lat])=>[lat,lon]));
    });
    if(!start||!target||!chains.length)return null;
    const kind={car:"Auto",bicycle:"Fahrrad",pedestrian:"Zu Fuß",transit:"ÖPNV"}[mode];
    if(!kind)return null;
    const label=pin=>String(pin.name||"Pin").replace(/\s+/g," ").trim().slice(0,47);
    const occupied=new Set(pins.filter(pin=>pin.layerId===layerId&&pin.gpxAttachment)
      .map(pin=>String(pin.name||"").replace(/\s+/g," ").toLocaleLowerCase("de")));
    const nameOf=n=>label(start)+" - "+label(target)+(n>1?" ("+n+")":"")+"\n"+kind;
    let number=1;
    while(occupied.has(nameOf(number).replace(/\s+/g," ").toLocaleLowerCase("de")))number++;
    const name=nameOf(number);
    const [[lat,lng]]=chains[0];
    return {lat,lng,name,attachment:{name,filename:name.replace("\n"," - ")+".gpx",chains}};
  }
  const api=Object.freeze({prepare,prepareRoute});
  root.Pin2MapGpxAttachmentExport=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
