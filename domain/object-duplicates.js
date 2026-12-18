"use strict";
/* Conservative geometry identity across ring starts, winding and path direction. */
(function(root){
  const route=()=>root.Pin2MapActiveCarRoute||(typeof require==="function"?require("./active-car-route.js"):null);
  const areaKeys=new WeakMap(),riverKeys=new WeakMap();
  const validPoint=point=>Array.isArray(point)&&point.length>=2&&point.slice(0,2).every(Number.isFinite);

  function coordinates(points){
    if(!Array.isArray(points)||!points.every(validPoint))return [];
    return points.map(([x,y])=>Math.round(x*1e6)+","+Math.round(y*1e6))
      .filter((point,index,all)=>index===0||point!==all[index-1]);
  }

  function ringKey(ring){
    const points=coordinates(ring);
    if(points.length<4||points[0]!==points.at(-1))return "";
    points.pop();
    const first=points.reduce((min,point)=>point<min?point:min);
    let canonical=null;
    for(let i=0;i<points.length;i++){
      if(points[i]!==first)continue;
      for(const direction of [1,-1]){
        const rotated=points.map((_,j)=>points[(i+direction*j+points.length)%points.length]).join(";");
        if(canonical===null||rotated<canonical)canonical=rotated;
      }
    }
    return canonical;
  }

  function cachedKey(cache,input,make){
    if(!input||typeof input!=="object")return "";
    if(!cache.has(input))cache.set(input,make(input));
    return cache.get(input);
  }

  function areaKey(geometry){
    return cachedKey(areaKeys,geometry,source=>{
      const polygons=source.type==="Polygon"?[source.coordinates]:
        source.type==="MultiPolygon"?source.coordinates:[];
      if(!Array.isArray(polygons)||!polygons.length)return "";
      const keys=[];
      for(const rings of polygons){
        if(!Array.isArray(rings)||!rings.length)return "";
        const [shell,...holes]=rings.map(ringKey);
        if(!shell||holes.some(key=>!key))return "";
        keys.push([shell,...holes.sort()].join("|"));
      }
      return keys.sort().join("||");
    });
  }

  function riverKey(chains){
    return cachedKey(riverKeys,chains,source=>{
      if(!Array.isArray(source)||!source.length)return "";
      const keys=[];
      for(const chain of source){
        const points=coordinates(chain);
        if(points.length<2)return "";
        const forward=points.join(";"),backward=points.reverse().join(";");
        keys.push(forward<backward?forward:backward);
      }
      return keys.sort().join("|");
    });
  }

  function sourceId(source){
    const type=source?.osmType??source?.osm_type;
    const id=String(source?.osmId??source?.osm_id??"");
    return ["node","way","relation"].includes(type)&&/^[1-9]\d*$/.test(id)?type+":"+id:"";
  }

  function matches(project,entry){
    if(entry.kind==="point"){
      return project.pins.flatMap(object=>{
        const meters=route().distance(entry.point,object);
        return meters<=5+1e-7?[{type:"pins",object,meters}]:[];
      }).sort((a,b)=>a.meters-b.meters);
    }
    const river=entry.kind==="river";
    const type=river?"rivers":entry.featureKind==="lake"?"lakes":"areas";
    const source=sourceId(entry);
    const key=river?riverKey(entry.chains):areaKey(entry.geojson);
    const candidates=river?project.rivers:project.areas;
    return (candidates||[]).flatMap(object=>{
      if(!river&&(object.kind==="lake")!==(type==="lakes"))return [];
      const otherSource=sourceId(object);
      const identical=source&&otherSource?source===otherSource:
        key&&key===(river?riverKey(object.chains):areaKey(object.geometry));
      return identical?[{type,object}]:[];
    });
  }

  const api=Object.freeze({matches,sourceId});
  root.Pin2MapObjectDuplicates=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
