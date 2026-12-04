"use strict";
/* Exact predecessor area polygon simplification contract, isolated from map/DOM.
 * Source: pin2map/pin2map index.html, geoPointCount through prepareAreaGeoJSON.
 * GeoJSON coordinates remain [longitude,latitude].
 */
(function(root){
  function pointCount(g){
    let n=0;
    function walk(v){
      if(!Array.isArray(v))return;
      if(v.length>=2&&typeof v[0]==="number"&&typeof v[1]==="number"){n++;return;}
      for(const child of v)walk(child);
    }
    if(g?.coordinates)walk(g.coordinates);
    else if(g?.geometries)for(const geom of g.geometries)n+=pointCount(geom);
    return n;
  }
  function sqSegDist(p,a,b){
    let x=a[0],y=a[1],dx=b[0]-x,dy=b[1]-y;
    if(dx!==0||dy!==0){
      const t=((p[0]-x)*dx+(p[1]-y)*dy)/(dx*dx+dy*dy);
      if(t>1){x=b[0];y=b[1];}
      else if(t>0){x+=dx*t;y+=dy*t;}
    }
    dx=p[0]-x;dy=p[1]-y;
    return dx*dx+dy*dy;
  }
  function dpStep(points,first,last,sqTol,keep){
    let maxSq=sqTol,index=0;
    for(let i=first+1;i<last;i++){
      const sq=sqSegDist(points[i],points[first],points[last]);
      if(sq>maxSq){index=i;maxSq=sq;}
    }
    if(maxSq>sqTol){
      if(index-first>1)dpStep(points,first,index,sqTol,keep);
      keep[index]=true;
      if(last-index>1)dpStep(points,index,last,sqTol,keep);
    }
  }
  function simplifyRing(ring,tol){
    if(!Array.isArray(ring)||ring.length<6)return ring;
    const closed=ring[0][0]===ring[ring.length-1][0]&&ring[0][1]===ring[ring.length-1][1];
    const pts=closed?ring.slice(0,-1):ring.slice();
    if(pts.length<5)return ring;
    let split=0,maxD=-1;
    const a=pts[0];
    for(let i=1;i<pts.length;i++){
      const dx=pts[i][0]-a[0],dy=pts[i][1]-a[1],d=dx*dx+dy*dy;
      if(d>maxD){maxD=d;split=i;}
    }
    const ordered=pts.slice(split).concat(pts.slice(0,split));
    ordered.push(ordered[0]);
    const keep={0:true,[ordered.length-1]:true};
    dpStep(ordered,0,ordered.length-1,tol*tol,keep);
    const out=ordered.filter((_,i)=>keep[i]);
    if(out.length<4)return ring;
    if(out[0][0]!==out[out.length-1][0]||out[0][1]!==out[out.length-1][1])
      out.push(out[0].slice());
    return out;
  }
  function tolerance(g){
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    function walk(v){
      if(!Array.isArray(v))return;
      if(v.length>=2&&typeof v[0]==="number"&&typeof v[1]==="number"){
        minX=Math.min(minX,v[0]);maxX=Math.max(maxX,v[0]);
        minY=Math.min(minY,v[1]);maxY=Math.max(maxY,v[1]);return;
      }
      for(const child of v)walk(child);
    }
    if(g?.coordinates)walk(g.coordinates);
    const span=Math.max(maxX-minX,maxY-minY);
    if(!Number.isFinite(span)||span<=0)return 0.0008;
    return Math.max(0.00018,Math.min(0.0018,span/5000));
  }
  function withTolerance(g,tol){
    const before=pointCount(g);
    function simpGeom(x){
      if(!x)return x;
      if(x.type==="Polygon")return {type:"Polygon",coordinates:x.coordinates.map(r=>simplifyRing(r,tol))};
      if(x.type==="MultiPolygon")return {type:"MultiPolygon",
        coordinates:x.coordinates.map(p=>p.map(r=>simplifyRing(r,tol)))};
      if(x.type==="GeometryCollection")return {type:"GeometryCollection",geometries:x.geometries.map(simpGeom)};
      return x;
    }
    const geometry=simpGeom(g);
    return {geometry,before,after:pointCount(geometry)};
  }
  function simplify(g){
    if(!g)return {geometry:g,before:0,after:0};
    const before=pointCount(g);
    if(before<=12000)return {geometry:g,before,after:before};
    return withTolerance(g,tolerance(g));
  }
  function prepare(g,{touchDevice=false,existingPoints=0}={}){
    const raw=pointCount(g);
    let result;
    if(!touchDevice)result=simplify(g);
    else {
      const projected=existingPoints+raw;
      let factor=1;
      if(projected>180000)factor=1.60;
      else if(projected>130000)factor=1.35;
      else if(projected>90000)factor=1.18;
      else if(projected>60000)factor=1.08;
      result=raw<=12000&&factor===1
        ?{geometry:g,before:raw,after:raw}
        :withTolerance(g,tolerance(g)*factor);
    }
    return {...result,totalPoints:existingPoints+result.after};
  }
  function containsPoint(geometry,lon,lat){
    function ringContains(ring){
      let inside=false;
      for(let i=0,j=ring.length-1;i<ring.length;j=i++){
        const a=ring[i],b=ring[j];
        if((a[1]>lat)!==(b[1]>lat)&&
          lon<(b[0]-a[0])*(lat-a[1])/(b[1]-a[1])+a[0])inside=!inside;
      }
      return inside;
    }
    function polygonContains(poly){
      if(!poly?.length||!ringContains(poly[0]))return false;
      for(let i=1;i<poly.length;i++)if(ringContains(poly[i]))return false;
      return true;
    }
    if(geometry?.type==="Polygon")return polygonContains(geometry.coordinates);
    if(geometry?.type==="MultiPolygon")return geometry.coordinates.some(polygonContains);
    return false;
  }
  function areaSquareMeters(geometry){
    const radians=Math.PI/180,radius=6371008.8;
    const polygons=geometry?.type==="Polygon"?[geometry.coordinates]:
      geometry?.type==="MultiPolygon"?geometry.coordinates:[];
    const ringArea=ring=>Math.abs(ring.reduce((sum,[lng,lat],index)=>{
      const [nextLng,nextLat]=ring[(index+1)%ring.length];
      const longitude=((nextLng-lng+540)%360)-180;
      return sum+longitude*radians*(Math.sin(lat*radians)+Math.sin(nextLat*radians));
    },0))*radius*radius/2;
    return polygons.reduce((sum,[outer,...holes])=>outer?sum+
      Math.max(0,ringArea(outer)-holes.reduce((area,ring)=>area+ringArea(ring),0)):sum,0);
  }
  const polygonsOf=geometry=>geometry?.type==="Polygon"?[geometry.coordinates]:
    geometry?.type==="MultiPolygon"?geometry.coordinates:[];
  const polygonBounds=new WeakMap();
  function boundsOf(polygon){
    if(!polygonBounds.has(polygon)){
      const bounds=[Infinity,Infinity,-Infinity,-Infinity];
      for(const [x,y] of polygon[0]||[]){
        bounds[0]=Math.min(bounds[0],x);bounds[1]=Math.min(bounds[1],y);
        bounds[2]=Math.max(bounds[2],x);bounds[3]=Math.max(bounds[3],y);
      }
      polygonBounds.set(polygon,bounds);
    }
    return polygonBounds.get(polygon);
  }
  function edges(ring){
    const pairs=[];
    for(let i=0;i<ring.length;i++){
      const a=ring[i],b=ring[(i+1)%ring.length];
      if(a[0]!==b[0]||a[1]!==b[1])pairs.push([a,b]);
    }
    return pairs;
  }
  function edgesMeet([a,b],[c,d]){
    if([0,1].some(axis=>Math.max(a[axis],b[axis])<Math.min(c[axis],d[axis])||
      Math.max(c[axis],d[axis])<Math.min(a[axis],b[axis])))return false;
    const side=(p,q,r)=>Math.sign((q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]));
    return side(a,b,c)*side(a,b,d)<=0&&side(c,d,a)*side(c,d,b)<=0;
  }
  function polygonEncloses(outer,inner){
    if(!outer[0]?.length||!inner[0]?.length)return false;
    const a=boundsOf(outer),bounds=boundsOf(inner);
    if(!(a[0]<bounds[0]&&a[1]<bounds[1]&&a[2]>bounds[2]&&a[3]>bounds[3]))return false;
    if(!containsPoint({type:"Polygon",coordinates:outer},...inner[0][0].slice(0,2)))return false;
    // The sample point proves containment only when the boundaries never
    // cross and the inner area does not surround a hole of the outer area.
    const boundary=outer.flatMap(edges).filter(([a,b])=>
      Math.max(a[0],b[0])>=bounds[0]&&Math.min(a[0],b[0])<=bounds[2]&&
      Math.max(a[1],b[1])>=bounds[1]&&Math.min(a[1],b[1])<=bounds[3]);
    if(boundary.length){
      const innerEdges=inner.flatMap(edges);
      if(boundary.some(edge=>innerEdges.some(other=>edgesMeet(edge,other))))return false;
    }
    const shape={type:"Polygon",coordinates:inner};
    return !outer.slice(1).some(hole=>hole[0]&&containsPoint(shape,...hole[0].slice(0,2)));
  }
  const enclosureCache=new WeakMap();
  function enclosesGeometry(outer,inner){
    if(!outer||!inner||outer===inner)return false;
    if(!enclosureCache.has(outer))enclosureCache.set(outer,new WeakMap());
    const cache=enclosureCache.get(outer);
    if(!cache.has(inner)){
      const components=polygonsOf(inner),containers=polygonsOf(outer);
      cache.set(inner,components.length>0&&components.every(part=>
        containers.some(container=>polygonEncloses(container,part))));
    }
    return cache.get(inner);
  }
  function enclosedAreaIds(areas){
    const byLayer=new Map();
    for(const area of areas){
      if(!byLayer.has(area.layerId))byLayer.set(area.layerId,[]);
      byLayer.get(area.layerId).push(area);
    }
    const ids=new Set();
    for(const sameLayer of byLayer.values())for(const inner of sameLayer)
      if(sameLayer.some(outer=>outer!==inner&&enclosesGeometry(outer.geometry,inner.geometry)))ids.add(inner.id);
    return ids;
  }
  const api=Object.freeze({pointCount,tolerance,simplifyRing,withTolerance,simplify,prepare,containsPoint,areaSquareMeters,enclosedAreaIds});
  root.Pin2MapAreaGeometry=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
