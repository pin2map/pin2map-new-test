"use strict";
(function(root){
 const {guidance,readableLocalName,walking,nextLocalTime}=root.Pin2MapTransitJourney;
 const clock=new Intl.DateTimeFormat("de-DE",{hour:"2-digit",minute:"2-digit"});
 const minute=60000;
 const time=value=>clock.format(value)+" Uhr";
 const name=stop=>({START:"Start",END:"Ziel"})[stop?.name]||readableLocalName(stop?.name);
 const stopLabel=stop=>[name(stop),stop?.track?"Gleis "+stop.track:""].filter(Boolean).join(" · ");
 function duration(ms){
  const n=Math.max(0,Math.round(ms/minute));
  return n>=60?Math.floor(n/60)+" Std. "+n%60+" Min.":n+" Min.";
 }
 function countdown(start,now){
  const remaining=Math.ceil((start-now)/1000);
  if(remaining<=0)return "Planmäßig";
  if(remaining<60)return "in "+remaining+" Sek.";
  if(remaining<3600){const n=Math.floor(remaining/60);return "in "+n+(n===1?" Minute":" Minuten");}
  return "in "+duration(Math.floor(remaining/60)*minute);
 }
 class TransitGuidanceView{
  constructor({document:doc,element,icons,transport,onPlan,onHide,onFocus,onMap,onEnd,onContinue,onDecide,onUndo}){
   Object.assign(this,{doc,element,icons,transport,onPlan,onHide,onFocus,onMap,onEnd,onContinue,onDecide,onUndo});
   this.node=element("transitGuide");this.overlay=element("transitGuideOverlay");
   this.node.addEventListener("pointerdown",event=>{
    if(event.target.closest("button")||!event.target.closest(".journey-cards")||this.mapMode)return;
    this.swipe={id:event.pointerId,y:event.clientY};
    this.node.setPointerCapture?.(event.pointerId);
   });
   this.node.addEventListener("pointermove",event=>{
    if(this.swipe?.id!==event.pointerId)return;
    const distance=(event.clientY-this.swipe.y)*.25;
    this.node.querySelector(".journey-cards").style.transform="translateY("+Math.max(-18,Math.min(18,distance))+"px)";
   });
   const endSwipe=(event,cancel)=>{
    if(this.swipe?.id!==event.pointerId)return;
    const offset=event.clientY-this.swipe.y;
    this.swipe=null;
    this.node.querySelector(".journey-cards")?.style.removeProperty("transform");
    if(!cancel&&Math.abs(offset)>=38)this.step(offset<0?1:-1);
    else this.render();
   };
   this.node.addEventListener("pointerup",event=>endSwipe(event,false));
   this.node.addEventListener("pointercancel",event=>endSwipe(event,true));
   this.node.addEventListener("keydown",event=>{
    if(this.mapMode||event.target.closest("input")||!["ArrowUp","ArrowDown"].includes(event.key))return;
    if(this.step(event.key==="ArrowUp"?-1:1))event.preventDefault();
   });
   this.overlay.addEventListener("keydown",event=>{
    if(event.key==="Escape"){
     if(this.modal?.kind==="compare")this.onDecide(false);
     else{this.modal=null;this.drawOverlay();}
     event.preventDefault();
    }
    if(event.key!=="Tab")return;
    const controls=[...this.overlay.querySelectorAll("button,input")],first=controls[0],last=controls.at(-1);
    if(event.shiftKey&&event.target===first){event.preventDefault();last?.focus();}
    if(!event.shiftKey&&event.target===last){event.preventDefault();first?.focus();}
   });
   doc.addEventListener("visibilitychange",()=>{if(!doc.hidden)this.render(true);});
   doc.defaultView.addEventListener("resize",()=>this.fitCards());
   doc.defaultView.visualViewport?.addEventListener("resize",()=>this.fitCards());
  }
  update(snapshot){
   const journey=snapshot?.transit?.active;
   if(this.journey!==journey){
    const wasMap=this.mapMode;
    this.journey=journey;this.browse=null;this.missed=null;this.reached=null;this.mapMode=null;this.modal=null;
    this.lastState=null;this.stamp=null;this.proposal=null;
    if(wasMap)this.onMap(null);
   }
   this.snapshot=snapshot;
   if(this.proposal!==snapshot?.transit?.proposal){
    this.proposal=snapshot?.transit?.proposal;
    this.modal=this.proposal?{kind:"compare"}:null;
    this.drawOverlay();
   }
   this.render(true);
  }
  visible(show){
   this.node.classList.toggle("hidden",!show);
   if(show){
    if(!this.timer)this.timer=this.doc.defaultView.setInterval(()=>this.render(),1000);
    this.render(true);
    if(this.mapMode)this.onMap(this.mapMode);
    this.drawOverlay();
   }else{
    this.doc.defaultView.clearInterval(this.timer);
    this.timer=null;
    this.overlay.classList.add("hidden");
    this.lastState=null;
    this.element("app").style.removeProperty("--p2m-map-mode-shift");
    this.onFocus(null,false,null);
    if(this.mapMode)this.onMap(null);
   }
  }
  make(tag,cls,value){
   const node=this.doc.createElement(tag);
   if(cls)node.className=cls;
   if(value!=null)node.textContent=value;
   return node;
  }
  button(label,action,{icon,cls="",title=false}={}){
   const button=this.make("button",cls||null,title||!icon?label:null);
   button.type="button";button.setAttribute("aria-label",label);
   if(icon){button.prepend(this.icons.svg(icon,this.doc));button.title=label;}
   button.addEventListener("click",action);
   return button;
  }
  icon(label,icon,action,cls=""){return this.button(label,action,{icon,cls:"journey-icon "+cls});}
  step(delta){
   if(!this.state||this.state.phase==="completed")return false;
   const start=this.browse??Math.max(0,this.state.current>=0?this.state.current:this.state.next-1);
   const index=Math.max(0,Math.min(this.journey.legs.length-2,start+delta));
   if(start===index)return false;
   this.browse=index;this.render(true);
   return true;
  }
  setMap(mode){
   this.mapMode=mode;this.render(true);
   this.onMap(mode);
  }
  cardData(index){
   const {legs}=this.journey,leg=legs[index];
   if(index===legs.length)return {icon:"flag",title:"Ankunft am Ziel",lines:[name(legs.at(-1)?.to)],start:this.journey.end};
   const foot=walking(leg.mode),transfer=foot&&index>0&&index<legs.length-1;
   let [icon,title]=this.transport[leg.mode]||["route","Fahrt"];
   if(transfer)title="Umsteigen";
   else if(!foot&&leg.line)title=leg.line;
   const toward=transfer&&leg.to?.track?"Gleis "+leg.to.track:foot?name(leg.to):readableLocalName(leg.headsign);
   const lines=[toward&&"Richtung: "+toward];
   if(!foot)lines.push("Ausstieg: "+time(leg.end),stopLabel(leg.to)&&"Haltestelle: "+stopLabel(leg.to));
   else if(index<legs.length-1)lines.push(name(leg.to)&&"Haltestelle: "+name(leg.to));
   if(foot&&!transfer&&leg.measured&&Number.isFinite(leg.distanceMeters))lines.push(Math.round(leg.distanceMeters)+" m");
   const length=transfer?Math.max(0,(legs[index+1]?.start??leg.end)-leg.start):leg.end-leg.start;
   return {icon,title,lines,start:leg.start,length};
  }
  card(index,data,type,heading,value,{showDuration=false,correction=false,map=false}={}){
   const card=this.make(map?"button":"article","journey-card "+type);
   if(map){card.type="button";card.setAttribute("aria-label","Zur Reisebegleitung");card.addEventListener("click",()=>this.setMap(null));}
   card.dataset.leg=index;
   const head=this.make("div","journey-card-head");
   head.append(this.make("span",null,heading),this.make("span",null,time(value)));
   const row=this.make("div","journey-card-title"),title=this.make("div","journey-card-name");
   title.append(this.icons.svg(data.icon,this.doc));
   const words=this.make("div");
   words.append(this.make("strong",null,data.title));
   if(showDuration&&data.length!=null)words.append(" ",this.make("small",null,"("+duration(data.length)+")"));
   title.append(words);row.append(title);
   const actions=this.make("div","journey-actions");
   if(map)actions.append(this.icons.svg("chevron-up",this.doc));
   else if(type==="missed")actions.append(this.icon("Korrektur zurücknehmen","undo-2",()=>{
    this.missed=null;this.onDecide(false);this.render(true);
   }));
   else if(correction){
    actions.append(this.icon("Erreicht","circle-check",()=>this.openCorrection("reached",index),"journey-green"),
     this.icon("Nicht erreicht","circle-x",()=>this.openCorrection("missed",index),"journey-red"));
   }
   if(!map&&(index>=0||data.mapIndex!=null)){
    actions.append(this.icon("Etappe auf Karte","map",()=>this.setMap({index:data.mapIndex??index})));
   }
   row.append(actions);card.append(head,row);
   for(const line of data.lines.filter(Boolean))card.append(this.make("p",null,line));
   if(data.notice)card.append(this.make("p","journey-notice",data.notice));
   if(data.warning)card.append(this.make("p","journey-red",data.warning));
   return card;
  }
  openCorrection(kind,index){
   if(this.snapshot.transit.continuing)return;
   if(index<0||index>=this.journey.legs.length)return;
   const reachesStart=kind==="reached"&&index>this.state.current;
   const leg=this.journey.legs[index];
   const affected=kind==="missed"&&index===this.state.current&&walking(leg.mode)&&this.state.next>=0?this.state.next:index;
   this.modal={kind,index:affected,reachesStart,start:kind==="reached"?(reachesStart?leg.from:leg.to):null,delay:0};
   this.drawOverlay();
  }
  drawOverlay(){
   this.overlay.replaceChildren();
   const modal=this.modal;
   if(!modal||this.node.classList.contains("hidden")){this.overlay.classList.add("hidden");return;}
   this.overlay.classList.remove("hidden");
   const host=this.make("section","journey-modal");
   host.setAttribute("role","dialog");host.setAttribute("aria-modal","true");
   const title=this.make("h2","journey-modal-title");
   const label={reached:"Erreicht",missed:"Nicht erreicht",time:"Weiterfahrt frühestens",compare:"Alternative gefunden"}[modal.kind];
   host.setAttribute("aria-label",label);
   if(modal.kind!=="time")title.append(this.icons.svg({reached:"circle-check",missed:"circle-x",compare:"route"}[modal.kind],this.doc));
   title.append(label);title.classList.toggle("journey-green",modal.kind==="reached");
   title.classList.toggle("journey-red",modal.kind==="missed");
   host.append(title);
   if(modal.kind==="compare"){
    const proposal=this.proposal,grid=this.make("div","journey-compare");
    const difference=proposal.alternative.end-proposal.original.end;
    for(const [index,journey] of [proposal.original,proposal.alternative].entries()){
     const choice=this.button(index?"Alternative übernehmen":"Bisher beibehalten",()=>this.onDecide(Boolean(index)),
      {cls:index?"journey-choice alternative":"journey-choice"});
     choice.replaceChildren(this.make("b",null,index?"Alternative":"Bisher"),this.make("strong",null,clock.format(journey.end)),
      this.make("small",null,"Ankunft"),this.make("b",difference>0?"journey-red":null,index?
       difference?duration(Math.abs(difference))+(difference>0?" später":" früher"):"Gleiche Ankunft":""),
      this.make("hr"),this.make("b",null,index?"Übernehmen":"Beibehalten"));
     grid.append(choice);
    }
    host.append(grid);
    const old=proposal.original.legs.slice(proposal.branch),updated=proposal.alternative.legs.slice(proposal.branch);
    const walk=legs=>legs.filter(leg=>walking(leg.mode)&&leg.measured).reduce((sum,leg)=>sum+(leg.distanceMeters||0),0);
    if(walk(updated)>walk(old))host.append(this.make("p",null,"Zusätzlicher Fußweg: "+Math.round(walk(updated)-walk(old))+" m"));
    const firstVehicle=legs=>legs.find(leg=>!walking(leg.mode))?.from;
    const from=firstVehicle(updated),oldFrom=firstVehicle(old);
    if(name(from)&&name(from)!==name(oldFrom))host.append(this.make("p",null,"Einstieg: "+stopLabel(from)));
   }else{
    if(modal.kind==="reached"){
     host.append(this.make("p",null,"Neue Verbindung ab dem erreichten Ort berechnen?"));
     const info=this.make("div","journey-modal-info");
     info.append(this.make("strong",null,"Start: "+(stopLabel(modal.start)||"Erreichter Ort")),
      this.make("div",null,"Abfahrt: Jetzt · "+time(Date.now())));
     host.append(info);
    }
    if(modal.kind==="missed"){
     host.append(this.make("strong",null,"Weiterfahrt frühestens"));
     const times=this.make("div","journey-options");
     for(const delay of [0,5,10,15,20,30,45,60]){
      const option=this.button(delay?"in "+delay+" Min.":"Jetzt",()=>{
       modal.delay=delay;this.drawOverlay();
      },{cls:"journey-pill"+(modal.delay===delay?" chosen":"")});
      option.setAttribute("aria-pressed",String(modal.delay===delay));times.append(option);
     }
     host.append(times,this.button("Uhrzeit selbst festlegen",()=>{
      modal.kind="time";this.drawOverlay();
     },{icon:"clock",cls:"journey-pill",title:true}));
    }
    let field;
    if(modal.kind==="time"){
     const label=this.make("label",null,"Uhrzeit ");
     field=this.make("input");field.type="time";field.required=true;label.append(field);host.append(label);
    }
    const actions=this.make("div","journey-modal-actions");
    actions.append(this.icon("Abbrechen","x",()=>{this.modal=null;this.drawOverlay();},"car-route-round"),
     this.icon("OK","check",()=>{
      const now=Date.now();
      const earliest=field?nextLocalTime(field.value,now):now+modal.delay*minute;
      if(earliest===null){field.reportValidity();return;}
      this.modal=null;this.drawOverlay();
      const reached=modal.kind==="reached"&&!modal.reachesStart;
      if(modal.kind==="reached")this.reached={index:modal.index,start:modal.reachesStart,now};
      else {this.reached=null;this.missed=modal.index;}
      this.render(true);
      this.onContinue(modal.index,{now,earliest,reached});
     },"car-route-round journey-confirm"));
    host.append(actions);
   }
   this.overlay.append(host);
   (host.querySelector("[aria-pressed=true]")||host.querySelector("button"))?.focus({preventScroll:true});
  }
  fitCards(){
   if(this.node.classList.contains("hidden"))return;
   const third=this.node.querySelector(".journey-third");
   const viewport=this.doc.defaultView.visualViewport;
   const height=viewport?.height||this.doc.defaultView.innerHeight;
   const search=this.element("searchForm").getBoundingClientRect();
   if(third){
    third.classList.remove("hidden");
    const available=this.node.getBoundingClientRect().bottom-search.bottom;
    if(this.node.scrollHeight+Math.min(190,height*.28)>available)third.classList.add("hidden");
   }
   const app=this.element("app"),toggle=this.element("liveGpsButton");
   const dialog=this.node.getBoundingClientRect(),button=toggle.getBoundingClientRect();
   const center=height*.35,stackHeight=button.height*2.5+16;
   const overlapping=dialog.right>button.left&&dialog.top<center+stackHeight;
   if(overlapping){
    const lifted=Math.max(search.bottom+button.height/2+6,dialog.top-stackHeight-6);
    app.style.setProperty("--p2m-map-mode-shift",(Math.min(center,lifted)-center)+"px");
   }else app.style.removeProperty("--p2m-map-mode-shift");
  }
  render(force=false){
   const journey=this.journey;
   if(!journey?.legs.length||this.node.classList.contains("hidden")||this.swipe)return;
   const now=Date.now(),state=guidance(journey,now,this.missed??null),count=journey.legs.length;
   const reached=this.reached;
   if(reached){
    const next=reached.index+(reached.start?0:1);
    if(next<count&&now<journey.legs[next].start){
     Object.assign(state,{phase:"waiting",current:-1,next,focus:next});
    }else this.reached=null;
   }
   if(this.missed>0&&state.current<0){state.current=this.missed-1;state.focus=state.current;}
   const completion=state.phase==="completed",before=state.phase==="before";
   const waiting=before||state.phase==="waiting"||state.current<0&&state.phase!=="completed";
   const first=state.current>=0?state.current:Math.max(0,state.next-1);
   const next=state.next>=0?state.next:count;
   const stages=this.journey.legs;
   const stamp=[state.phase,state.current,next,clock.format(now),countdown(stages[next]?.start??journey.end,now),
    this.browse,this.mapMode?.index,this.mapMode?.all,this.missed,reached?.index,this.snapshot.transit.continuationMessage].join("|");
   this.state=state;
   const changed=!this.lastState||this.lastState.phase!==state.phase||this.lastState.focus!==state.focus||this.lastState.next!==state.next;
   this.lastState=state;
   if(!force&&stamp===this.stamp)return;
   this.stamp=stamp;
   const ordinal=Math.min(count,first+1);
   const heading=this.make("div","journey-header");
   const details=this.make("div","journey-heading");
   details.append(this.make("strong",null,before?"Reisebeginn":"Etappe "+(completion?count:ordinal)+"/"+count),
    this.make("small",null,"Ankunft: "+time(journey.end)));
   const returnNow=this.button("Aktuelle Etappe",()=>{this.browse=null;this.render(true);},{icon:"undo-2",title:true,cls:"journey-return"});
   returnNow.append(this.make("small",null,"Etappe "+ordinal+"/"+count));
   heading.append(this.browse===null||this.browse===undefined?details:returnNow,
    this.icon("Gesamte Route","route",()=>this.setMap({all:true})),
    this.icon("Standard-Routingdialog","list",this.onPlan),
    this.icon("Dialog ausblenden","x",this.onHide,"journey-close"));
   const progress=this.make("ol","journey-progress");
   progress.setAttribute("aria-label","Etappenfortschritt");
   for(const [index] of stages.entries()){
    const style=completion||index<first||waiting&&!before&&index<next?"done":index===this.missed?"missed":
     index===state.current?"active":index===next?"next":"future";
    const item=this.make("li",style);
    item.setAttribute("aria-label","Etappe "+(index+1)+" "+({done:"abgeschlossen",missed:"nicht erreicht",active:"aktuell",next:"als Nächstes",future:"später"})[style]);
    progress.append(item);
   }
   const cards=this.make("div","journey-cards");
   const regular=(index,third=false)=>{
    const type=index===this.missed?"missed":index<first||waiting&&!before&&index<next?"done":
     index===state.current?"active":index===next?"next":"future";
    const data=this.cardData(index);
    const item=this.card(index,data,type,type==="active"?"Aktuell":type==="done"?"Abgeschlossen":
     type==="missed"?"Nicht erreicht":countdown(data.start,now),type==="active"?now:data.start,
     {showDuration:type==="next"||type==="future",correction:!third&&["active","next"].includes(type)&&index<count&&this.browse==null});
    if(third)item.classList.add("journey-third");
    return item;
   };
   if(this.mapMode?.all){
    const all=this.button("Zur Reisebegleitung",()=>this.setMap(null),{cls:"journey-all"});
    const info=this.make("div");
    info.append(this.make("strong",null,"Gesamte Reise"),this.make("small",null,clock.format(journey.start)+" – "+time(journey.end)+" · "+count+" Etappen"),
     this.make("small",null,"Etappe "+ordinal+"/"+count));
    all.replaceChildren(this.icons.svg("route",this.doc),info,this.icons.svg("chevron-up",this.doc));this.node.replaceChildren(all);
   }else if(this.mapMode){
    const index=this.mapMode.index,data=this.cardData(index),active=index===state.current;
    this.node.replaceChildren(this.card(index,data,active?"active":index===next?"next":"future",active?"Aktuell":countdown(data.start,now),
     active?now:data.start,{showDuration:!active,map:true}));
   }else{
    if(completion&&this.browse==null){
     const done=this.card(-1,{icon:"circle-check",title:"Reise beendet",lines:["Ziel: "+name(stages.at(-1)?.to)]},
      "done journey-complete","Abgeschlossen",journey.end);
     const foot=this.make("footer");
     foot.append(this.make("span",null,count+" von "+count+" Etappen"),this.make("span",null,duration(journey.end-journey.start)));
     done.append(foot);
     cards.append(done,this.button("Routing beenden",this.onEnd,{icon:"route-off",cls:"journey-pill",title:true}));
    }else if(this.browse!=null){
     for(let i=this.browse;i<Math.min(this.browse+3,count);i++)cards.append(regular(i,i===this.browse+2));
    }else{
     if(waiting){
      const stage=stages[next];
      const wait={icon:"clock",title:"Warten",lines:[before?"Reise noch nicht begonnen":name(stage?.from)&&"Haltestelle: "+stopLabel(stage.from)],
       mapIndex:before?null:next<count?next:null};
      if(this.reached){
       const planned=this.reached.start?stages[this.reached.index].start:stages[this.reached.index].end;
       if(planned>this.reached.now){
        const minutes=Math.round((planned-this.reached.now)/minute);
        if(minutes>0)wait.notice=minutes+(minutes===1?" Minute":" Minuten")+" früher erreicht";
       }
      }
      cards.append(this.card(-1,wait,"active","Aktuell",now));
     }else{
      const data=this.cardData(first);
      if(this.missed!=null&&now>=stages[first].end)data.warning="Planmäßige Ankunft überschritten";
      cards.append(this.card(first,data,"active","Aktuell",now,{correction:true}));
     }
     if(next>=0&&next<=count)cards.append(regular(next));
     if(next+1<count)cards.append(regular(next+1,true));
    }
    const message=this.make("p","journey-feedback",this.snapshot.transit.continuationMessage);
    message.setAttribute("role","status");
    if(this.snapshot.transit.comparison?.guidance&&this.snapshot.transit.comparison.active==="alternative"){
     message.append(this.button("Änderung rückgängig",this.onUndo,{icon:"undo-2",cls:"journey-pill"}));
    }
    this.node.replaceChildren(heading,progress,cards,message);
   }
   this.fitCards();
   this.onFocus(state,changed&&this.browse==null&&!this.mapMode,this.mapMode);
  }
 }
 root.Pin2MapTransitGuidanceView=TransitGuidanceView;
})(typeof window!=="undefined"?window:globalThis);
