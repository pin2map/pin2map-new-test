"use strict";
(function(root){
  const key="pin2map-offline-map-network-v1";
  class OfflineMapConnection {
    constructor(storage,nav=root.navigator){
      this.storage=storage;this.nav=nav;
    }
    get mode(){
      try{return this.storage.readPreference(key)==="wifi"?"wifi":"always";}catch{return "wifi";}
    }
    set mode(value){
      this.storage.writePreference(key,value);
    }
    transport(){
      if(this.nav.onLine===false)return "offline";
      const type=this.nav.connection?.type;
      return type==="wifi"||type==="cellular"?type:"unknown";
    }
    policy(){
      const type=this.transport();
      if(type==="offline")return "offline";
      if(type==="wifi"||this.mode==="always")return "allow";
      return "blocked";
    }
    watch(check){
      const changed=()=>check();
      this.nav.connection?.addEventListener("change",changed);
      for(const event of ["online","offline","storage"])root.addEventListener(event,changed);
    }
  }
  root.Pin2MapOfflineMapConnection=OfflineMapConnection;
})(globalThis);
