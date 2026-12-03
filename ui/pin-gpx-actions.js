"use strict";
/* Existing GPX-track overlay actions for a pin; not live routing.
 * UI owns transient selection and controls only. Map/render/export are ports. */
(function(root){
  class PinGpxActions{
    constructor({getElement,getPin,mapPort,icon,prepareExport,download,onNotice,onShow=()=>{}}){
      if([getElement,getPin,prepareExport,download,onNotice].some(f=>typeof f!=="function")||
        !mapPort||typeof mapPort.show!=="function"||typeof mapPort.clear!=="function")
        throw new TypeError("Pin GPX action ports required");
      this.getPin=getPin;
      this.onShow=onShow;this.mapPort=mapPort;
      this.prepareExport=prepareExport;this.download=download;this.onNotice=onNotice;
      this.routeButton=getElement("pinGpxRoute");
      this.exportButton=getElement("pinGpxExport");
      this.hideAllButton=getElement("pinGpxHideAll");
      this.icon=icon;
      this.activePins=new Set();
    }
    hide(){
      this.mapPort.clear();
      this.activePins.clear();
      this.render(this.getPin());
    }
    reconcile(findPin){
      for(const id of this.activePins){
        if(findPin(id)?.gpxAttachment?.chains?.length)continue;
        this.mapPort.clear(id);
        this.activePins.delete(id);
      }
      this.render(this.getPin());
    }
    toggle(){
      const pin=this.getPin(),attachment=pin?.gpxAttachment;
      if(!attachment?.chains?.length)return;
      if(this.activePins.delete(pin.id))this.mapPort.clear(pin.id);
      else{
        this.mapPort.show(pin.id,attachment.chains);
        this.activePins.add(pin.id);
        this.onShow();
      }
      this.render(this.getPin());
    }
    render(pin){
      const active=this.activePins.has(pin?.id);
      this.routeButton.setAttribute("aria-pressed",String(active));
      this.routeButton.setAttribute("aria-label",active?"Route verbergen":"Route anzeigen");
      if(this.activeIcon!==active){
        this.activeIcon=active;
        this.routeButton.replaceChildren("Route",this.icon(active?"eye-off":"eye"));
      }
      this.hideAllButton.disabled=!this.activePins.size;
    }
    export(){
      const pin=this.getPin();
      if(!pin?.gpxAttachment?.chains?.length)return;
      try{
        const {content,filename}=this.prepareExport(pin);
        this.download(content,filename);
      }catch(error){this.onNotice("GPX-Export fehlgeschlagen: "+error.message);}
    }
    bind(){
      this.hideAllButton.append(this.icon("eye-off"));
      this.hideAllButton.addEventListener("click",()=>this.hide());
      this.routeButton.addEventListener("click",()=>this.toggle());
      this.exportButton.addEventListener("click",()=>this.export());
    }
  }
  root.Pin2MapPinGpxActions=PinGpxActions;
  if(typeof module!=="undefined"&&module.exports)module.exports=PinGpxActions;
})(typeof window!=="undefined"?window:globalThis);
