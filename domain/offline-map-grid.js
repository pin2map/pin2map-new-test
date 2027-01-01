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
    if(z<10)return field;
    const detail=[],size=2**(14-z);
    for(let i=0;i<size;i++)for(let j=0;j<size;j++)
      detail.push("14/"+(field.x*size+i)+"/"+(y*size+j));
    field.part=plan.section(detail,7,false);
    return field;
  }

  // Pixel coordinates are in the unwrapped world of the current map camera.
  function visible({left,top,width,height,zoom},style){
    let z=Math.min(14,Math.max(0,Math.floor(zoom)));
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
      estimate:2000000+(total-known)*100000};
  }

  const position=({z,x,y})=>({z,x,y});
  function children({style,z,x,y}){
    return [0,1,2,3].map(i=>cell(style,z+1,2*x+(i>>1),2*y+i%2));
  }
  function contains(a,b){
    const scale=2**(b.z-a.z);
    return scale>=1&&a.x===Math.floor(b.x/scale)&&a.y===Math.floor(b.y/scale);
  }

  // Store disjoint XYZ roots, never a flattened list of the world's Z14 tiles.
  // Removing a descendant retains only the siblings on the path down to it.
  class Selection {
    constructor(style){
      this.style=style;
      this.roots=new Map();
      this.counts=new Map();
      this.tiles=0;
    }
    get size(){return this.roots.size;}
    save(){return Array.from(this.roots.values(),position);}
    parent(f){
      for(let z=f.z;z>=10;z--){
        const scale=2**(f.z-z);
        const item=this.roots.get(cellId(this.style,z,Math.floor(f.x/scale),Math.floor(f.y/scale)));
        if(item)return item;
      }
    }
    state(f){
      if(f.style!==this.style)return "none";
      if(this.parent(f))return "all";
      const count=this.counts.get(f.id);
      return !count?"none":count===4**(14-f.z)?"all":"some";
    }
    record(f,add){
      if(add)this.roots.set(f.id,{...position(f),style:this.style,id:f.id});
      else this.roots.delete(f.id);
      // Internal subtree nodes plus the distinct paths back to Z7.
      this.tiles+=(add?1:-1)*(4**(15-f.z)-4)/3;
      for(let z=f.z;z>=0;z--){
        const scale=2**(f.z-z);
        const id=cellId(this.style,z,Math.floor(f.x/scale),Math.floor(f.y/scale));
        const count=(this.counts.get(id)||0)+(add?1:-1)*4**(14-f.z);
        if(z>=7&&(!count||!this.counts.has(id)))this.tiles+=add?1:-1;
        if(count)this.counts.set(id,count);
        else this.counts.delete(id);
      }
    }
    set(f,add){
      if(f.style!==this.style||f.z<10||f.z>14)throw new RangeError("Ungültige Feldauswahl");
      const parent=this.parent(f);
      if(parent){
        if(add)return;
        this.record(parent,false);
        let cursor=parent;
        while(cursor.z<f.z){
          for(const child of children(cursor)){
            if(contains(child,f))cursor=child;
            else this.record(child,true);
          }
        }
      }else{
        if(this.counts.has(f.id))
          for(const item of this.roots.values())if(contains(f,item))this.record(item,false);
        if(add)this.record(f,true);
      }
    }
    *fields(){
      for(const {z,x,y} of this.roots.values())yield cell(this.style,z,x,y);
    }
    *parts(){
      for(const field of this.fields()){
        // Z11 is a geographically coherent 64-detail subset of the 96 limit.
        if(field.z===10)yield* children(field);
        else yield field;
      }
    }
    estimate(groups,paused=[]){
      // Count intersections with local data, without expanding the selected
      // world into millions of detail keys. Never combine competing editions.
      const known=new Set();
      const matches=key=>{
        const [,z,x,y]=key.split("/").map(Number);
        if(z<7||z>14)return false;
        return this.counts.has(cellId(this.style,z,x,y))||this.parent({z,x,y});
      };
      let best=0;
      for(const group of groups){
        if(group.style!==this.style)continue;
        const keys=[];
        for(const [key,row] of group.keys)if(row.kind==="tile"&&matches(key))keys.push(key);
        if(keys.length>best){
          known.clear();best=keys.length;
          for(const key of keys)known.add(key);
        }
      }
      for(const job of paused)if(job.field.style===this.style&&!job.expected&&this.state(job.field)==="all")
        for(const row of job.resources)if(row.kind==="tile"&&matches(row.key))known.add(row.key);
      const tiles=this.tiles-known.size;
      // One shared style/source, both sprite scales and initial font ranges.
      // Later glyph ranges and actual response sizes are unknown until read.
      const bytes=this.size?2000000+tiles*100000:0;
      return {tiles,bytes,blocks:Math.max(Math.ceil(bytes/48000000),Math.ceil(tiles/3000))};
    }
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
  const api=Object.freeze({Selection,cell,cellId,visible,index,coverage,select});
  root.Pin2MapOfflineMapGrid=api;
  if(typeof module!=="undefined")module.exports=api;
})(globalThis);
