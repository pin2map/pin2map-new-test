"use strict";
(function(root){
  const plan=root.Pin2MapOfflineMapPlan||require("./offline-map-plan.js");
  const wrap=(x,n)=>(x%n+n)%n;
  const latitude=y=>Math.atan(Math.sinh(Math.PI*(1-2*y)))*180/Math.PI;
  const cellId=(style,z,x,y)=>["ofm","planet",style,z,wrap(x,2**z),y].join("_");
  function cell(style,z,x,y){
    const n=2**z;
    if(!Number.isInteger(z)||z<0||z>14||!Number.isInteger(x)||!Number.isInteger(y)||y<0||y>=n)
      throw new RangeError("Ungültiges Kartenfeld");
    const id=cellId(style,z,x,y);
    const center=[latitude((y+.5)/n),(x+.5)/n*360-180];
    const label=center.map((a,i)=>Math.abs(i?wrap(a+180,360)-180:a).toFixed(3)+"° "+
      (i?(wrap(a+180,360)<180?"W":"O"):(a<0?"S":"N"))).join(" ");
    const field={id,z,x:wrap(x,n),y,center,label,style};
    if(z<11)return field;
    const detail=[],size=2**(14-z);
    for(let i=0;i<size;i++)for(let j=0;j<size;j++)
      detail.push("14/"+(field.x*size+i)+"/"+(y*size+j));
    field.part=plan.section(detail,7,false);
    return field;
  }

  // Pixel coordinates are in the unwrapped world of the current map camera.
  function visible({left,top,width,height,zoom},style){
    let z=Math.min(14,Math.max(0,Math.floor(zoom)+1));
    const pixels=()=>256*2**(zoom-z);
    while(z>0&&(Math.ceil(width/pixels())+1)*(Math.ceil(height/pixels())+1)>256)z--;
    const size=pixels(),result=[];
    for(let x=Math.floor(left/size);x<Math.ceil((left+width)/size);x++)
      for(let y=Math.max(0,Math.floor(top/size));y<Math.min(2**z,Math.ceil((top+height)/size));y++){
        const a=Math.round(x*size-left),b=Math.round(y*size-top);
        result.push({...cell(style,z,x,y),key:z+"/"+x+"/"+y,left:a,top:b,
          width:Math.round((x+1)*size-left)-a,height:Math.round((y+1)*size-top)-b});
      }
    return result;
  }

  function index(packages){
    const groups=[];
    for(const pkg of packages){
      if(pkg.available!==true||pkg.origin!=="openfreemap-public")continue;
      const entries=new Map(pkg.resources.map(row=>[row.key,row]));
      // Local styles can have different zoom limits. The original, TileJSON,
      // both sprite scales and every shared glyph/tile must agree bytewise.
      const identity=[pkg.style,pkg.revision,...["source","original","sprite.json","sprite.png","sprite@2x.png","sprite@2x.json"]
        .map(key=>entries.get(key)?.hash)].join(":");
      const rows=pkg.resources.filter(row=>row.kind!=="style");
      let group=groups.find(g=>g.identity===identity&&rows.every(r=>!g.keys.has(r.key)||g.keys.get(r.key).hash===r.hash));
      if(!group){
        group={identity,revision:pkg.revision,style:pkg.style,keys:new Map(),packages:[],parents:new Set()};
        groups.push(group);
      }
      group.packages.push(pkg);
      for(const row of rows){
        group.keys.set(row.key,row);
        if(row.kind!=="tile")continue;
        let [,z,x,y]=row.key.split("/").map(Number);
        while(z>=0){
          const key=z+"/"+x+"/"+y;
          if(group.parents.has(key))break;
          group.parents.add(key);z--;x=Math.floor(x/2);y=Math.floor(y/2);
        }
      }
    }
    return groups.sort((a,b)=>b.revision.localeCompare(a.revision));
  }

  function coverage(field,groups){
    const candidates=groups.filter(g=>g.style===field.style);
    const total=field.part?.tiles.length||0;
    let group,known=0;
    for(const g of candidates){
      const count=field.part?field.part.tiles.filter(key=>g.keys.has(key)).length:0;
      if(count>known){known=count;group=g;}
    }
    const partial=candidates.some(g=>g.parents.has(field.z+"/"+field.x+"/"+field.y));
    return {group,known,total,state:total&&known===total?"complete":partial?"partial":"missing",
      estimate:Math.min(50000000,2000000+(total-known)*100000)};
  }

  function select(groups,style,viewport){
    let best,score=-1;
    const z=Math.max(0,Math.min(14,Math.floor(viewport.zoom-1)));
    const region=plan.region(viewport.bounds);
    const keys=root.Pin2MapOfflineMapCoverage.plan(region,z,z);
    for(const g of groups.filter(g=>g.style===style)){
      let value=0;
      for(const key of keys){
        let [level,x,y]=key.split("/").map(Number);
        while(level>=0){
          if(g.keys.has("tile/"+level+"/"+x+"/"+y)){value+=2**(level-z);break;}
          level--;x=Math.floor(x/2);y=Math.floor(y/2);
        }
      }
      if(value>score){best=g;score=value;}
    }
    return best;
  }
  const api=Object.freeze({cell,cellId,visible,index,coverage,select});
  root.Pin2MapOfflineMapGrid=api;
  if(typeof module!=="undefined")module.exports=api;
})(globalThis);
