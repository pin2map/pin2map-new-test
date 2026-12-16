"use strict";
/* Shared transient object confirmation. Never owns stored data or Leaflet. */
(function(root){
 class LicensePlatePanel{
  constructor({document:doc,getElement,icons,mapPort,onAccept,onRemove}){
   if(!doc||!icons||typeof icons.svg!=="function"||!mapPort||typeof getElement!=="function"||typeof onAccept!=="function"||typeof onRemove!=="function")
     throw new TypeError("License plate prompt ports required");
   this.doc=doc;this.el=getElement;this.icons=icons;this.mapPort=mapPort;this.onAccept=onAccept;this.onRemove=onRemove;
   this.box=getElement("plateAreaConfirm");this.entry=null;
  }
  bind(){
   if(this.bound)return;
   this.box.replaceChildren();
   this.title=this.doc.createElement("strong");
   const status=this.doc.createElement("span");
   status.className="plate-area-status";
   status.append(this.icons.svg("clock",this.doc),"Temporäres Suchobjekt");
   const actions=this.doc.createElement("div");
   actions.className="plate-area-actions";
   for(const [label,style,handler] of [
     ["Entfernen","no",this.onRemove],["Übernehmen","yes",this.onAccept]
   ]){
     const button=this.doc.createElement("button");
     button.type="button";button.className="plate-area-"+style;button.textContent=label;
     button.addEventListener("click",event=>{
       event.stopPropagation();
       const entry=this.entry,position=this.positionOnMap;
       this.close();
       if(entry)handler(entry,position);
     });
     actions.append(button);
   }
   this.box.append(this.title,status,actions);
   this.doc.addEventListener("keydown",event=>{
     if(event.key==="Escape"&&!this.box.classList.contains("hidden")){
       event.preventDefault();this.close();
     }
   });
   this.doc.addEventListener("pointerdown",event=>{
     if(!this.box.classList.contains("hidden")&&!this.box.contains(event.target))
       this.close();
   });
   this.mapPort.on("moveend zoomend resize",()=>this.position());
   this.bound=true;
  }
  show(entry,position){
   this.title.textContent=entry.label;
   this.entry=entry;this.positionOnMap=position;
   this.box.classList.remove("hidden");this.position();
  }
  position(){
   if(!this.positionOnMap||this.box.classList.contains("hidden"))return;
   const map=this.mapPort.getContainer().getBoundingClientRect();
   const app=this.el("app").getBoundingClientRect();
   const screen=this.mapPort.project(this.positionOnMap);
   const w=this.box.offsetWidth,h=this.box.offsetHeight;
   const x=map.left-app.left+screen.x-w/2;
   const y=map.top-app.top+screen.y-h-17;
   this.box.style.left=Math.max(8,Math.min(x,app.width-w-8))+"px";
   this.box.style.top=Math.max(8,Math.min(y,app.height-h-8))+"px";
  }
  close(){this.box.classList.add("hidden");this.entry=null;this.positionOnMap=null;}
 }
 root.Pin2MapLicensePlatePanel=LicensePlatePanel;
 if(typeof module!=="undefined"&&module.exports)module.exports=LicensePlatePanel;
})(typeof window!=="undefined"?window:globalThis);
