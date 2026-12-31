"use strict";
(function(root){
  const key="pin2map-offline-map-network-v1";
  class OfflineMapConnection {
    constructor(storage,nav=root.navigator){
      this.storage=storage;this.nav=nav;
    }
    get mode(){
      try{return this.storage.readPreference(key)||"ask";}catch{return "ask";}
    }
    set mode(value){
      this.storage.writePreference(key,value);
      this.session=null;
    }
    transport(){
      if(this.nav.onLine===false)return "offline";
      const type=this.nav.connection?.type;
      return type==="wifi"||type==="cellular"?type:"unknown";
    }
    policy(grant){
      const type=this.transport();
      if(type==="offline")return "offline";
      if(type==="wifi"||this.mode==="always")return "allow";
      if(this.mode==="wifi")return "blocked";
      return this.session===type||grant===type?"allow":"ask";
    }
    watch(check){
      const changed=()=>{
        if(this.session!==this.transport())this.session=null;
        check();
      };
      this.nav.connection?.addEventListener("change",changed);
      for(const event of ["online","offline","storage"])root.addEventListener(event,changed);
    }
  }
  root.Pin2MapOfflineMapConnection=OfflineMapConnection;
})(globalThis);
