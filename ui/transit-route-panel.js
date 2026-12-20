"use strict";
(function(root){
 const {dbUrl,walking,readableLocalName}=root.Pin2MapTransitJourney;
 const clock=new Intl.DateTimeFormat("de-DE",{hour:"2-digit",minute:"2-digit"});
 const date=new Intl.DateTimeFormat("sv-SE",{year:"numeric",month:"2-digit",day:"2-digit"});
 const weekday=new Intl.DateTimeFormat("de-DE",{weekday:"short"});
 const letters=["A","B","C"];
 const days=(from,to)=>Math.round((Date.parse(date.format(to))-Date.parse(date.format(from)))/86400000);
 function time(time,reference){
  const offset=days(reference,time);
  return clock.format(time)+(offset?" ("+(offset>0?"+":"")+offset+")":"");
 }
 function duration(seconds){
  const minutes=Math.round(seconds/60),hours=Math.floor(minutes/60);
  return (hours?hours+" h ":"")+minutes%60+" min";
 }
 const displayDate=new Intl.DateTimeFormat("de-DE",{day:"2-digit",month:"2-digit",year:"numeric"});
 const transport={
  WALK:["footprints","Fußweg"],FOOT:["footprints","Fußweg"],
  TRAM:["tram-front","Straßenbahn"],SUBWAY:["tram-front","U-Bahn"],METRO:["tram-front","Métro"],
  BUS:["bus","Bus"],COACH:["bus","Fernbus"],FERRY:["ship","Fähre"],
  HIGHSPEED_RAIL:["train-high-speed","Fernzug"],LONG_DISTANCE:["train-high-speed","Fernzug"],
  NIGHT_RAIL:["train-front","Nachtzug"],SUBURBAN:["train-front","S-Bahn"],
  REGIONAL_RAIL:["train-front","Regionalzug"],REGIONAL_FAST_RAIL:["train-front","Regionalzug"],
  RAIL:["train-front","Zug"],FUNICULAR:["train-front","Standseilbahn"],AERIAL_LIFT:["cable-car","Seilbahn"]
 };
 class TransitRoutePanel{
  constructor({document:doc,getElement,icons,getPin,onQuery,onSearch,onSelect,onLegSelect,onContinue,onCompare,open,colors,getSignals}){
   Object.assign(this,{doc,el:getElement,icons,getPin,onQuery,onSearch,onSelect,onLegSelect,onContinue,onCompare,open,colors,getSignals});
  }
  bind(){
   const scroller=this.el("routeScroll");
   scroller.addEventListener("scroll",()=>{
    this.syncSticky();
    this.positionTransferChoices();
   });
   this.doc.defaultView.addEventListener("resize",()=>this.positionTransferChoices());
   this.doc.addEventListener("pointerdown",event=>{
    if(this.transferMenu&&!this.transferMenu.contains(event.target))this.transferMenu.open=false;
   });
   this.doc.addEventListener("keydown",event=>{
    if(event.key!=="Escape"||!this.transferMenu?.open)return;
    this.transferMenu.open=false;
    this.transferMenu.querySelector("summary").focus();
   });
   this.el("transitStickyButton").addEventListener("click",()=>scroller.scrollTo({top:0,behavior:"instant"}));
   const nativeTime=this.el("transitClock"),desktopTime=this.el("transitClockDesktop");
   const dayInput=this.el("transitDate"),modeInput=this.el("transitWhen");
   const update=()=>{
    const local=dayInput.value+"T"+nativeTime.value;
    const current=this.snapshot?.transit?.query;
    const when=modeInput.value;
    const query={time:new Date(local).getTime(),arriveBy:when==="arrive",when};
    if(!Number.isFinite(query.time))query.time=current?.time??Date.now();
    if(query.time!==current?.time||query.when!==current?.when)this.onQuery(query);
   };
   for(const field of [dayInput,nativeTime,modeInput])field.addEventListener("change",update);
   desktopTime.addEventListener("blur",()=>{
    const match=/^([0-9]{1,2}):?([0-9]{2})$/.exec(desktopTime.value.trim());
    if(match&&Number(match[1])<24&&Number(match[2])<60){
     nativeTime.value=match[1].padStart(2,"0")+":"+match[2];update();
    }
    desktopTime.value=nativeTime.value;
   });
   desktopTime.addEventListener("keydown",event=>{
    if(event.key==="Enter"){event.preventDefault();desktopTime.blur();}
   });
   // A sustained press on either field resets only that field. The normal short
   // tap continues to open the native date/time picker or desktop clock editor.
   const longPress=(field,apply)=>{
    let timer=null,triggered=false,origin=null;
    const clear=()=>{if(timer!==null){clearTimeout(timer);timer=null;}origin=null;};
    field.addEventListener("pointerdown",event=>{
     if(event.button!==0||!event.isPrimary)return;
     clear();triggered=false;origin=[event.clientX,event.clientY];
     timer=setTimeout(()=>{
      timer=null;triggered=true;
      apply();update();
      if(this.doc.activeElement?.blur)this.doc.activeElement.blur();
     },650);
    },true);
    field.addEventListener("pointermove",event=>{
     if(origin&&Math.hypot(event.clientX-origin[0],event.clientY-origin[1])>10)clear();
    },true);
    for(const name of ["pointerup","pointercancel","pointerleave"])field.addEventListener(name,clear,true);
    field.addEventListener("click",event=>{
     if(triggered){event.preventDefault();event.stopPropagation();triggered=false;}
    },true);
    field.addEventListener("contextmenu",event=>{if(triggered)event.preventDefault();});
   };
   longPress(dayInput.parentElement,()=>{
    const now=Date.now();
    dayInput.value=date.format(now);
    this.el("transitDateLabel").textContent=displayDate.format(now);
   });
   longPress(nativeTime.parentElement,()=>{
    const now=Date.now(),value=clock.format(now);
    nativeTime.value=value;desktopTime.value=value;
    this.el("transitClockLabel").textContent=value;
   });
   this.el("transitNow").addEventListener("click",()=>{
    const now=Date.now(),when=modeInput.value;
    this.onQuery({time:now,when,arriveBy:when==="arrive"});
    // The edit fields render from the query. Animate the two labels so
    // repeated presses restart the feedback without leaving a timer behind.
    for(const input of [dayInput,nativeTime]){
     const field=input.parentElement;
     field.getAnimations().forEach(animation=>animation.cancel());
     field.animate([{backgroundColor:"var(--p2m-confirm-background)"},{backgroundColor:"var(--p2m-confirm-background)"},{backgroundColor:"#fff"}],
      {duration:1050});
    }
   });
   this.el("transitSearch").addEventListener("click",()=>{
    if(this.doc.activeElement===desktopTime)desktopTime.blur();
    update();this.onSearch();
   });
   [...this.el("transitAlternatives").querySelectorAll("button")].forEach((button,index)=>button.addEventListener("click",()=>this.onSelect(index)));
   const list=this.el("routeLegs");
   list.addEventListener("keydown",event=>{
    if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
    const direction={ArrowDown:1,ArrowUp:-1}[event.key];
    if(!direction)return;
    const buttons=[...list.querySelectorAll(".transit-leg")];
    const current=buttons.indexOf(event.target);
    if(current<0)return;
    event.preventDefault();
    const next=buttons[current+direction];
    if(next){next.focus({preventScroll:true});next.click();}
   });
   this.el("transitDb").addEventListener("click",()=>{
    const {startId,targetId,transit}=this.snapshot;
    const url=dbUrl(this.getPin(startId),this.getPin(targetId),
     this.el("transitDate").value+"T"+this.el("transitClock").value,transit.query.arriveBy);
    if(url)this.open(url);
   });
  }
  positionTransferChoices(){
   const menu=this.transferMenu;
   if(!menu?.open||!menu.isConnected)return;
   const scroller=this.el("routeScroll").getBoundingClientRect();
   const anchor=menu.querySelector("summary").getBoundingClientRect();
   if(anchor.bottom<=scroller.top||anchor.top>=scroller.bottom){menu.open=false;return;}
   const choices=menu.querySelector(".transit-transfer-choices");
   choices.style.left=Math.max(scroller.left+4,anchor.left-6-choices.offsetWidth)+"px";
   choices.style.top=Math.max(scroller.top+4,Math.min(anchor.top,scroller.bottom-choices.offsetHeight-4))+"px";
  }
  renderColors(){
   const signals=this.getSignals();
   const buttons=[...this.el("transitAlternatives").querySelectorAll("button")];
   for(const [index,key] of ["yellow","red","green"].entries()){
    buttons[index].style.setProperty("--transit-signal",signals[key]);
   }
   const selected=this.snapshot?.selectedVariant??0;
   const sticky=this.el("transitSticky");
   sticky.style.setProperty("--transit-signal",signals[["yellow","red","green"][selected]]);
   sticky.style.setProperty("--route-signal-ink",selected===0?"#1d2834":"#fff");
   sticky.style.setProperty("--route-signal-strength",selected===0?"100%":"74%");
  }
  revealLeg(button){
   const scroller=this.el("routeScroll"),row=button.closest(".transit-leg-row")||button;
   // The sticky summary can resize the scrollport on the first scroll.
   for(let attempt=0;attempt<3;attempt++){
    this.syncSticky();
    const view=scroller.getBoundingClientRect();
    const leg=row.getBoundingClientRect();
    const delta=leg.top<view.top?Math.floor(leg.top-view.top):
     leg.bottom>view.bottom?Math.ceil(leg.bottom-view.bottom):0;
    if(!delta)return;
    scroller.scrollTop+=delta;
   }
   this.syncSticky();
  }
  syncSticky(){
   const panel=this.el("carRoutePanel"),scroller=this.el("routeScroll"),row=panel.querySelector(".car-route-primary");
   this.el("transitSticky").classList.toggle("hidden",!panel.classList.contains("transit-route-active")||
    !this.el("transitStickyDeparture").textContent||row.getBoundingClientRect().bottom>scroller.getBoundingClientRect().top);
  }
  comparisonControl(comparison){
   const block=this.doc.createElement("div");
   block.className="transit-comparison";
   for(const [mode,name] of [["original","Original"],["alternative","Alternative"]]){
    const button=this.doc.createElement("button");button.type="button";
    const journey=comparison[mode];
    button.textContent=name+" · Ankunft "+time(journey.end,journey.start);
    button.setAttribute("aria-pressed",String(comparison.active===mode));
    button.addEventListener("click",()=>this.onCompare(mode));
    block.append(button);
   }
   return block;
  }
  render(snapshot){
   this.snapshot=snapshot;
   const {query,searched,journeys,progress,comparison,continuing,continuationMessage,continuationIndex}=snapshot.transit;
   const selected=snapshot.transit.active||journeys[snapshot.selectedVariant];
   const endpoint=(id,stop)=>{
    const pin=this.getPin(id);
    const [first,...rest]=(pin?.address||"").split(",").map(part=>part.trim()).filter(Boolean);
    if(!first)return pin?.name||readableLocalName(stop?.name);
    const [street,place]=/^\d+[a-z]?$/i.test(first)?rest:[first,...rest];
    return [place&&!/^\d/.test(place)?place:"",street?.replace(/\s+\d+[a-z]?$/i,"")].filter(Boolean).join(", ");
   };
   for(const [key,id,leg,field] of [["Departure",snapshot.startId,selected?.legs[0],"from"],
    ["Arrival",snapshot.targetId,selected?.legs.at(-1),"to"]]){
    this.el("transitSticky"+key+"Time").textContent=selected?clock.format(field==="from"?selected.start:selected.end):"";
    this.el("transitSticky"+key).textContent=selected?endpoint(id,leg?.[field]):"";
   }
   const shortDay=timestamp=>weekday.format(timestamp).replace(/\.$/,"");
   this.el("transitStickyDay").textContent=selected?
    shortDay(selected.start)+(days(selected.start,selected.end)?"-"+shortDay(selected.end):""):"";
   this.renderColors();
   this.syncSticky();
   this.el("transitDate").value=date.format(query.time);
   this.el("transitClock").value=clock.format(query.time);
   this.el("transitDateLabel").textContent=displayDate.format(query.time);
   this.el("transitClockLabel").textContent=clock.format(query.time);
   this.el("transitWhen").value=query.when;

   if(this.doc.activeElement!==this.el("transitClockDesktop"))this.el("transitClockDesktop").value=clock.format(query.time);
   this.el("transitSearch").disabled=!query.when||!snapshot.startId||!snapshot.targetId||snapshot.loading;
   const status=!searched?"ÖPNV-Verbindungen":snapshot.loading?"Verbindungen werden gesucht …":snapshot.failed?"Fahrplanauskunft nicht erreichbar":
    selected?time(selected.start,selected.start)+" – ["+duration(selected.durationSeconds)+"] – "+
    time(selected.end,selected.start)+" • "+letters[snapshot.selectedVariant]:query.arriveBy?"Keine passende Ankunft im Suchfenster von 120 Minuten":"Keine passende Abfahrt innerhalb von 120 Minuten";
   this.el("routeSummary").textContent=status;
   const received=progress?.received||0;
   const phase=progress?.phase;
   const activity=phase==="stops"?"Haltestellen entlang der Richtungsflaggen werden gesucht …":
    phase==="access"?"Fußwege zu Bahnhöfen werden geprüft …":
    phase==="review"?(received===1?"Ein Ergebnis wird geprüft …":received?received+" Ergebnisse werden geprüft …":"Fahrplanauskunft hat geantwortet …"):
    (progress?.requests>1?"Weitere Verbindungen werden angefragt …":"Fahrplanauskunft wird angefragt …");
   const progressBlock=this.el("transitSearchActivity");
   progressBlock.classList.toggle("hidden",!snapshot.loading);
   const progressText=this.el("transitSearchPhase");
   if(progressText.textContent!==activity)progressText.textContent=activity;
   const count=this.el("transitSearchCount");
   count.textContent=received&&phase!=="review"?(received===1?"1 Ergebnis empfangen":received+" Ergebnisse empfangen"):"";
   count.classList.toggle("hidden",!count.textContent);
   this.el("routeSummary").classList.toggle("car-route-unavailable",snapshot.failed&&!snapshot.loading);
   [...this.el("transitAlternatives").querySelectorAll("button")].forEach((button,index)=>{
    button.disabled=!journeys[index];
    button.setAttribute("aria-pressed",String(!button.disabled&&index===snapshot.selectedVariant));
   });
   const list=this.el("routeLegs");
   const focused=list.contains(this.doc.activeElement)?this.doc.activeElement.dataset.leg:null;
   const firstTransit=snapshot.legs.findIndex(leg=>!walking(leg.mode));
   const rows=snapshot.legs.flatMap((leg,index)=>{
    const row=this.doc.createElement("div");row.className="transit-leg-row";
    const button=this.doc.createElement("button");button.type="button";
    button.className="car-route-leg transit-leg";button.dataset.leg=String(index);
    button.style.setProperty("--leg-color",walking(leg.mode)?root.Pin2MapCarRouteMapView.TRANSIT_WALK_COLOR:this.colors[index%this.colors.length]);
    if(walking(leg.mode))button.classList.add("transit-leg-walk");
    const [icon,kind]=transport[leg.mode]||["route","Verkehrsmittel nicht angegeben"];
    const station=place=>[
     ({START:"Start",END:"Ziel"})[place?.name]||readableLocalName(place?.name)||"Haltestelle nicht angegeben",
     place?.track?"Gleis "+place.track:""].filter(Boolean).join(" · ");
    const text=(slot,value,tag="span")=>{
     const item=this.doc.createElement(tag);item.className=slot;item.textContent=value;return item;
    };
    const glyph=this.icons.svg(icon,this.doc);glyph.classList.add("transit-leg-icon");
    const line=walking(leg.mode)?kind:leg.line||
     [kind,leg.operator,"Linie nicht angegeben"].filter(Boolean).join(" · ");
    const meters=walking(leg.mode)&&leg.measured&&Number.isFinite(leg.distanceMeters)?
     " · "+Math.round(leg.distanceMeters).toLocaleString("de-DE")+" m":"";
    const title=line+(leg.headsign?" · Ri. "+readableLocalName(leg.headsign):"")+meters;
    const transfer=selected.transfers.find(item=>
     (item.leg.index-item.previous.index>1?item.leg.index-1:item.leg.index)===index);
    const foot=walking(leg.mode);
    const transferWindow=transfer&&foot?transfer:null;

    const singleWalk=transferWindow&&transferWindow.leg.index-transferWindow.previous.index===2;
    const marker=text("transit-leg-number",index+1);
    if(leg.unknownTransfer)button.title="Für diesen Übergang liegen keine Fußwegdaten vor.";
    if(transferWindow&&!leg.unknownTransfer)button.title=Math.floor(transferWindow.available)+" min verfügbar · "+
     duration(leg.durationSeconds)+" Fußweg laut Fahrplan";
    const departure=time(singleWalk?transferWindow.previous.end:leg.start,selected.start);
    button.append(marker,text("transit-leg-depart",departure,"strong"),glyph);
    const from=station(leg.from),to=station(leg.to);
    const endpoint=foot?from+" → "+to:from;
    const description=foot?(leg.unknownTransfer?"Umstieg · Fußweg unbekannt":transferWindow?"Umstieg · "+title:title):title;
    const detail=text("transit-leg-title",description);
    const elapsed=transferWindow?Math.floor(Math.max(0,transferWindow.available))*60:leg.durationSeconds;
    const arrival=time(leg.end,selected.start);
    const length=duration(elapsed).replace(" min"," Min.");
    button.append(text("transit-leg-from",endpoint,"strong"),detail,
     text("transit-leg-duration",length));
    button.setAttribute("aria-label",[departure,from,description,length,to].join(", "));
    button.title=[from,description+" · "+length,"Ankunft "+arrival+" · "+to,
     button.title].filter(Boolean).join("\n");
    button.addEventListener("click",()=>{button.focus({preventScroll:true});this.onLegSelect(index);});
    row.append(button);
    const onward=selected.transfers.find(item=>item.leg.index===index);
    const earlierFeeder=!query.arriveBy&&index===firstTransit;
    const backwards=query.arriveBy||earlierFeeder;
    if(backwards?!walking(leg.mode)&&leg.to?.stopId:onward?.previous.to?.stopId){
     const menu=this.doc.createElement("details");menu.className="transit-transfer-menu";
     const trigger=text("transit-transfer-trigger","","summary");
     const actionLabel=earlierFeeder?"Zubringer früher starten":backwards?"Früher an dieser Haltestelle ankommen":"Anschluss verpasst";
     trigger.setAttribute("aria-label",actionLabel);trigger.title=actionLabel;
     trigger.append(this.icons.svg(backwards?"chevrons-left":"chevrons-right",this.doc));menu.append(trigger);
     const choices=this.doc.createElement("div");choices.className="transit-transfer-choices";
     choices.setAttribute("popover","manual");
     menu.addEventListener("toggle",()=>{
      if(menu.open&&menu.isConnected){
       if(this.transferMenu&&this.transferMenu!==menu)this.transferMenu.open=false;
       this.transferMenu=menu;
       choices.showPopover();
       this.positionTransferChoices();
      }else{
       if(choices.matches(":popover-open"))choices.hidePopover();
       if(this.transferMenu===menu)this.transferMenu=null;
      }
     });
     for(const delay of [5,10,15,20,30,45,60,90]){
      const action=text("transit-transfer-delay",(backwards?"−":"+")+delay+" min","button");
      action.type="button";action.disabled=continuing;
      action.addEventListener("click",()=>this.onContinue(index,{delay,earlierFeeder}));
      choices.append(action);
     }
     menu.append(choices);row.classList.add("has-chevron");row.append(menu);
    }
    const items=comparison?.branch===index?[this.comparisonControl(comparison),row]:[row];
    if(continuationMessage&&continuationIndex===index){
     const feedback=text("transit-continuation-feedback",continuationMessage,"div");
     feedback.setAttribute("role","status");items.push(feedback);
    }
    return items;
   });
   this.transferMenu=null;
   list.replaceChildren(...rows);
   if(focused!=null)list.querySelector('.transit-leg[data-leg="'+focused+'"]')?.focus({preventScroll:true});
  }
 }
 root.Pin2MapTransitRoutePanel=TransitRoutePanel;
})(typeof window!=="undefined"?window:globalThis);
