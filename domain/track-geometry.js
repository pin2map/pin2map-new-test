"use strict";
(function(root){
 const rad=Math.PI/180;
 const dot=(a,b)=>a.reduce((sum,value,i)=>sum+value*b[i],0);
 const vector=([lat,lon])=>[Math.cos(lat*rad)*Math.cos(lon*rad),Math.cos(lat*rad)*Math.sin(lon*rad),Math.sin(lat*rad)];
 const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
 const angle=(a,b)=>Math.atan2(Math.hypot(...cross(a,b)),dot(a,b));
 function segmentDistance(point,a,b){
  const u=vector(a),v=vector(b),p=vector(point),length=angle(u,v);
  let nearest=Math.min(angle(p,u),angle(p,v));
  const normal=cross(u,v);
  const size=Math.hypot(...normal);
  if(size<1e-12)return nearest;
  const n=normal.map(c=>c/size),projection=p.map((c,i)=>c-dot(p,n)*n[i]);
  const norm=Math.hypot(...projection);
  if(norm<1e-12)return nearest;
  const q=projection.map(c=>c/norm);
  if(angle(u,q)+angle(q,v)<=length+1e-9)nearest=Math.min(nearest,angle(p,q));
  return nearest;
 }
 function assign(tracks,waypoints){
  for(const waypoint of waypoints){
   let best=Infinity,owner=tracks[0];
   for(const track of tracks){
    const gaps=new Set(track.trackGaps);
    const point=[waypoint.lat,waypoint.lng];
    track.chains.forEach((chain,index)=>{
     if(gaps.has(index))return;
     for(let i=1;i<chain.length;i++){
      const d=segmentDistance(point,chain[i-1],chain[i]);
      if(d<best-1e-12){best=d;owner=track;}
     }
    });
   }
   owner?.waypoints.push(waypoint);
  }
 }
 function length(track){
  const gaps=new Set(track.trackGaps);
  return track.chains.reduce((sum,chain,i)=>sum+(gaps.has(i)?0:chain.slice(1).reduce(
   (part,p,j)=>part+angle(vector(chain[j]),vector(p))*6371000,0)),0);
 }
 function reverse(track){
  track.chains=track.chains.map(chain=>[...chain].reverse()).reverse();
  track.trackGaps=(track.trackGaps||[]).map(i=>track.chains.length-1-i).reverse();
  if(track.trackSamples)track.trackSamples=track.trackSamples.map(chain=>[...chain].reverse()).reverse();
  track.trackReversed=!track.trackReversed;
  const generated=track.trackElevationLine;
  if(generated&&track.note?.split("\n")[generated.index]===generated.text){
   const lines=track.note.split("\n");
   const text="Aufstieg "+generated.down+" m · Abstieg "+generated.up+" m";
   lines[generated.index]=text;
   track.note=lines.join("\n");
   track.trackElevationLine={index:generated.index,text,up:generated.down,down:generated.up};
  }
  return track;
 }
 const api={assign,length,reverse,segmentDistance};
 root.Pin2MapTrackGeometry=api;
 if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
