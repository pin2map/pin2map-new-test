"use strict";
(function(root){
  // The actual checkpoint and reserve live in one transaction on the
  // scoped offline library. This lock only coordinates live tab ownership.
  class NavigationRuntime {
    constructor(expectedVersion){this.expectedVersion=expectedVersion;}
    online(){return root.navigator.onLine!==false;}
    id(){return "nav:"+root.crypto.randomUUID();}
    claim(){
      if(!root.navigator.locks)throw Error("Sitzungssperre nicht verfügbar.");
      const scope=new URL(".",root.location.href).href;
      return new Promise((resolve,reject)=>{
        const done=root.navigator.locks.request("pin2map:navigation:"+scope,{ifAvailable:true},lock=>{
          if(!lock)throw Error("Navigation in einem anderen Fenster aktiv.");
          return new Promise(finish=>resolve(()=>{finish();return done;}));
        });
        done.catch(reject);
      });
    }
    shell(){
      const worker=root.navigator.serviceWorker?.controller;
      if(!worker)return false;
      return new Promise(resolve=>{
        const {port1,port2}=new MessageChannel();
        const finish=ok=>{clearTimeout(timer);port1.close();resolve(ok);};
        const timer=setTimeout(()=>finish(false),5000);
        port1.onmessage=({data})=>finish(data?.ok===true&&(!this.expectedVersion||data.version===this.expectedVersion));
        worker.postMessage({type:"CHECK_NAVIGATION_SHELL"},[port2]);
      });
    }
  }
  root.Pin2MapNavigationRuntime=NavigationRuntime;
})(globalThis);
