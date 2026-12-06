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
  const boundaryCache=new WeakMap();
  const overlapCache=new WeakMap();

  function intersectsBounds(a,b){
    return a[0]<=b[2]&&b[0]<=a[2]&&a[1]<=b[3]&&b[1]<=a[3];
  }
  function segmentBounds(a,b){
    return [Math.min(a[0],b[0]),Math.min(a[1],b[1]),
      Math.max(a[0],b[0]),Math.max(a[1],b[1])];
  }
  function boundaryTree(segments){
    const bounds=[Infinity,Infinity,-Infinity,-Infinity];
    for(const segment of segments){
      const b=segment.bounds;
      bounds[0]=Math.min(bounds[0],b[0]);bounds[1]=Math.min(bounds[1],b[1]);
      bounds[2]=Math.max(bounds[2],b[2]);bounds[3]=Math.max(bounds[3],b[3]);
    }
    if(segments.length<=12)return {bounds,segments};
    // Balanced hierarchy of bounding boxes, split along the wider axis.
    const axis=bounds[2]-bounds[0]>=bounds[3]-bounds[1]?0:1;
    segments.sort((a,b)=>(a.bounds[axis]+a.bounds[axis+2])-(b.bounds[axis]+b.bounds[axis+2]));
    const middle=segments.length>>>1;
    return {bounds,left:boundaryTree(segments.slice(0,middle)),
      right:boundaryTree(segments.slice(middle))};
  }
  function visitBoundary(node,query,visit){
    if(!intersectsBounds(node.bounds,query))return false;
    if(node.segments)return node.segments.some(segment=>
      intersectsBounds(segment.bounds,query)&&visit(segment));
    return visitBoundary(node.left,query,visit)||visitBoundary(node.right,query,visit);
  }
  function boundaryOf(polygon){
    let boundary=boundaryCache.get(polygon);
    if(boundary)return boundary;
    const segments=[];
    polygon.forEach((ring,ringIndex)=>{
      for(let i=0;i<ring.length;i++){
        const a=ring[i],b=ring[(i+1)%ring.length];
        if(a[0]!==b[0]||a[1]!==b[1])
          segments.push({a,b,bounds:segmentBounds(a,b),ringIndex});
      }
    });
    const exterior=segments.filter(segment=>segment.ringIndex===0);
    boundary={segments,exterior,tree:boundaryTree(segments.slice())};
    boundaryCache.set(polygon,boundary);
    return boundary;
  }
  function side(p,q,r){
    return Math.sign((q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]));
  }
  function strictlyInside({tree},point){
    const [x,y]=point;
    const crossed=new Set();
    const onBoundary=visitBoundary(tree,[x,y,Infinity,y],({a,b,bounds,ringIndex})=>{
      if(x>=bounds[0]&&x<=bounds[2]&&side(a,b,point)===0)return true;
      // Match the operand order of containsPoint at nearly collinear points.
      if((b[1]>y)!==(a[1]>y)&&x<(a[0]-b[0])*(y-b[1])/(a[1]-b[1])+b[0]){
        if(crossed.has(ringIndex))crossed.delete(ringIndex);
        else crossed.add(ringIndex);
      }
      return false;
    });
    return !onBoundary&&crossed.size===1&&crossed.has(0);
  }
  function edgeKey(a,b){
    const first=a[0]<b[0]||a[0]===b[0]&&a[1]<=b[1];
    return first?JSON.stringify([a[0],a[1],b[0],b[1]]):JSON.stringify([b[0],b[1],a[0],a[1]]);
  }
  function polygonsOverlap(left,right){
    const a=boundsOf(left),b=boundsOf(right);
    if(a[2]<=b[0]||b[2]<=a[0]||a[3]<=b[1]||b[3]<=a[1])return false;
    const first=boundaryOf(left),second=boundaryOf(right);
    if(left[0]?.[0]&&strictlyInside(second,left[0][0])||
       right[0]?.[0]&&strictlyInside(first,right[0][0]))return true;
    const [smaller,larger]=first.segments.length<=second.segments.length
      ?[first,second]:[second,first];
    let touched=false;
    const crosses=smaller.segments.some(({a:p,b:q,bounds})=>visitBoundary(larger.tree,bounds,({a:r,b:s})=>{
      const pq=side(p,q,r)*side(p,q,s);
      if(pq>0)return false;
      const rs=side(r,s,p)*side(r,s,q);
      if(rs>0)return false;
      touched=true;
      return pq<0&&rs<0;
    }));
    if(crosses)return true;
    // Without boundary contact, the first exterior points already settle
    // containment. Only touching rings need vertex and midpoint sampling.
    if(!touched)return false;
    const interiorEdge=(source,target)=>source.exterior.some(({a:p,b:q})=>
      strictlyInside(target,p)||strictlyInside(target,[(p[0]+q[0])/2,(p[1]+q[1])/2]));
    if(interiorEdge(first,second)||interiorEdge(second,first))return true;
    // Preserve coincident-boundary detection, including matching hole edges.
    if(first.segments.length!==second.segments.length)return false;
    const keys=new Set(second.segments.map(({a,b})=>edgeKey(a,b)));
    return first.segments.every(({a,b})=>keys.has(edgeKey(a,b)));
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
