"use strict";
/* Watercourse line reconstruction. Ported from predecessor river952WayCoords
 * and river952Join, retaining its 1e-7 degree endpoint tolerance, reversed
 * segment joins, longest-first output and main_stream preference.
 * No Leaflet, DOM, network or browser dependencies.
 */
(function(root){
  function wayCoordinates(way,nodes){
    if(!way||!Array.isArray(way.nodes))return null;
    const pts=way.nodes.map(id=>nodes[id]?[nodes[id].lat,nodes[id].lon]:null);
    return pts.length>1&&pts.every(point=>point?.every(Number.isFinite))?pts:null;
  }
  function join(parts,same=(a,b)=>Math.abs(a[0]-b[0])<1e-7&&Math.abs(a[1]-b[1])<1e-7){
    const unused=parts.slice(),chains=[];
    while(unused.length){
      let chain=unused.pop().slice(),changed=true;
      while(changed){
        changed=false;
        for(let i=unused.length-1;i>=0;i--){
          const p=unused[i],a=chain[0],z=chain[chain.length-1],pa=p[0],pz=p[p.length-1];
          if(same(z,pa))chain=chain.concat(p.slice(1));
          else if(same(z,pz))chain=chain.concat(p.slice(0,-1).reverse());
          else if(same(a,pz))chain=p.slice(0,-1).concat(chain);
          else if(same(a,pa))chain=p.slice(1).reverse().concat(chain);
          else continue;
          unused.splice(i,1);changed=true;
        }
      }
      chains.push(chain);
    }
    chains.sort((x,y)=>y.length-x.length);
    return chains;
  }
  function joinByNode(parts){
    const endpoints=new Map(),used=new Set();
    for(const part of parts){
      for(const id of [part[0],part.at(-1)]){
        const neighbours=endpoints.get(id)||[];
        neighbours.push(part);
        endpoints.set(id,neighbours);
      }
    }
    function extend(start){
      const ids=[];
      let end=start;
      while(endpoints.get(end)?.length===2){
        const part=endpoints.get(end).find(item=>!used.has(item));
        if(!part)break;
        used.add(part);
        const oriented=part[0]===end?part:part.slice().reverse();
        for(let i=1;i<oriented.length;i++)ids.push(oriented[i]);
        end=oriented.at(-1);
      }
      return ids;
    }
    const chains=[];
    for(const part of parts){
      if(used.has(part))continue;
      used.add(part);
      const before=extend(part[0]).reverse(),after=extend(part.at(-1));
      chains.push(before.concat(part,after));
    }
    return chains.sort((a,b)=>b.length-a.length);
  }
  function resolve(full,match){
    const elements=full?.elements;
    if(!Array.isArray(elements))throw new Error("Flussverlauf – keine Elemente erhalten");
    const nodes={},ways={};
    let relation=null,targetWay=null,incomplete=false;
    for(const element of elements){
      if(element.type==="node"&&element.lat!=null&&element.lon!=null)nodes[element.id]={lat:Number(element.lat),lon:Number(element.lon)};
      else if(element.type==="way"){
        ways[element.id]=element;
        if(match.osmType==="way"&&String(element.id)===String(match.id))targetWay=element;
      }else if(element.type==="relation"&&String(element.id)===String(match.id))relation=element;
    }
    const parts=[];
    let tags=match.tags||{};
    if(match.osmType==="way"){
      const one=wayCoordinates(targetWay,nodes);
      if(one)parts.push(targetWay.nodes.map(String));
    }else{
      if(!relation||relation.tags?.type!=="waterway"||!Array.isArray(relation.members))
        throw new Error("Flussverlauf – keine gültige Flussrelation");
      tags=relation.tags||tags;
      for(const member of relation.members){
        if(member.type!=="way"||(member.role&&member.role!=="main_stream"))continue;
        const pts=wayCoordinates(ways[member.ref],nodes);
        if(pts)parts.push(ways[member.ref].nodes.map(String));
        else incomplete=true;
      }
    }
    if(!parts.length)throw new Error("Flussverlauf – keine Linienabschnitte gefunden");
    const {localizedName}=root.Pin2MapPlaceSearch||
      (typeof module!=="undefined"?require("./place-search.js"):{});
    return {name:localizedName({...match.tags,...tags}),chains:joinByNode(parts).map(chain=>chain.map(id=>[nodes[id].lat,nodes[id].lon])),segmentCount:parts.length,incomplete};
  }
  const api=Object.freeze({wayCoordinates,join,resolve});
  root.Pin2MapRiverGeometry=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
