"use strict";
/* Project write scheduling and viewport persistence orchestration.
 * The storage adapter alone owns IndexedDB. No schema or data migration. */
(function(root){
  class ProjectPersistence{
    constructor({getProject,getStore,onError,
      setTimer=(callback,ms)=>root.setTimeout(callback,ms),
      clearTimer=id=>root.clearTimeout(id),delay=300}){
      if([getProject,getStore,onError,setTimer,clearTimer].some(fn=>typeof fn!=="function"))
        throw new TypeError("Persistence callbacks required");
      this.getProject=getProject;this.getStore=getStore;this.onError=onError;
      this.setTimer=setTimer;this.clearTimer=clearTimer;this.delay=delay;
      this.pending=null;this.dirtyProject=false;this.dirtyViewport=false;
    }
    writeNow(){
      if(this.pending!==null){this.clearTimer(this.pending);this.pending=null;}
      this.dirtyProject=false;this.dirtyViewport=false;
      const store=this.getStore();
      return store?store.saveProject(this.getProject()):Promise.resolve();
    }
    writePending(){
      const store=this.getStore();
      if(this.dirtyProject||!store?.saveViewport)return this.writeNow();
      if(this.pending!==null){this.clearTimer(this.pending);this.pending=null;}
      if(!this.dirtyViewport)return Promise.resolve();
      this.dirtyViewport=false;
      return store.saveViewport(this.getProject().viewport);
    }
    schedule(){
      if(this.pending!==null)this.clearTimer(this.pending);
      this.pending=this.setTimer(()=>{
        this.pending=null;
        Promise.resolve().then(()=>this.writePending()).catch(()=>this.onError("Lokales Speichern fehlgeschlagen"));
      },this.delay);
    }
    save(){
      this.dirtyProject=true;
      this.schedule();
    }
    saveViewport(view){
      const state=this.getProject();
      state.viewport={lat:view.center.lat,lng:view.center.lng,zoom:view.zoom};
      this.dirtyViewport=true;
      this.schedule();
    }
    flushOnHidden(){
      return Promise.resolve().then(()=>this.writePending()).catch(()=>{});
    }
    dispose(){
      if(this.pending!==null)this.clearTimer(this.pending);
      this.pending=null;
    }
  }
  root.Pin2MapProjectPersistence=ProjectPersistence;
  if(typeof module!=="undefined"&&module.exports)module.exports=ProjectPersistence;
})(typeof window!=="undefined"?window:globalThis);
