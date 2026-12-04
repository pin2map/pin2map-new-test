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
  const overlapCache=new WeakMap();
  function polygonsOverlap(left,right){
    const a=boundsOf(left),b=boundsOf(right);
    if(a[2]<=b[0]||b[2]<=a[0]||a[3]<=b[1]||b[3]<=a[1])return false;
    const inside=(polygon,boundary,point)=>containsPoint({type:"Polygon",coordinates:polygon},point[0],point[1])&&
      !boundary.some(edge=>edgesMeet(edge,[point,point]));
    const insideFrom=(source,target,boundary)=>{
      const first=source[0]?.[0];
      return first&&inside(target,boundary,first);
    };
    const interiorEdge=(source,target,boundary)=>edges(source[0]).some(([p,q])=>
      inside(target,boundary,p)||inside(target,boundary,[(p[0]+q[0])/2,(p[1]+q[1])/2]));
    const sign=(p,q,r)=>Math.sign((q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]));
    const aEdges=left.flatMap(edges),bEdges=right.flatMap(edges);
    if(insideFrom(left,right,bEdges)||insideFrom(right,left,aEdges))return true;
    if(aEdges.some(([p,q])=>bEdges.some(([r,s])=>
      sign(p,q,r)*sign(p,q,s)<0&&sign(r,s,p)*sign(r,s,q)<0)))return true;
    if(interiorEdge(left,right,bEdges)||interiorEdge(right,left,aEdges))return true;
    // Coincident exterior rings, with their respective holes accounted for.
    return aEdges.length===bEdges.length&&
      aEdges.every(([p,q])=>bEdges.some(([r,s])=>
        (p[0]===r[0]&&p[1]===r[1]&&q[0]===s[0]&&q[1]===s[1])||
        (p[0]===s[0]&&p[1]===s[1]&&q[0]===r[0]&&q[1]===r[1])));
  }
  function overlappingAreaIds(areas){
    const ids=new Set();
    for(let i=0;i<areas.length;i++){
      const left=areas[i].geometry;
      if(!left)continue;
      if(!overlapCache.has(left))overlapCache.set(left,new WeakMap());
      const cached=overlapCache.get(left);
      for(let j=i+1;j<areas.length;j++){
        const right=areas[j].geometry;
        if(!right)continue;
        if(!cached.has(right))cached.set(right,polygonsOf(left).some(a=>polygonsOf(right).some(b=>polygonsOverlap(a,b))));
        if(cached.get(right)){ids.add(areas[i].id);ids.add(areas[j].id);}
      }
    }
    return ids;
  }
  const api=Object.freeze({pointCount,tolerance,simplifyRing,withTolerance,simplify,prepare,containsPoint,areaSquareMeters,overlappingAreaIds});
  root.Pin2MapAreaGeometry=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
