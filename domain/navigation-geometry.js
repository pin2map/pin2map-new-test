"use strict";
(function(root){
  const rad=Math.PI/180,R=6371000,clamp=(n,a,b)=>Math.max(a,Math.min(n,b));
  const wrap=d=>((d+540)%360)-180;
  function valid(p){
    return Array.isArray(p)&&Number.isFinite(p[0])&&Math.abs(p[0])<=90&&Number.isFinite(p[1])&&Math.abs(p[1])<=180;
  }
  function distance(a,b){
    const h=Math.sin((b[0]-a[0])*rad/2)**2+
      Math.cos(a[0]*rad)*Math.cos(b[0]*rad)*Math.sin(wrap(b[1]-a[1])*rad/2)**2;
    return 2*R*Math.asin(Math.sqrt(clamp(h,0,1)));
  }
  function bearing(a,b){
    const f=a[0]*rad,t=b[0]*rad,d=wrap(b[1]-a[1])*rad;
    return Math.atan2(Math.sin(d)*Math.cos(t),Math.cos(f)*Math.sin(t)-Math.sin(f)*Math.cos(t)*Math.cos(d))/rad;
  }
  function move(a,angle,meters){
    const s=meters/R,lat=a[0]*rad,theta=angle*rad;
    const y=Math.asin(clamp(Math.sin(lat)*Math.cos(s)+Math.cos(lat)*Math.sin(s)*Math.cos(theta),-1,1));
    const dx=Math.atan2(Math.sin(theta)*Math.sin(s)*Math.cos(lat),Math.cos(s)-Math.sin(lat)*Math.sin(y));
    return [y/rad,wrap(a[1]+dx/rad)];
  }
  function locate(values,m){
    let lo=0,hi=values.length-1;
    while(lo+1<hi){
      const mid=(lo+hi)>>1;
      if(values[mid]<=m)lo=mid;else hi=mid;
    }
    return lo;
  }
  function pointAt({points,offsets,length},m){
    if(m<=0)return points[0];
    if(m>=length)return points.at(-1);
    const i=locate(offsets,m);
    if(offsets[i]===m)return points[i];
    return move(points[i],bearing(points[i],points[i+1]),m-offsets[i]);
  }
  // Spherical along-track projection onto the minor arc, clamped to its ends.
  function project(p,a,b,offset,length){
    const angle=bearing(a,b),d=distance(a,p)/R,delta=(bearing(a,p)-angle)*rad;
    const s=Math.atan2(Math.sin(d)*Math.cos(delta),Math.cos(d))*R;
    let m=clamp(s,0,length);
    if(s<0&&distance(b,p)<d*R)m=length;
    const point=m===0?a:m===length?b:move(a,angle,m);
    return {point,cross:distance(p,point),along:offset+m,heading:m===length?wrap(bearing(b,a)+180):bearing(point,b)};
  }
  // Metric balls bound blocks of the polyline. Search nearby blocks first;
  // even a very long segment or a date-line crossing cannot be culled by a flat box.
  const indexes=new WeakMap();
  function blocks(chain){
    if(indexes.has(chain))return indexes.get(chain);
    const rows=[];
    for(let i=0;i<chain.points.length-1;i+=64){
      const end=Math.min(i+64,chain.points.length-1);
      const center=chain.points[i],radius=chain.offsets[end]-chain.offsets[i];
      rows.push({i,end,center,radius});
    }
    indexes.set(chain,rows);
    return rows;
  }
  function matches(chain,p,{accuracy=5,anchor,window=Infinity,heading,speed}={}){
    if(!valid(p))return [];
    const {points,offsets}=chain,margin=clamp(accuracy,5,25);
    const first=anchor==null?0:Math.max(0,anchor-window),last=anchor==null?chain.length:anchor+window;
    const order=[];
    for(const row of blocks(chain)){
      if(offsets[row.i]>last||offsets[row.end]<first)continue;
      order.push({row,lower:distance(row.center,p)-row.radius});
    }
    order.sort((a,b)=>a.lower-b.lower);
    let best=Infinity;
    const hits=[];
    for(const {row,lower} of order){
      if(lower>best+margin)break;
      for(let i=row.i;i<row.end;i++){
        if(offsets[i]>last||offsets[i+1]<first)continue;
        const candidate=project(p,points[i],points[i+1],offsets[i],offsets[i+1]-offsets[i]);
        if(candidate.along<first||candidate.along>last||candidate.cross>best+margin)continue;
        const turn=Number.isFinite(heading)&&heading>=0&&heading<360&&speed>2?
          Math.abs(wrap(candidate.heading-heading)):0;
        candidate.score=candidate.cross+turn/180*margin*1.6;
        best=Math.min(best,candidate.score);
        hits.push(candidate);
      }
    }
    const choices=[];
    for(const hit of hits.sort((a,b)=>a.score-b.score)){
      if(hit.score>best+margin)break;
      if(!choices.some(h=>Math.abs(h.along-hit.along)<=Math.max(12,margin*2)))choices.push(hit);
      if(choices.length===12)break;
    }
    return choices;
  }
  const api={valid,distance,bearing,wrap,pointAt,matches,locate,clamp};
  root.Pin2MapNavigationGeometry=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(globalThis);
