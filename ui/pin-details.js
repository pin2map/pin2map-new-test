"use strict";
/* Inline pin notes. Pure DOM presentation;
 * project mutation, persistence and navigation are injected by app.js. */
(function(root){
 class PinDetails{
  constructor({getElement,document:doc,onNote,onWikipedia,onLayout,weatherView,onRouteAction=null,onWaypointAction=null}){
   if([getElement,onNote,onWikipedia,onLayout].some(v=>typeof v!=="function")||!doc)
    throw new TypeError("Pin detail ports required");
   this.el=getElement;this.document=doc;this.onNote=onNote;
   this.weatherView=weatherView;this.onWikipedia=onWikipedia;this.onLayout=onLayout;this.onRouteAction=onRouteAction;this.onWaypointAction=onWaypointAction;
   this.pinId=null;this.weatherMode=false;
   this.routingMode=null;
  }
  render(pin){
   this.pin=pin;
   if(!pin){this.weatherView?.hide();this.pinId=null;this.el("pinGpxActions")?.classList.add("hidden");return;}
   if(this.pinId!==pin.id){
    this.pinId=pin.id;
    this.renderNote(pin);

    this.setRouting(null);
    this.setWeather(false);
   }else{
    if(this.document.activeElement!==this.el("pinNotes"))this.renderNote(pin);
   }
   if(this.weatherMode)this.weatherView?.show(pin);
   // GPX UI is future-only until a concrete persisted track association exists.
   const hasGpx=Boolean(pin.gpxAttachment?.chains?.length||pin.gpxKey||pin.gpxTrackId||pin.gpxFileId||pin.gpxRef);
   this.el("pinGpxActions")?.classList.toggle("hidden",!hasGpx);
  }
  setRouting(mode){
   if(mode!==null&&mode!=="start"&&mode!=="target")throw new RangeError("Unsupported routing panel");
   if(mode&&this.weatherMode)this.setWeather(false);
   this.routingMode=mode;
   const region=this.el("pinPanel").querySelector?.(".pin-detail-region");
   region?.classList.toggle("pin-routing-start",mode==="start");
   region?.classList.toggle("pin-routing-target",mode==="target");
   this.el("pinNotesBlock").classList.toggle("hidden",this.weatherMode||Boolean(mode));
   this.el("pinRoutingStartBlock").classList.toggle("hidden",mode!=="start");
   this.el("pinRoutingTargetBlock").classList.toggle("hidden",mode!=="target");
   for(const [id,active] of [["pinRouteStart",mode==="start"],["pinRouteTarget",mode==="target"]]){
    const button=this.el(id);
    button.classList.toggle("is-active",active);
    button.setAttribute("aria-pressed",String(active));
   }
   this.el("pinDetailTitle").textContent=this.weatherMode?"Wetter":mode==="start"?"Routing Start":mode==="target"?"Routing Ziel":"Pin Notizen";
   this.onLayout(false);
  }
  setWeather(enabled){
   const next=Boolean(enabled);
   const panel=this.el("pinPanel");
   const region=panel.querySelector?.(".pin-detail-region");
   if(next&&!this.weatherMode&&region){
    // Measure navigation and notes before either is hidden; do not guess a pixel height.
    const nav=panel.querySelector(".pin-navigation-row").getBoundingClientRect();
    const notes=region.getBoundingClientRect();
    region.style.setProperty("--pin-weather-middle-height",Math.max(0,notes.bottom-nav.top)+"px");
    region.style.setProperty("--pin-weather-middle-top",nav.top+"px");
   }
   if(next&&this.routingMode)this.setRouting(null);
   this.weatherMode=next;
   if(next&&this.pin)this.weatherView?.show(this.pin);
   else this.weatherView?.hide();
   panel.classList.toggle("pin-weather-mode",this.weatherMode);
   this.el("pinNotesBlock").classList.toggle("hidden",this.weatherMode||Boolean(this.routingMode));
   this.el("pinWeatherBlock").classList.toggle("hidden",!this.weatherMode);
   this.el("pinWeather").classList.toggle("is-active",this.weatherMode);
   this.el("pinWeather").setAttribute("aria-pressed",String(this.weatherMode));
   this.el("pinWeather").setAttribute("aria-label",this.weatherMode?"Pin Notizen anzeigen":"Wetteransicht anzeigen");
   this.el("pinDetailTitle").textContent=this.weatherMode?"Wetter":this.routingMode==="start"?"Routing Start":this.routingMode==="target"?"Routing Ziel":"Pin Notizen";
   if(this.weatherMode&&region){
    // Match the top border of the original routing fieldsets precisely.
    const expected=Number.parseFloat(region.style.getPropertyValue("--pin-weather-middle-top"));
    const actual=region.getBoundingClientRect().top;
    if(Number.isFinite(expected)&&Number.isFinite(actual))
     region.style.marginTop=(Number.parseFloat(getComputedStyle(region).marginTop)||0)+(expected-actual)+"px";
   }else if(region){
    region.style.removeProperty("margin-top");
   }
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
   this.el("pinWeather").addEventListener("click",()=>{
    this.setWeather(!this.weatherMode);
   });
   this.el("pinRouteStart").addEventListener("click",()=>{
    if(this.onRouteAction){this.setRouting(null);this.onRouteAction("start");}
     else this.setRouting(this.routingMode==="start"?null:"start");
   });
   this.el("pinRouteTarget").addEventListener("click",()=>{
    if(this.onRouteAction){this.setRouting(null);this.onRouteAction("target");}
     else this.setRouting(this.routingMode==="target"?null:"target");
   });
   if(this.onWaypointAction)this.el("pinRouteWaypoint").addEventListener("click",()=>{this.onWaypointAction();});
   // GPX transport controls remain future-only.
  }
 }
 root.Pin2MapPinDetails=PinDetails;
 if(typeof module!=="undefined"&&module.exports)module.exports=PinDetails;
})(typeof window!=="undefined"?window:globalThis);
