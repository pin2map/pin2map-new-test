"use strict";
/* GPS discovery stages a preview. Explicit routing actions use the separate save port.
 * All map operations are injected ports; no Leaflet or persistence here.
 */
(function(root){
  class GpsLocationController{
    constructor({document:doc,getElement,geolocation,mapPort,onAccept,onPreview=onAccept,onNotice,now=()=>new Date()}){
      if(!doc||typeof getElement!=="function"||!mapPort||typeof onAccept!=="function"||typeof onPreview!=="function"||typeof onNotice!=="function")
        throw new TypeError("GPS controller ports required");
      this.doc=doc;this.el=getElement;this.geolocation=geolocation;
      this.mapPort=mapPort;this.onAccept=onAccept;this.onPreview=onPreview;this.onNotice=onNotice;this.now=now;
      this.box=this.el("gpsPinPrompt");this.point=null;this.request=0;
    }
    bind(){
      if(this.bound)return;
      // No confirmation at discovery time: the application draws a pink
      // full pin; only tapping THAT pin may open the shared save prompt.
      this.box.classList.add("hidden");
      this.bound=true;
    }
    requestPosition(onFix,onError){
      if(!this.geolocation||typeof this.geolocation.getCurrentPosition!=="function"){
        onError("GPS-Standortermittlung ist nicht verfügbar.");return;
      }
      try{
        this.geolocation.getCurrentPosition(position=>{
          const lat=position?.coords?.latitude,lng=position?.coords?.longitude;
          if(!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lng)||Math.abs(lng)>180){
            onError("GPS hat keine gültigen Koordinaten geliefert.");return;
          }
          onFix({lat,lng});
        },error=>onError(error?.code===1?"Standortzugriff nicht erlaubt. Bitte die Standortberechtigung prüfen.":
          "GPS-Standort konnte nicht ermittelt werden. Bitte erneut versuchen."),
        {enableHighAccuracy:true,timeout:15000,maximumAge:0});
      }catch(_){onError("Standortzugriff nicht möglich. Bitte Geräteeinstellungen prüfen.");}
    }
    currentPosition(){
      return new Promise(resolve=>this.requestPosition(resolve,()=>resolve(null)));
    }
    name(){
      const date=this.now(),pad=n=>String(n).padStart(2,"0");
      return "GPS - "+date.getFullYear()+"-"+pad(date.getMonth()+1)+"-"+pad(date.getDate())+
        " "+pad(date.getHours())+":"+pad(date.getMinutes());
    }
    save(point){return this.onAccept(point,this.name());}
    locate(){
      this.close();
      const token=++this.request;
      if(this.geolocation?.getCurrentPosition)this.onNotice("GPS-Standort wird ermittelt …");
      this.requestPosition(point=>{
        if(token!==this.request)return;
        this.point=point;
        const view=this.mapPort.getViewport();
        this.mapPort.setView({center:point,zoom:Math.max(view.zoom,15)},{animate:false});
        this.onPreview(point,this.name());
      },message=>{if(token===this.request)this.onNotice(message);});
    }
    close(){
      ++this.request; // invalidate a GPS callback from an abandoned search
      this.box.classList.add("hidden");
    }

  }
  root.Pin2MapGpsLocationController=GpsLocationController;
  if(typeof module!=="undefined"&&module.exports)module.exports=GpsLocationController;
})(typeof window!=="undefined"?window:globalThis);
