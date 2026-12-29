"use strict";
/* Prepare a complete file operation before submitting one revision-checked write. */
(function(root){
  const files=root.Pin2MapProjectFileTransfer||
    (typeof require==="function"?require("./project-file-transfer.js"):null);
  const sync=root.Pin2MapProjectFileSync||
    (typeof require==="function"?require("../domain/project-file-sync.js"):null);
  class ProjectFileSession{
    constructor({transfer,tracker,createId,getProject,getStore,flush,transact,apply,defaults}){
      Object.assign(this,{transfer,tracker,createId,getProject,getStore,apply,defaults});
      this.transact=transact|| (async action=>{await flush();return action(()=>true);});
    }
    linked(incoming,scope){return files.linked(this.getProject(),incoming,scope);}
    canMigrate(scope){
      return scope?.kind==="full"&&this.getProject().fileSync?.legacy===true;
    }
    commit(choice,incoming,scope,legacyName,receipt){
      return this.transact(unchanged=>this.commitPrepared(choice,incoming,scope,legacyName,receipt,unchanged));
    }
    async commitPrepared(choice,incoming,scope,legacyName,receipt,unchanged){
      const store=this.getStore();
      if(!store)throw Error("Lokaler Projektspeicher nicht verfügbar");
      const previous=this.getProject();
      let next,counts;
      if(choice==="sync"){
        const linked=files.linked(previous,incoming,scope);
        if(!linked)throw Error("Die Datei gehört inzwischen zu einem anderen Projekt.");
        const merged=sync.combine(previous,linked);
        if(!merged.changed)return {project:previous,counts:merged.counts,changed:false};
        ({project:next,counts}=merged);
      }else if(choice==="add"){
        if(receipt&&previous.fileSync.imports?.includes(receipt))return {project:previous,changed:false};
        if(scope?.kind==="layer"){
          ({project:next,counts}=files.addLayer(previous,incoming,scope,this.createId));
        }else if(scope){
          const split=files.splitLinked(previous,incoming,this.createId);
          next=this.trackCopy(split.project,split.incoming);
        }else{
          next=this.trackCopy(previous,incoming,{
            copyPrivateName:incoming.layers.length===1?legacyName:undefined,
            firstProjectName:legacyName
          });
        }
        if(receipt)next.fileSync={...next.fileSync,imports:[...new Set([...(next.fileSync.imports||[]),receipt])].sort()};
      }else if(choice==="migrate"){
        if(!this.canMigrate(scope))throw Error("Dieses Projekt wurde bereits zugeordnet.");
        next=files.localSettings(this.trackCopy(files.adopt(incoming,scope,this.createId),previous),previous);
      }else if(choice==="replace"){
        next=files.localSettings(files.adopt(incoming,scope,this.createId),previous);
      }else{
        throw Error("Unbekannte Importaktion");
      }
      this.transfer.safeProject(next);
      const switching=choice==="replace"||choice==="migrate";
      await store.commitFileProject(next,{switching,backup:switching,unchanged});
      this.apply(this.tracker.initialize(next));
      return {project:next,counts,changed:true};
    }
    trackCopy(previous,incoming,{copyPrivateName,firstProjectName}={}){
      const combined=this.transfer.merge(previous,incoming,{preserveLayers:true,copyPrivate:true,copyPrivateName});
      if(!combined.projectName&&firstProjectName)combined.projectName=firstProjectName.slice(0,96);
      return sync.track(previous,combined,this.createId,this.tracker.clock());
    }
    deleteLocal(){
      return this.transact(unchanged=>this.replaceLocalWithEmpty(unchanged));
    }
    async replaceLocalWithEmpty(unchanged){
      const store=this.getStore();
      if(!store)throw Error("Lokaler Projektspeicher nicht verfügbar");
      const previous=this.getProject();
      const blank=sync.seed(files.localSettings(this.defaults(),previous),this.createId,{legacy:false});
      await store.commitFileProject(blank,{switching:true,backup:false,removeBackup:true,unchanged});
      this.apply(this.tracker.initialize(blank));
      return blank;
    }
    restoreBackup(){
      return this.transact(unchanged=>this.applyBackup(unchanged));
    }
    async applyBackup(unchanged){
      const store=this.getStore();
      if(!store)throw Error("Lokaler Projektspeicher nicht verfügbar");
      const restored=await store.restoreFileBackup(value=>this.transfer.safeProject(value),unchanged);
      this.apply(this.tracker.initialize(restored));
      return restored;
    }
  }
  root.Pin2MapProjectFileSession=ProjectFileSession;
  if(typeof module!=="undefined"&&module.exports)module.exports=ProjectFileSession;
})(typeof window!=="undefined"?window:globalThis);
