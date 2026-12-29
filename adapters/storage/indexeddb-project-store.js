"use strict";
/* The existing project database and record keys are preserved. */
(function(root){
  const DATABASE="pin2map-new-v1";
  const VERSION=1;
  const STORE="kv";
  const PROJECT_KEY="appState";
  const VIEWPORT_KEY="localViewport-v1";
  const VIEW_HISTORY_KEY="localMapViewHistory-v1";
  const REVISION_KEY="localProjectRevision-v1";
  const RESET_KEY="localResetGeneration-v1";
  const JOURNAL_CHECKPOINT="localJournalCheckpoint-v1";
  const SYNC_PIN_DRAFTS="projectSyncPinDrafts-v1";
  const SYNC_BACKUP="projectSyncBackup-v1";
  const SYNC_TEST_FORM="syncTestForm-v1";
  const SYNC_RECEIPT="projectSyncReceipt-v1";
  const PILOT_OUTBOX="syncPilotOutbox-v1";
  const FILE_IDENTITY="localFileReplicaIdentity-v1";
  const FILE_BACKUP="projectFileReplacementBackup-v1";
  const journalKey=revision=>["localJournalEntry-v1",revision];
  class IndexedDBProjectStore {
    constructor(db){this.db=db;}
    static get cacheScope(){return DATABASE.includes("-preview-")?"pin2map-preview":"pin2map";}
    static open(indexedDBApi=root.indexedDB){
      if(!indexedDBApi)return Promise.reject(new Error("IndexedDB unavailable"));
      return new Promise((resolve,reject)=>{
        const request=indexedDBApi.open(DATABASE,VERSION);
        request.onupgradeneeded=()=>{
          const db=request.result;
          if(!db.objectStoreNames.contains(STORE))db.createObjectStore(STORE);
        };
        request.onsuccess=async()=>{
          const store=new IndexedDBProjectStore(request.result);
          try{[store.generation,store.revision]=await store.readMany([RESET_KEY,REVISION_KEY]);resolve(store);}
          catch(error){store.close();reject(error);}
        };
        request.onerror=()=>reject(request.error||new Error("Cannot open project database"));
        request.onblocked=()=>reject(new Error("Project database is blocked"));
      });
    }
    read(key){
      return new Promise((resolve,reject)=>{
        const tx=this.db.transaction(STORE,"readonly");
        const req=tx.objectStore(STORE).get(key);
        req.onsuccess=()=>resolve(req.result);
        req.onerror=()=>reject(req.error||new Error("Project read failed"));
        tx.onabort=()=>reject(tx.error||new Error("Project read aborted"));
      });
    }
    readMany(keys){
      return new Promise((resolve,reject)=>{
        const tx=this.db.transaction(STORE,"readonly");
        const records=tx.objectStore(STORE);
        const requests=keys.map(key=>records.get(key));
        tx.oncomplete=()=>resolve(requests.map(request=>request.result));
        tx.onerror=tx.onabort=()=>reject(tx.error||new Error("Project read failed"));
      });
    }
    write(update,{project=false,expectedRevision}={}){
      return new Promise((resolve,reject)=>{
        const tx=this.db.transaction(STORE,"readwrite");
        const records=tx.objectStore(STORE);
        const generation=records.get(RESET_KEY);
        let conflict=false,nextRevision;
        const abort=error=>{reject(error);tx.abort();};
        const apply=()=>{
          try{update(records,nextRevision,abort);}
          catch(error){abort(error);}
        };
        generation.onsuccess=()=>{
          // A tab opened before a reset may still have writes queued.
          if(generation.result!==this.generation){tx.abort();return;}
          if(!project){apply();return;}
          const revision=records.get(REVISION_KEY);
          revision.onsuccess=()=>{
            if(revision.result!==(expectedRevision??this.revision)){conflict=true;tx.abort();return;}
            nextRevision=(revision.result||0)+1;
            records.put(nextRevision,REVISION_KEY);
            apply();
          };
        };
        tx.oncomplete=()=>{
          if(project)this.revision=nextRevision;
          resolve();
        };
        tx.onerror=()=>reject(tx.error||new Error("Project write failed"));
        tx.onabort=()=>{
          if(conflict){
            reject(Object.assign(new Error("Project revision conflict"),{code:"PROJECT_REVISION_CONFLICT"}));
          }else reject(tx.error||new Error("Project write aborted"));
        };
      });
    }
    async loadProject({trackRevision=false}={}){
      const [project,viewport,revision]=await this.readMany([PROJECT_KEY,VIEWPORT_KEY,REVISION_KEY]);
      if(trackRevision)this.revision=revision;
      if(project&&viewport)project.viewport=viewport;
      return project;
    }
    async ensureFileIdentity(createId){
      let identity;
      await this.write(records=>{
        const current=records.get(FILE_IDENTITY);
        current.onsuccess=()=>{
          identity=current.result;
          if(!identity){
            identity=createId();
            records.put(identity,FILE_IDENTITY);
          }
        };
      });
      return identity;
    }
    saveProject(value){
      // Capture the state at submission. IndexedDB reads the revision asynchronously.
      const snapshot=structuredClone(value);
      return this.write((records,nextRevision,abort)=>{
        const local=records.get(PROJECT_KEY);
        const binding=records.get(SYNC_RECEIPT);
        binding.onsuccess=()=>{
          try{
            const receipt=binding.result;
            // Keep the last confirmed snapshot before the first local edit.
            if(receipt?.revision===nextRevision-1&&local.result!==undefined&&!receipt.baseProject){
              records.put({...receipt,baseProject:local.result},SYNC_RECEIPT);
            }
            records.put(snapshot,PROJECT_KEY);
            if(snapshot.fileSync)records.put(snapshot.fileSync.projectId,FILE_IDENTITY);
            records.delete(VIEWPORT_KEY);
          }catch(error){abort(error);}
        };
      },{project:true});
    }
    resetProjectBindings(records){
      for(const key of [SYNC_RECEIPT,SYNC_PIN_DRAFTS,SYNC_BACKUP,PILOT_OUTBOX,JOURNAL_CHECKPOINT])
        records.delete(key);
      const testForm=records.get(SYNC_TEST_FORM);
      testForm.onsuccess=()=>{
        if(testForm.result?.projectId)
          records.put({publishableKey:testForm.result.publishableKey},SYNC_TEST_FORM);
      };
    }
    commitFileProject(value,{switching=false,backup=false,removeBackup=false,unchanged=()=>true}={}){
      const snapshot=structuredClone(value);
      return this.write((records,nextRevision,abort)=>{
        const local=records.get(PROJECT_KEY);
        const binding=records.get(SYNC_RECEIPT);
        const viewport=records.get(VIEWPORT_KEY);
        const recovery=records.get(FILE_BACKUP);
        recovery.onsuccess=()=>{
          try{
            if(!unchanged())throw Object.assign(Error("Projekt wurde während des Imports geändert"),{code:"PROJECT_REVISION_CONFLICT"});
            if(backup&&local.result){
              records.put({...local.result,...(viewport.result?{viewport:viewport.result}:{})},FILE_BACKUP);
            }
            if(removeBackup&&recovery.result?.fileSync?.projectId===local.result?.fileSync?.projectId)
              records.delete(FILE_BACKUP);
            if(switching)this.resetProjectBindings(records);
            else if(binding.result?.revision===nextRevision-1&&local.result&&!binding.result.baseProject)
              records.put({...binding.result,baseProject:local.result},SYNC_RECEIPT);
            records.put(snapshot,PROJECT_KEY);
            records.put(snapshot.fileSync.projectId,FILE_IDENTITY);
          }catch(error){abort(error);}
        };
      },{project:true});
    }
    async hasFileBackup(){return Boolean(await this.read(FILE_BACKUP));}
    async restoreFileBackup(validate,unchanged=()=>true){
      let restored;
      await this.write((records,_revision,abort)=>{
        const backup=records.get(FILE_BACKUP);
        backup.onsuccess=()=>{
          try{
            if(!unchanged())throw Object.assign(Error("Projekt wurde während der Wiederherstellung geändert"),{code:"PROJECT_REVISION_CONFLICT"});
            if(!backup.result)throw Error("Keine lokale Projektsicherung vorhanden.");
            restored=validate(backup.result);
            this.resetProjectBindings(records);
            records.put(restored,PROJECT_KEY);
            if(restored.fileSync)records.put(restored.fileSync.projectId,FILE_IDENTITY);
            records.delete(VIEWPORT_KEY);
            records.delete(FILE_BACKUP);
          }catch(error){abort(error);}
        };
      },{project:true});
      return restored;
    }
    // Explicit preparation entry point for an isolated project. The checkpoint
    // detects any intervening write through the ordinary project API.
    async saveJournaledProject(value,{migrateFavoriteIds,changes,createId}){
      const snapshot=migrateFavoriteIds(structuredClone(value),createId);
      await this.write((records,revision,abort)=>{
        const checkpoint=records.get(JOURNAL_CHECKPOINT);
        const outbox=records.get(PILOT_OUTBOX);
        const previous=records.get(PROJECT_KEY);
        previous.onsuccess=()=>{
          try{
            const last=checkpoint.result;
            if((last!==undefined&&last!==revision-1)||
               (outbox.result&&last===undefined&&previous.result!==undefined))
              throw Object.assign(new Error("Project changed outside the journal"),{code:"PROJECT_JOURNAL_GAP"});
            const before=last===undefined?{}:previous.result;
            const operations=changes(before,snapshot);
            if(operations.length){
              records.add({version:1,id:createId(),revision,operations},journalKey(revision));
            }
            records.put(snapshot,PROJECT_KEY);
            records.delete(VIEWPORT_KEY);
            records.put(revision,JOURNAL_CHECKPOINT);
          }catch(error){abort(error);}
        };
      },{project:true});
      return snapshot;
    }
    loadJournalEntry(revision){return this.read(journalKey(revision));}
    async loadSyncTestForm(){
      const [receipt,settings]=await this.readMany([SYNC_RECEIPT,SYNC_TEST_FORM]);
      return {projectId:receipt?.projectId??settings?.projectId,publishableKey:settings?.publishableKey};
    }
    saveSyncTestForm({projectId,publishableKey}){
      return this.write(records=>records.put({projectId,publishableKey},SYNC_TEST_FORM));
    }
    async hasSyncBinding(projectId){
      return (await this.read(SYNC_RECEIPT))?.projectId===projectId;
    }
    async stageSyncSend(projectId,prepare){
      let batch;
      await this.write((records,_revision,abort)=>{
        const local=records.get(PROJECT_KEY);
        const revision=records.get(REVISION_KEY);
        const binding=records.get(SYNC_RECEIPT);
        binding.onsuccess=()=>{
          try{
            const receipt=binding.result;
            if(!receipt||receipt.projectId!==projectId)
              throw Object.assign(new Error("Sync send requires a bound project"),{code:"SYNC_PROJECT_NOT_BOUND"});
            if(receipt.pending){
              batch=receipt.pending;
              return;
            }
            if(receipt.revision===revision.result)return;
            if(!receipt.baseProject)throw new Error("Confirmed sync base is unavailable");
            batch=prepare(receipt.baseProject,local.result,receipt.checkpoint);
            if(batch)records.put({...receipt,pending:batch},SYNC_RECEIPT);
            else records.put({projectId,checkpoint:receipt.checkpoint,revision:revision.result},SYNC_RECEIPT);
          }catch(error){abort(error);}
        };
      });
      return batch;
    }
    async loadSyncSendBase(projectId,batchId){
      const [receipt,localRevision]=await this.readMany([SYNC_RECEIPT,REVISION_KEY]);
      if(receipt?.projectId!==projectId||receipt.pending?.id!==batchId)
        throw new Error("Sync send batch changed");
      return {...receipt,localRevision};
    }
    acknowledgeSyncSend(projectId,batchId,confirmed,hasChanges){
      return this.write((records,_revision,abort)=>{
        const local=records.get(PROJECT_KEY);
        const revision=records.get(REVISION_KEY);
        const binding=records.get(SYNC_RECEIPT);
        binding.onsuccess=()=>{
          try{
            const receipt=binding.result;
            if(receipt?.projectId!==projectId||receipt.pending?.id!==batchId||
               confirmed.checkpoint.cursor!==receipt.checkpoint.cursor+1)
              throw new Error("Sync receipt does not match the pending batch");
            const dirty=hasChanges(confirmed.project,local.result);
            records.put({
              projectId,checkpoint:confirmed.checkpoint,revision:dirty?receipt.revision:revision.result,
              ...(dirty?{baseProject:confirmed.project}:{})
            },SYNC_RECEIPT);
          }catch(error){abort(error);}
        };
      });
    }
    resolveSyncPinConflict(projectId,batchId,checkpoint,expectedRevision,resolve){
      return this.write((records,nextRevision,abort)=>{
        const local=records.get(PROJECT_KEY);
        const binding=records.get(SYNC_RECEIPT);
        const drafts=records.get(SYNC_PIN_DRAFTS);
        drafts.onsuccess=()=>{
          try{
            const receipt=binding.result;
            if(receipt?.projectId!==projectId||receipt.pending?.id!==batchId||
               checkpoint.cursor<=receipt.checkpoint.cursor){
              throw Object.assign(new Error("Sync conflict changed"),{code:"SYNC_REVIEW_CHANGED"});
            }
            const {project,baseProject,draft}=resolve(local.result);
            if(draft){
              records.put([...(drafts.result??[]),{projectId,cursor:checkpoint.cursor,...draft}],SYNC_PIN_DRAFTS);
            }
            records.put(project,PROJECT_KEY);
            records.put(nextRevision,JOURNAL_CHECKPOINT);
            records.put({projectId,checkpoint,revision:baseProject?receipt.revision:nextRevision,
              ...(baseProject?{baseProject}:{})},SYNC_RECEIPT);
          }catch(error){abort(error);}
        };
      },{project:true,expectedRevision});
    }
    async loadSyncPinDrafts(){
      return (await this.read(SYNC_PIN_DRAFTS))??[];
    }
    async loadSyncReceiveBase(projectId,{allowReplacement=false}={}){
      const [project,receipt,revision,outbox,backup]=await this.readMany([
        PROJECT_KEY,SYNC_RECEIPT,REVISION_KEY,PILOT_OUTBOX,SYNC_BACKUP
      ]);
      const replacing=!receipt&&project!==undefined&&allowReplacement&&!backup;
      if(!projectId||outbox||(receipt?receipt.projectId!==projectId:project!==undefined&&!replacing))
        throw new Error("Sync receive requires a fresh or already bound project");
      if(receipt&&receipt.revision!==revision)
        throw Object.assign(new Error("Local project changed since the last sync"),{code:"PROJECT_REVISION_CONFLICT"});
      return {project:replacing?undefined:project,checkpoint:receipt?.checkpoint,revision,replacing};
    }
    saveSyncReceive(projectId,base,{project,checkpoint}){
      const snapshot=structuredClone(project);
      const received=structuredClone(checkpoint);
      return this.write((records,nextRevision,abort)=>{
        const local=records.get(PROJECT_KEY);
        const binding=records.get(SYNC_RECEIPT);
        const outbox=records.get(PILOT_OUTBOX);
        const viewport=records.get(VIEWPORT_KEY);
        const journal=records.get(JOURNAL_CHECKPOINT);
        const backup=records.get(SYNC_BACKUP);
        backup.onsuccess=()=>{
          const receipt=binding.result;
          if(nextRevision!==(base.revision??0)+1||outbox.result||
             (receipt ? receipt.projectId!==projectId||receipt.revision!==base.revision||
               receipt.checkpoint.cursor!==base.checkpoint?.cursor||base.replacing
               : (local.result!==undefined)!==Boolean(base.replacing) || (base.replacing&&backup.result))){
            abort(Object.assign(new Error("Sync receive base changed"),{code:"PROJECT_REVISION_CONFLICT"}));
            return;
          }
          if(base.replacing){
            records.add({project:local.result,viewport:viewport.result,
              journal:journal.result,revision:base.revision},SYNC_BACKUP);
          }
          records.put(snapshot,PROJECT_KEY);
          records.put(nextRevision,JOURNAL_CHECKPOINT);
          records.put({projectId,revision:nextRevision,checkpoint:received},SYNC_RECEIPT);
        };
      },{project:true,expectedRevision:base.revision});
    }
    loadSyncBackup(){
      return this.read(SYNC_BACKUP).then(backup=>Boolean(backup));
    }
    restoreSyncBackup(){
      return this.write((records,nextRevision,abort)=>{
        const backupRequest=records.get(SYNC_BACKUP);
        const binding=records.get(SYNC_RECEIPT);
        binding.onsuccess=()=>{
          const backup=backupRequest.result;
          if(!backup||binding.result?.revision!==nextRevision-1){
            abort(Object.assign(new Error("Local project or backup changed"),{code:"PROJECT_REVISION_CONFLICT"}));
            return;
          }
          records.put(backup.project,PROJECT_KEY);
          if(backup.viewport===undefined)records.delete(VIEWPORT_KEY);
          else records.put(backup.viewport,VIEWPORT_KEY);
          if(backup.journal===undefined)records.delete(JOURNAL_CHECKPOINT);
          else records.put(backup.journal===backup.revision?nextRevision:backup.journal,JOURNAL_CHECKPOINT);
          records.delete(SYNC_RECEIPT);
          records.delete(SYNC_BACKUP);
        };
      },{project:true});
    }
    bindPilotOutbox(projectId){
      return this.write((records,_revision,abort)=>{
        const binding=records.get(PILOT_OUTBOX);
        const project=records.get(PROJECT_KEY);
        project.onsuccess=()=>{
          if(binding.result?.projectId===projectId)return;
          if(!projectId||binding.result||project.result!==undefined){
            abort(new Error("Sync pilot requires a fresh local project"));
            return;
          }
          records.add({projectId,revision:0,replica:{cursor:0,versions:{},layers:[]}},PILOT_OUTBOX);
        };
      });
    }
    loadPilotOutbox(){return this.read(PILOT_OUTBOX);}
    async readPilotJournalStep(revision){
      const [current,checkpoint,entry]=await this.readMany([
        REVISION_KEY,JOURNAL_CHECKPOINT,journalKey(revision)
      ]);
      if(current!==checkpoint)throw new Error("Project changed outside the pilot journal");
      return {available:revision<=(checkpoint??0),entry};
    }
    updatePilotOutbox(previous,update,{finalRevision,project=false}={}){
      return this.write((records,nextRevision,abort)=>{
        const request=records.get(PILOT_OUTBOX);
        const revision=records.get(REVISION_KEY);
        revision.onsuccess=()=>{
          const current=request.result;
          if(current?.projectId!==previous.projectId||current.revision!==previous.revision||
             current.resolution?.batch.id!==previous.resolution?.batch.id||
             (finalRevision!==undefined&&revision.result!==finalRevision)){
            abort(new Error("Sync pilot checkpoint changed"));
            return;
          }
          records.put(update(current,records,nextRevision),PILOT_OUTBOX);
        };
      },{project});
    }
    acknowledgePilotStep(previous,replica){
      return this.updatePilotOutbox(previous,current=>({
        projectId:current.projectId,revision:current.revision+1,replica
      }));
    }
    stagePilotResolution(previous,resolution){
      return this.updatePilotOutbox(previous,current=>({...current,resolution}),
        {finalRevision:previous.revision+1});
    }
    clearPilotResolution(previous){
      return this.updatePilotOutbox(previous,current=>({
        projectId:current.projectId,revision:current.revision,replica:current.replica
      }));
    }
    acceptPilotRemote(previous,replica,project){
      return this.updatePilotOutbox(previous,(current,records,nextRevision)=>{
        records.put(project,PROJECT_KEY);
        records.put(nextRevision,JOURNAL_CHECKPOINT);
        return {projectId:current.projectId,revision:nextRevision,replica};
      },{finalRevision:previous.revision+2,project:true});
    }
    saveViewport(viewport){return this.write(records=>records.put(viewport,VIEWPORT_KEY));}
    loadViewHistory(){return this.read(VIEW_HISTORY_KEY);}
    saveViewHistory(value){return this.write(records=>records.put(value,VIEW_HISTORY_KEY));}
    reset(){
      return this.write(records=>{
        records.clear();
        records.put(root.crypto.randomUUID(),RESET_KEY);
      });
    }
    close(){this.db.close();}
  }
  root.Pin2MapIndexedDBProjectStore=IndexedDBProjectStore;
  if(typeof module!=="undefined"&&module.exports)module.exports=IndexedDBProjectStore;
})(typeof window!=="undefined"?window:globalThis);
