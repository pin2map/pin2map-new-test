"use strict";
/* Project write scheduling and viewport persistence orchestration.
 * The storage adapter alone owns IndexedDB. No schema or data migration. */
(function(root){
  class ProjectPersistence{
    constructor({getProject,getStore,prepareProject=value=>value,onError,onRecovered=()=>{},onProjectSaved=()=>{},
      setTimer=(callback,ms)=>root.setTimeout(callback,ms),
      clearTimer=id=>root.clearTimeout(id),delay=300}){
      if([getProject,getStore,onError,setTimer,clearTimer].some(fn=>typeof fn!=="function"))
        throw new TypeError("Persistence callbacks required");
      this.getProject=getProject;this.getStore=getStore;this.prepareProject=prepareProject;this.onError=onError;this.onRecovered=onRecovered;this.onProjectSaved=onProjectSaved;
      this.setTimer=setTimer;this.clearTimer=clearTimer;this.delay=delay;
      this.pending=null;this.projectChanges=0;this.viewportChanges=0;
      this.savedProject=0;this.savedViewport=0;this.writeQueue=Promise.resolve();this.errorCode=null;
    }
    get hasPendingProject(){return this.projectChanges!==this.savedProject;}
    writeNow(){
      this.projectChanges++;
      return this.writePending();
    }
    writePending(){
      if(this.pending!==null){this.clearTimer(this.pending);this.pending=null;}
      const write=this.writeQueue.then(async()=>{
        const projectChanges=this.projectChanges,viewportChanges=this.viewportChanges;
        const projectDirty=projectChanges!==this.savedProject;
        if(!projectDirty&&viewportChanges===this.savedViewport)return;
        try{
          const store=this.getStore();
          if(!store)throw new Error("Lokaler Projektspeicher nicht verfügbar");
          if(projectDirty||!store.saveViewport)await store.saveProject(this.prepareProject(this.getProject()));
          else await store.saveViewport(this.getProject().viewport);
          if(projectDirty){
            this.savedProject=projectChanges;
            this.onProjectSaved();
          }
          this.savedViewport=viewportChanges;
          if(this.errorCode){this.errorCode=null;this.onRecovered();}
        }catch(error){
          const code=error?.code||"WRITE_FAILED";
          if(this.errorCode!==code){
            this.errorCode=code;
            this.onError("Lokales Speichern fehlgeschlagen",error);
          }
          throw error;
        }
      });
      this.writeQueue=write.catch(()=>{});
      return write;
    }
    transactProject(action){
      const pending=this.writePending();
      const operation=pending.then(()=>{
        const changes=this.projectChanges;
        return action(()=>changes===this.projectChanges);
      });
      this.writeQueue=operation.catch(()=>{});
      return operation;
    }
    schedule(){
      if(this.pending!==null)this.clearTimer(this.pending);
      this.pending=this.setTimer(()=>{
        this.pending=null;
        void this.writePending().catch(()=>{});
      },this.delay);
    }
    save(){
      this.projectChanges++;
      this.schedule();
    }
    saveViewport(view){
      const state=this.getProject();
      state.viewport={lat:view.center.lat,lng:view.center.lng,zoom:view.zoom};
      this.viewportChanges++;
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
