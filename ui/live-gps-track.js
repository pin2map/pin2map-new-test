"use strict";
(function(root){
 const pointOf=fix=>[fix.lat,fix.lng];
 function bindOption(option,onChange){option.addEventListener("change",()=>onChange(option.checked));}
 function distance(a,b){
  const rad=Math.PI/180,delta=(b.lng-a.lng)*rad;
  const h=Math.sin((b.lat-a.lat)*rad/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin(delta/2)**2;
  return 12742000*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h))));
 }
 class LiveGpsTrack{
  constructor(onChange=()=>{}){this.onChange=onChange;this.reset();}
  reset(){this.session={sections:[],startedAt:null};this.breakSection();this.onChange();}
  breakSection(){this.section=null;this.lastReliable=null;}
  fix(point,time){
   if(!Number.isFinite(point.accuracy)||point.accuracy>35)return;
   if(this.lastReliable!==null&&time<=this.lastReliable)return;
   if(this.lastReliable!==null&&time-this.lastReliable>60000)this.breakSection();
   const prior=this.section?.at(-1);
   if(prior){
    const meters=distance(prior.point,point),seconds=(time-this.lastReliable)/1000;
    if(meters>Math.max(80,seconds*110))return;
    this.lastReliable=time;
    if(meters<Math.max(5,(point.accuracy+prior.point.accuracy)/2))return;
   }
   if(!this.section){this.section=[];this.session.sections.push(this.section);}
   this.lastReliable=time;
   this.session.startedAt??=time;
   this.section.push({point,time});this.onChange();
  }
  snapshot(){
   const {sections,startedAt}=this.session,chains=[],trackGaps=[];
   let previous;
   for(const section of sections){
    const coordinates=section.map(fix=>pointOf(fix.point));
    if(previous){trackGaps.push(chains.length);chains.push([previous,coordinates[0]]);}
    if(coordinates.length>1)chains.push(coordinates);
    previous=coordinates.at(-1);
   }
   return {kind:"track",chains,trackGaps,startedAt,start:sections[0]?.[0]?.point,
    session:this.session,cut:sections.map(section=>section.length)};
  }
  consume(snapshot,active,point,time){
   if(snapshot.session!==this.session)return;
   const source=this.session.sections;
   const boundary=this.section;
   const remaining=source.map((section,index)=>section.slice(snapshot.cut[index]||0)).filter(section=>section.length);
   this.session={sections:remaining,startedAt:remaining[0]?.[0]?.time??null};
   this.section=boundary&&source.at(-1)===boundary&&remaining.length?remaining.at(-1):null;
   if(!this.section)this.lastReliable=null;
   if(active&&!remaining.length&&point)this.fix(point,time);
   this.onChange();
  }
 }
 root.Pin2MapLiveGpsTrack={LiveGpsTrack,bindOption};
 if(typeof module!=="undefined"&&module.exports)module.exports=root.Pin2MapLiveGpsTrack;
})(typeof window!=="undefined"?window:globalThis);
