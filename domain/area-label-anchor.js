"use strict";
/* Derive the label anchor of a Polygon/MultiPolygon from its CURRENT visible
 * intersection with the map viewport. Pure pixel geometry, independent of
 * Leaflet or the DOM. A partially visible land area or lake must not keep its
 * label at the (offscreen) center of the complete geometry.
 */
(function(root){
  function clipRing(ring,xmin,ymin,xmax,ymax){
    let points=ring;
    for(const [inside,intersection] of [
      [p=>p.x>=xmin,(a,b)=>intersectX(a,b,xmin)],
      [p=>p.x<=xmax,(a,b)=>intersectX(a,b,xmax)],
      [p=>p.y>=ymin,(a,b)=>intersectY(a,b,ymin)],
      [p=>p.y<=ymax,(a,b)=>intersectY(a,b,ymax)]
    ]){
      const output=[];
      for(let i=0;i<points.length;i++){
        const a=points[i],b=points[(i+1)%points.length];
        const ia=inside(a),ib=inside(b);
        if(ia&&ib)output.push(b);
        else if(ia&&!ib)output.push(intersection(a,b));
        else if(!ia&&ib)output.push(intersection(a,b),b);
      }
      points=output;
      if(points.length<3)break;
    }
    return points;
  }
  function intersectX(a,b,x){
    const t=(x-a.x)/(b.x-a.x);
    return {x,y:a.y+t*(b.y-a.y)};
  }
  function intersectY(a,b,y){
    const t=(y-a.y)/(b.y-a.y);
    return {x:a.x+t*(b.x-a.x),y};
  }
  function contains(ring,point){
    let hit=false;
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const a=ring[i],b=ring[j];
      if((a.y>point.y)!==(b.y>point.y)&&
         point.x<(b.x-a.x)*(point.y-a.y)/(b.y-a.y)+a.x)hit=!hit;
    }
    return hit;
  }
  function centroid(ring){
    let sum=0,x=0,y=0;
    for(let i=0;i<ring.length;i++){
      const a=ring[i],b=ring[(i+1)%ring.length];
      const cross=a.x*b.y-b.x*a.y;
      sum+=cross;x+=(a.x+b.x)*cross;y+=(a.y+b.y)*cross;
    }
    if(Math.abs(sum)>1e-5)return {x:x/(3*sum),y:y/(3*sum)};
    return {x:ring.reduce((n,p)=>n+p.x,0)/ring.length,
      y:ring.reduce((n,p)=>n+p.y,0)/ring.length};
  }
  function nearestSquared(point,ring){
    let best=Infinity;
    for(let i=0;i<ring.length;i++){
      const a=ring[i],b=ring[(i+1)%ring.length];
      const dx=b.x-a.x,dy=b.y-a.y,den=dx*dx+dy*dy;
      const t=den?Math.max(0,Math.min(1,((point.x-a.x)*dx+(point.y-a.y)*dy)/den)):0;
      best=Math.min(best,(point.x-a.x-dx*t)**2+(point.y-a.y-dy*t)**2);
    }
    return best;
  }
  function visibleAnchor(geometry,project,width,height,{padding=42,accept=()=>true}={}){
    if(!geometry||!["Polygon","MultiPolygon"].includes(geometry.type))return null;
    const border=Math.min(padding,width*.22,height*.22);
    const left=border,top=border,right=width-border,bottom=height-border;
    if(right<=left||bottom<=top)return null;
    const polygons=geometry.type==="Polygon"?[geometry.coordinates]:geometry.coordinates;
    let best=null;
    for(const rings of polygons){
      if(!rings?.[0]?.length)continue;
      const outer=rings[0].map(p=>project({lat:p[1],lng:p[0]}));
      const bounds={minX:Infinity,maxX:-Infinity,minY:Infinity,maxY:-Infinity};
      for(const point of outer){
        bounds.minX=Math.min(bounds.minX,point.x);bounds.maxX=Math.max(bounds.maxX,point.x);
        bounds.minY=Math.min(bounds.minY,point.y);bounds.maxY=Math.max(bounds.maxY,point.y);
      }
      if(bounds.maxX<left||bounds.minX>right||bounds.maxY<top||bounds.minY>bottom)continue;
      const clipped=clipRing(outer,left,top,right,bottom);
      if(clipped.length<3)continue;
      const holes=rings.slice(1).map(r=>r.map(p=>project({lat:p[1],lng:p[0]})));
      const valid=point=>contains(clipped,point)&&!holes.some(h=>contains(h,point));
      let xmin=right,xmax=left,ymin=bottom,ymax=top;
      for(const point of clipped){
        xmin=Math.min(xmin,point.x);xmax=Math.max(xmax,point.x);
        ymin=Math.min(ymin,point.y);ymax=Math.max(ymax,point.y);
      }
      const cx=(xmin+xmax)/2,cy=(ymin+ymax)/2;
      const candidates=[centroid(clipped),{x:cx,y:cy}];
      // Grid probes handle long narrow lakes and highly concave polygons,
      // where the centroid may lie outside the geometry or inside a hole.
      for(let iy=0;iy<=12;iy++)for(let ix=0;ix<=12;ix++)
        candidates.push({x:xmin+(xmax-xmin)*ix/12,
          y:ymin+(ymax-ymin)*iy/12});
      // Edges of small clipped components still supply valid candidates.
      for(let i=0;i<clipped.length;i+=Math.max(1,Math.ceil(clipped.length/48))){
        const a=clipped[i],b=clipped[(i+1)%clipped.length];
        candidates.push({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
      }
      for(const point of candidates){
        if(!accept(point)||!valid(point))continue;
        const clearance=nearestSquared(point,clipped);
        const centerPenalty=((point.x-width/2)/width)**2+
          ((point.y-height/2)/height)**2;
        // Prefer an interior point with space for a legible label, and
        // prefer the middle of the VIEWPORT rather than the whole polygon.
        const score=Math.min(clearance,3600)-150*centerPenalty;
        if(!best||score>best.score)best={point,score};
      }
    }
    return best?.point||null;
  }
  function interiorAnchor(geometry){
    const polygons=geometry?.type==="Polygon"?[geometry.coordinates]:
      geometry?.type==="MultiPolygon"?geometry.coordinates:[];
    let best=null,clearance=0;
    for(const coordinates of polygons){
      const rings=coordinates.map(ring=>ring.map(([x,y])=>({x,y})));
      if(!rings[0]?.length)continue;
      let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
      for(const {x,y} of rings[0]){
        left=Math.min(left,x);right=Math.max(right,x);
        top=Math.min(top,y);bottom=Math.max(bottom,y);
      }
      const w=(right-left)/2,h=(bottom-top)/2;
      if(!(w>0&&h>0)||Math.min(w,h)<=clearance)continue;
      const x=left+w,y=top+h;
      const [outer,...holes]=rings;
      const inside=point=>contains(outer,point)&&!holes.some(ring=>contains(ring,point));
      const distance=point=>{
        let squared=Infinity;
        for(const ring of rings)squared=Math.min(squared,nearestSquared(point,ring));
        return Math.sqrt(squared)*(inside(point)?1:-1);
      };
      const consider=(point,d)=>{
        if(d>clearance){best=point;clearance=d;}
      };
      // Half-open scan-line crossings give an interior seed even when the
      // bounds center and centroid both fall in a hole or beyond a concavity.
      const crossings=[];
      for(const ring of rings){
        for(let i=0,j=ring.length-1;i<ring.length;j=i++){
          const a=ring[i],b=ring[j];
          if((a.y>y)!==(b.y>y))crossings.push((b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x);
        }
      }
      crossings.sort((a,b)=>a-b);
      let widest=0,seed=null;
      for(let i=0;i+1<crossings.length;i+=2){
        const width=crossings[i+1]-crossings[i];
        if(width>widest){widest=width;seed={x:crossings[i]+width/2,y};}
      }
      if(seed)consider(seed,distance(seed));
      // Polylabel-style branch and bound. Distance to the polygon can improve
      // by at most the distance from the cell center to its furthest corner.
      const precision=Math.max(w,h)/128;
      const cell=(x,y,w,h)=>{
        const point={x,y},d=distance(point);
        consider(point,d);
        return {x,y,w,h,max:d+Math.hypot(w,h)};
      };
      const pending=[cell(x,y,w,h)];
      while(pending.length){
        const c=pending.pop();
        if(Math.min(c.max,w,h)<=clearance+precision)continue;
        const horizontal=c.w>=c.h;
        const dw=horizontal?c.w/2:0,dh=horizontal?0:c.h/2;
        const cells=[cell(c.x-dw,c.y-dh,c.w-dw,c.h-dh),
          cell(c.x+dw,c.y+dh,c.w-dw,c.h-dh)];
        cells.sort((a,b)=>a.max-b.max);
        pending.push(...cells);
      }
    }
    return best?{lat:best.y,lng:best.x}:null;
  }
  const api=Object.freeze({clipRing,contains,centroid,visibleAnchor,interiorAnchor});
  root.Pin2MapAreaLabelAnchor=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
