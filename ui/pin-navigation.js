"use strict";
/* Pin external navigation: transient presentation only. State, storage,
 * clipboard and URL launching are injected; no map or project mutations. */
(function(root){
 class PinNavigation{
  constructor({document:doc,getElement,icons,getPin,writeText,openExternal,onNotice,makeUrl}){
   if(!doc||[getElement,getPin,writeText,openExternal,onNotice,makeUrl].some(fn=>typeof fn!=="function")||!icons)
    throw new TypeError("Pin navigation ports required");
   this.doc=doc;this.el=getElement;this.icons=icons;this.getPin=getPin;
   this.writeText=writeText;this.openExternal=openExternal;this.onNotice=onNotice;this.makeUrl=makeUrl;
   this.button=this.el("pinNavCopy");
   this.trigger=this.el("pinRoutingToolsButton");
   this.menu=this.el("pinRoutingTools");
   this.copyToken=0;this.open=false;
  }
  // Single visual-state owner: one glyph, accessibility label and CSS class
  // for mouse, touch, desktop and PWA. No viewport/hover-specific JS branches.
  setCopyState(copied){
   this.button.classList.toggle("is-copied",copied);
   this.icons.mount(this.button,copied?"clipboard-check":"map-pin-check");
   const label=copied?"Koordinaten kopiert":"Pin-Koordinaten kopieren";
   this.button.setAttribute("aria-label",label);
   this.button.title=label;
  }
  resetCopyIcon(){
   this.copyToken++;
   this.setCopyState(false);
  }
  render(pin){
   if(!pin||this.lastPinId!==pin.id){
    this.lastPinId=pin?.id||null;this.close();this.resetCopyIcon();
   }
  }
  async copy(){
   const pin=this.getPin();if(!pin)return;
   const token=++this.copyToken;
   this.setCopyState(false);
   const valid=Number.isFinite(pin.lat)&&Number.isFinite(pin.lng);
   if(!valid){this.onNotice("Pin-Koordinaten ungültig");return;}
   const coordinates=pin.lat.toFixed(6)+", "+pin.lng.toFixed(6);
   try{
    await this.writeText(coordinates);
    if(token!==this.copyToken||this.getPin()?.id!==pin.id)return;
    this.setCopyState(true);
    setTimeout(()=>{
     if(token===this.copyToken&&this.getPin()?.id===pin.id)this.resetCopyIcon();
    },1000);
   }catch(_){if(token===this.copyToken)this.onNotice("Koordinaten konnten nicht kopiert werden");}
  }
  position(){
   if(!this.open)return;
   const panel=this.el("pinPanel"),notes=panel.querySelector(".pin-detail-region");
   const footer=panel.querySelector(".pin-actions");
   this.menu.style.top=notes.offsetTop+"px";
   this.menu.style.maxHeight=Math.max(110,footer.offsetTop-notes.offsetTop-4)+"px";
  }
  close(){
   this.open=false;this.menu.classList.add("hidden");
   this.trigger.setAttribute("aria-expanded","false");
  }
  toggle(){
   if(!this.getPin())return;
   if(this.open){this.close();return;}
   this.open=true;this.menu.classList.remove("hidden");
   this.trigger.setAttribute("aria-expanded","true");
   this.position();
  }
  choose(mode){
   const pin=this.getPin();
   if(!pin){this.close();return;}
   let url;
   try{url=this.makeUrl(mode,pin);}catch(_){this.onNotice("Pin-Koordinaten ungültig");this.close();return;}
   this.close();
   this.openExternal(url);
  }
  bind(){
   this.button.addEventListener("click",()=>{void this.copy();});
   this.trigger.addEventListener("click",()=>this.toggle());
   this.el("pinNavApple").addEventListener("click",()=>this.choose("driving"));
   this.el("pinNavSatellite").addEventListener("click",()=>this.choose("satellite"));
   this.doc.addEventListener("pointerdown",event=>{
    if(this.open&&!this.trigger.contains(event.target)&&!this.menu.contains(event.target))this.close();
   });
   this.doc.addEventListener("keydown",event=>{
    if(event.key==="Escape"&&this.open){event.preventDefault();this.close();this.trigger.focus();}
   });
   this.doc.defaultView?.addEventListener?.("resize",()=>this.position());
  }
 }
 root.Pin2MapPinNavigation=PinNavigation;
 if(typeof module!=="undefined"&&module.exports)module.exports=PinNavigation;
})(typeof window!=="undefined"?window:globalThis);
