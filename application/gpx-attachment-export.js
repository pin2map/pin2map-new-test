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
  function prepareRoute({legs,mode},pins,layerId){
    const chains=legs.flatMap(leg=>{
      const geometry=leg.geometry;
      const lines=geometry?.type==="LineString"?[geometry.coordinates]:
        geometry?.type==="MultiLineString"?geometry.coordinates:[];
      return lines.filter(line=>line.length>=2).map(line=>line.map(([lon,lat])=>[lat,lon]));
    });
    if(!chains.length)return null;
    const kind={car:"Auto",bicycle:"Fahrrad",pedestrian:"Zu Fuß",transit:"ÖPNV"}[mode];
    if(!kind)return null;
    const occupied=new Set(pins.filter(pin=>pin.layerId===layerId&&pin.gpxAttachment)
      .map(pin=>String(pin.name||"").replace(/\s+/g," ").toLocaleLowerCase("de")));
    const nameOf=n=>"Route - "+kind+(n>1?" ("+n+")":"");
    let number=1;
    while(occupied.has(nameOf(number).replace(/\s+/g," ").toLocaleLowerCase("de")))number++;
    const name=nameOf(number);
    const [[lat,lng]]=chains[0];
    return {lat,lng,name,attachment:{name,filename:name+".gpx",chains}};
  }
  function prepareLine(route,lines,layerId){
    const prepared=prepareRoute(route,lines.filter(line=>line.kind==="track").map(line=>({...line,gpxAttachment:true})),layerId);
    if(!prepared)return null;
    const chains=[],trackGaps=[];
    for(const leg of route.legs){
      const shape=leg.geometry;
      const segments=shape?.type==="MultiLineString"?shape.coordinates:shape?.type==="LineString"?[shape.coordinates]:[];
      const pending=[...(leg.geometryGaps||[])].filter(gap=>gap.length>=2).map(gap=>[gap[0],gap.at(-1)]);
      const append=(segment,gap=false)=>{
        if(gap)trackGaps.push(chains.length);
        chains.push(segment.map(([lon,lat])=>[lat,lon]));
      };
      for(const segment of segments){
        if(segment.length<2)continue;
        const before=[];
        let cursor=segment[0];
        while(true){
          const index=pending.findIndex(gap=>gap.at(-1)[0]===cursor[0]&&gap.at(-1)[1]===cursor[1]);
          if(index<0)break;
          const [gap]=pending.splice(index,1);
          before.unshift(gap);cursor=gap[0];
        }
        for(const gap of before)append(gap,true);
        append(segment);
      }
      for(const gap of pending)append(gap,true);
    }
    const track={kind:"track",name:prepared.name,chains,trackGaps,waypoints:[]};
    const meters=(root.Pin2MapTrackGeometry||require("../domain/track-geometry.js")).length(track);
    const minutes=Math.round((route.durationSeconds||0)/60);
    const length=(meters/1000).toLocaleString("de",{maximumFractionDigits:1})+" km";
    track.note=[length,minutes>0?"Geplante Dauer "+Math.floor(minutes/60)+" h "+minutes%60+" min":""].filter(Boolean).join(" · ");
    return track;
  }
  const api=Object.freeze({prepare,prepareRoute,prepareLine});
  root.Pin2MapGpxAttachmentExport=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
