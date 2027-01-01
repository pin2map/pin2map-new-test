"use strict";
(function(root){
 class LiveGps {
  constructor({geolocation,wakeLock,onMode,onPosition,onFollow,onError,getZoom,getInitialZoom,onTrackMode,onTrackFix,onTrackBreak,onNavigationFix}){
   Object.assign(this,{geolocation,wakeLock,onMode,onPosition,onFollow,onError,getZoom,getInitialZoom,onTrackMode,onTrackFix,onTrackBreak,onNavigationFix});
   this.mode="off";
   this.visible=true;
   this.generation=0;
  }
  navigate(active,anchor){
   this.navigationAnchor=active?anchor:undefined;
   if(active){
    this.beforeNavigation={mode:this.mode,pausedZoom:this.pausedZoom};
    this.resumeZoom=undefined;
    this.setMode("follow");
   }else if(this.beforeNavigation){
    const previous=this.beforeNavigation;
    this.beforeNavigation=null;
    this.pausedZoom=previous.pausedZoom;
    if(this.mode!=="off")this.setMode(previous.mode);
   }
  }
  toggle(){
   if(this.beforeNavigation){
    if(this.mode==="follow")this.pause();
    else{this.setMode("follow");this.follow();}
    return;
   }
   if(this.mode==="follow"){this.setMode("off");return;}
   if(!this.geolocation?.watchPosition){this.onError("Live-GPS ist nicht verfügbar.");return;}
   this.resumeZoom=this.mode==="free"?this.pausedZoom:this.getInitialZoom?.();
   this.setMode("follow");
   this.follow();
  }
  setMode(mode){
   const previous=this.mode;
   this.mode=mode;this.onMode(mode);
   this.onTrackMode?.(mode,previous);
   if(mode==="off"){
    this.position=null;this.pausedZoom=undefined;this.resumeZoom=undefined;this.onPosition(null);
   }
   this.sync();
  }
  pause(){
   if(this.mode!=="follow")return;
   this.pausedZoom=this.getZoom?.();
   this.resumeZoom=undefined;
   this.setMode("free");
  }
  overview(value){
   this.overviewOpen=value;
   if(!value)this.follow();
  }
  foreground(value){
   if(this.visible===value)return;
   this.visible=value;
   if(!value){this.onTrackBreak?.();this.onNavigationFix?.(null);}
   this.sync();
  }
  follow(){
   if(!this.visible||this.mode!=="follow"||this.overviewOpen||!this.position)return;
   if(this.beforeNavigation&&this.navigationFollow)return this.navigationFollow();
   const zoom=this.resumeZoom;
   this.resumeZoom=undefined;
   this.onFollow(this.position,zoom);
  }
  sync(){
   const active=this.visible&&this.mode!=="off";
   if(!active){
    this.generation++;
    if(this.watch!==undefined)this.geolocation.clearWatch(this.watch);
    this.watch=undefined;
    if(this.lock){
     const lock=this.lock;
     this.lock=null;
     this.releasing=Promise.resolve(lock.release()).catch(()=>{}).finally(()=>{
      this.releasing=null;
      if(this.visible&&this.mode!=="off")this.keepScreenOn();
     });
    }
    return;
   }
   if(this.watch===undefined){
    const generation=this.generation;
    try{
     this.watch=this.geolocation.watchPosition(({coords,timestamp})=>{
      if(generation!==this.generation)return;
      const {latitude:lat,longitude:lng,accuracy}=coords||{};
      if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180){
       this.onNavigationFix?.(null);return;
      }
      this.position={lat,lng,accuracy:Number.isFinite(accuracy)&&accuracy>0?accuracy:null};
      this.positionTime=Number.isFinite(timestamp)?timestamp:Date.now();
      this.onTrackFix?.(this.position,this.positionTime);
      this.onNavigationFix?.({...this.position,time:timestamp,
       speed:Number.isFinite(coords.speed)&&coords.speed>=0?coords.speed:null,
       heading:Number.isFinite(coords.heading)&&coords.heading>=0&&coords.heading<360?coords.heading:null});
      this.onPosition(this.position);this.follow();
     },error=>{
      if(generation!==this.generation)return;
      this.onNavigationFix?.(null);
      if(error.code===1){this.setMode("off");this.onError("Standortzugriff wurde verweigert.");}
     },{enableHighAccuracy:true,maximumAge:5000,timeout:15000});
    }catch{this.setMode("off");this.onError("Live-GPS ist nicht verfügbar.");return;}
   }
   this.keepScreenOn();
  }
  async keepScreenOn(){
   if(!this.wakeLock?.request||this.lock||this.requesting||this.releasing)return;
   const generation=this.generation;
   this.requesting=true;
   try{
    const lock=await this.wakeLock.request("screen");
    if(generation!==this.generation){await lock.release();return;}
    if(lock.released)return;
    this.lock=lock;
    lock.addEventListener("release",()=>{if(this.lock===lock)this.lock=null;},{once:true});
   }catch{}finally{
    this.requesting=false;
    if(generation!==this.generation&&this.visible&&this.mode!=="off")this.keepScreenOn();
   }
  }
 }
 function bind(options){
  const {document,button,icons,map}=options;
  const labels={off:"Live-GPS aktivieren",free:"Zur Position zurückkehren",follow:"Live-GPS deaktivieren"};
  const symbols={off:"locate-off",free:"locate",follow:"locate-fixed"};
  const gps=new LiveGps({...options,onMode:mode=>{
   const label=gps.beforeNavigation&&mode==="follow"?"Karte frei bewegen":labels[mode];
   button.dataset.gpsMode=mode;button.setAttribute("aria-label",label);button.title=label;
   button.setAttribute("aria-pressed",String(mode!=="off"));icons.mount(button,symbols[mode]);
  },getZoom:()=>map.getViewport().zoom,getInitialZoom:()=>Math.max(15,map.getViewport().zoom),onPosition:point=>map.showLivePosition(point),
   onFollow:(point,zoom)=>map.followLivePosition(point,zoom,gps.navigationAnchor)});
  gps.foreground(!document.hidden);
  button.addEventListener("click",()=>gps.toggle());
  document.addEventListener("visibilitychange",()=>gps.foreground(!document.hidden));
  document.defaultView.addEventListener("pagehide",()=>gps.foreground(false));
  document.defaultView.addEventListener("pageshow",()=>gps.foreground(!document.hidden));
  map.on("dragstart",()=>gps.pause());
  return gps;
 }
 root.Pin2MapLiveGps={LiveGps,bind};
 if(typeof module!=="undefined"&&module.exports)module.exports=root.Pin2MapLiveGps;
})(typeof window!=="undefined"?window:globalThis);
