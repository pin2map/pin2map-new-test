"use strict";

(function(root){
  const maxLatitude=85.0511287798066;
  const earthRadius=6378137;
  const circumference=2*Math.PI*earthRadius;
  const limit=3000;
  const budgets={tiles:limit,bytes:50_000_000,parallel:4};

  function isLongitude(value){
    return Number.isFinite(value)&&Math.abs(value)<=180;
  }

  function project(lat,lng){
    if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90)
      throw new TypeError("Ungültige Koordinaten");
    const bounded=Math.min(maxLatitude,Math.max(-maxLatitude,lat))*Math.PI/180;
    return [(lng+180)/360,Math.min(1,Math.max(0,(1-Math.asinh(Math.tan(bounded))/Math.PI)/2))];
  }

  function unroll(lng,reference){
    return lng-360*Math.round((lng-reference)/360);
  }

  function segmentIntersects(x,y,a,b,padding){
    let start=0,end=1;
    for(let axis=0;axis<2;axis++){
      const delta=b[axis]-a[axis];
      const lower=(axis===0?x:y)-padding[axis];
      const upper=lower+1+2*padding[axis];
      if(!delta){
        if(a[axis]<lower||a[axis]>upper)return false;
        continue;
      }
      const t0=(lower-a[axis])/delta,t1=(upper-a[axis])/delta;
      start=Math.max(start,Math.min(t0,t1));
      end=Math.min(end,Math.max(t0,t1));
      if(start>end)return false;
    }
    return true;
  }

  function enumerate(coverage,minZoom,maxZoom,maxTiles,ceiling){
    if(!Number.isInteger(minZoom)||!Number.isInteger(maxZoom)||minZoom<0||maxZoom<minZoom||maxZoom>24)
      throw new RangeError("Ungültige Zoomstufen");
    if(!Number.isInteger(maxTiles)||maxTiles<1||maxTiles>ceiling)
      throw new RangeError("Ungültige Kachelgrenze");
    const tiles=new Set();
    function add(z,x,y,n){
      tiles.add(z+"/"+((x%n+n)%n)+"/"+y);
      if(tiles.size>maxTiles)throw new RangeError("Kartenbereich überschreitet die Kachelgrenze");
    }
    for(let z=minZoom;z<=maxZoom;z++){
      const n=2**z;
      if(coverage.kind==="region"){
        const {south,west,north,east}=coverage;
        if(![south,north].every(Number.isFinite)||south>north||!isLongitude(west)||!isLongitude(east))
          throw new TypeError("Ungültiger Kartenbereich");
        const [left,bottom]=project(south,west).map(value=>value*n);
        const [right,top]=project(north,east<west?east+360:east).map(value=>value*n);
        for(let y=Math.max(0,Math.floor(top));y<=Math.min(n-1,Math.floor(bottom));y++)
          for(let x=Math.floor(left);x<=Math.floor(right);x++)add(z,x,y,n);
      }else if(coverage.kind==="corridor"){
        const {chains,radiusMeters}=coverage;
        if(!Array.isArray(chains)||!Number.isFinite(radiusMeters)||radiusMeters<=0||radiusMeters>5000)
          throw new TypeError("Ungültiger Korridor");
        for(const chain of chains){
          let previous;
          for(const [lat,rawLng] of chain){
            if(!isLongitude(rawLng))throw new TypeError("Ungültige Koordinaten");
            const lng=previous?unroll(rawLng,previous.lng):rawLng;
            const point={lat,lng,xy:project(lat,lng).map(value=>value*n)};
            const from=previous||point;
            const extreme=Math.min(maxLatitude,Math.max(Math.abs(from.lat),Math.abs(lat))+radiusMeters/110000);
            const pad=radiusMeters*n/(circumference*Math.cos(extreme*Math.PI/180));
            const minY=Math.max(0,Math.floor(Math.min(from.xy[1],point.xy[1])-pad));
            const maxY=Math.min(n-1,Math.floor(Math.max(from.xy[1],point.xy[1])+pad));
            for(let y=minY;y<=maxY;y++){
              const dy=point.xy[1]-from.xy[1];
              const low=dy?Math.max(0,Math.min(1,(y-pad-from.xy[1])/dy)):0;
              const high=dy?Math.max(0,Math.min(1,(y+1+pad-from.xy[1])/dy)):1;
              const dx=point.xy[0]-from.xy[0];
              const xa=from.xy[0]+low*dx,xb=from.xy[0]+high*dx;
              for(let x=Math.floor(Math.min(xa,xb)-pad);x<=Math.floor(Math.max(xa,xb)+pad);x++){
                if(segmentIntersects(x,y,from.xy,point.xy,[pad,pad]))add(z,x,y,n);
              }
            }
            previous=point;
          }
        }
      }else throw new TypeError("Unbekannte Abdeckungsart");
    }
    if(!tiles.size)throw new RangeError("Keine Kartenkacheln im Bereich");
    return [...tiles];
  }

  function collect(area,min,max,count=limit){return enumerate(area,min,max,count,limit);}
  // Planning does not grant permission to download the whole union.
  function plan(area,min,max){return enumerate(area,min,max,100000,100000);}

  function check(requiredKeys,availableKeys){
    const required=new Set(requiredKeys);
    const missing=[...required].filter(key=>!availableKeys.has(key));
    return {state:!required.size||!missing.length?"complete":
      missing.length===required.size?"absent":"partial",missing};
  }

  const api=Object.freeze({collect,plan,check,budgets:Object.freeze(budgets)});
  root.Pin2MapOfflineMapCoverage=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
