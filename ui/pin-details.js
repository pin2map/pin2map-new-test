"use strict";
/* Inline pin notes. Pure DOM presentation;
 * project mutation, persistence and navigation are injected by app.js. */
(function(root){
 class PinDetails{
  constructor({getElement,document:doc,onNote,onWikipedia,onLayout,flushProject=()=>{},rememberExternalReturn=()=>{},onRouteAction=null,onChooseEndpoint=null,onWaypointAction=null}){
   if([getElement,onNote,onWikipedia,onLayout].some(v=>typeof v!=="function")||!doc)
    throw new TypeError("Pin detail ports required");
   this.el=getElement;this.document=doc;this.onNote=onNote;
   this.flushProject=flushProject;
   this.rememberExternalReturn=rememberExternalReturn;this.onWikipedia=onWikipedia;this.onLayout=onLayout;this.onRouteAction=onRouteAction;this.onChooseEndpoint=onChooseEndpoint;this.onWaypointAction=onWaypointAction;
   this.pinId=null;
   this.routingMode=null;
  }
  render(pin){
   this.pin=pin;
   if(!pin){this.pinId=null;this.el("pinGpxActions")?.classList.add("hidden");return;}
   if(this.pinId!==pin.id){
    this.pinId=pin.id;
    this.renderNote(pin);

    this.setRouting(null);
   }else{
    if(this.document.activeElement!==this.el("pinNotes"))this.renderNote(pin);
   }
   const {lat,lng}=pin;
   const coordinates=Number.isFinite(lat)&&Number.isFinite(lng);
   const weather=this.el("pinWeather");
   if(coordinates)weather.setAttribute("href","https://weather.apple.com/?lat="+lat+"&long="+lng);
   else weather.removeAttribute("href");
   // GPX UI is future-only until a concrete persisted track association exists.
   const hasGpx=Boolean(pin.gpxAttachment?.chains?.length||pin.gpxKey||pin.gpxTrackId||pin.gpxFileId||pin.gpxRef);
   this.el("pinGpxActions")?.classList.toggle("hidden",!hasGpx);
  }
  setRouting(mode){
   if(mode!==null&&mode!=="start"&&mode!=="target")throw new RangeError("Unsupported routing panel");
   this.routingMode=mode;
   const region=this.el("pinPanel").querySelector?.(".pin-detail-region");
   region?.classList.toggle("pin-routing-start",mode==="start");
   region?.classList.toggle("pin-routing-target",mode==="target");
   this.el("pinNotesBlock").classList.toggle("hidden",Boolean(mode));
   this.el("pinRoutingStartBlock").classList.toggle("hidden",mode!=="start");
   this.el("pinRoutingTargetBlock").classList.toggle("hidden",mode!=="target");
   for(const [id,active] of [["pinRouteStart",mode==="start"],["pinRouteTarget",mode==="target"]]){
    const button=this.el(id);
    button.classList.toggle("is-active",active);
    button.setAttribute("aria-pressed",String(active));
   }
   this.el("pinDetailTitle").textContent=mode==="start"?"Routing Start":mode==="target"?"Routing Ziel":"Pin Notizen";
   this.onLayout(false);
  }
  renderNote(pin){
   this.notesEditor.setContent(pin.note,pin.noteLinks);
  }
  bind(){
   const Editor=root.Pin2MapPinNoteEditor||(typeof require==="function"?require("./pin-note-editor.js"):null);
   this.notesEditor=Editor.bindInline(this.el("pinNotes"),this.document,this.onNote);
   this.el("pinNotes").addEventListener("focus",()=>this.onLayout(true));
   this.el("pinWikipedia").addEventListener("click",()=>{
    this.onWikipedia();
   });
   const weather=this.el("pinWeather");
   weather.addEventListener("pointerdown",()=>this.flushProject());
   weather.addEventListener("click",event=>{
    if(event.defaultPrevented||!this.pin||!weather.hasAttribute("href"))return;
    this.flushProject();
    this.rememberExternalReturn(this.pin);
   });
   this.el("pinRouteStart").addEventListener("click",()=>{
    if(this.onRouteAction){this.setRouting(null);this.onRouteAction("start");}
     else this.setRouting(this.routingMode==="start"?null:"start");
   });
   this.el("pinRouteTarget").addEventListener("click",()=>{
    if(this.onRouteAction){this.setRouting(null);this.onRouteAction("target");}
     else this.setRouting(this.routingMode==="target"?null:"target");
   });
   if(this.onChooseEndpoint){
    this.el("pinRouteChooseStart").addEventListener("click",()=>this.onChooseEndpoint("start"));
    this.el("pinRouteChooseTarget").addEventListener("click",()=>this.onChooseEndpoint("target"));
   }
   if(this.onWaypointAction)this.el("pinRouteWaypoint").addEventListener("click",()=>{this.onWaypointAction();});
   // GPX transport controls remain future-only.
  }
 }
 root.Pin2MapPinDetails=PinDetails;
 if(typeof module!=="undefined"&&module.exports)module.exports=PinDetails;
})(typeof window!=="undefined"?window:globalThis);
