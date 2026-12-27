"use strict";
/* Project replacement is an application transaction, not a dialog action.
 * No DOM, browser storage API, map engine or filesystem knowledge here. */
(function(root){
  const model=root.Pin2MapProjectModel||
    (typeof require==="function"?require("../domain/project-model.js"):null);
  class ProjectTransferSession {
    constructor({transfer,defaults,repairPrivate,ensureFeatures,cleanupSearch,
      getProject,setProject,getStore,writeProject}){
      Object.assign(this,{transfer,defaults,repairPrivate,ensureFeatures,cleanupSearch,
        getProject,setProject,getStore,writeProject});
    }
    prepare(choice,incoming,filename,options){
      const previous=this.getProject();
      const candidate=choice==="add"
        ?this.transfer.addInNewLayer(previous,incoming,filename,options)
        :choice==="obsidian"
          ?this.transfer.merge(previous,incoming)
          :this.transfer.safeProject(incoming);
      const next={...this.defaults(),...candidate};
      if(!["street","osm-de","international","humanitarian","topo","satellite"].includes(next.basemap))
        next.basemap=previous.basemap;
      if(options?.nameFromFile)next.projectName=model.normalizeProjectName(filename);
      else if(choice==="obsidian"||options?.preserveProjectName)next.projectName=previous.projectName||"";
      this.repairPrivate(next);
      if(choice==="obsidian")next.layers.find(layer=>layer.id==="private").visible=true;
      this.ensureFeatures(next);
      this.cleanupSearch(next);
      if(!Number.isFinite(next.viewport?.lat)||!Number.isFinite(next.viewport?.lng)||
         !Number.isFinite(next.viewport?.zoom)||Math.abs(next.viewport.lat)>90||
         Math.abs(next.viewport.lng)>180)next.viewport={...previous.viewport};
      return next;
    }
    async commit(choice,incoming,filename,options){
      const previous=this.getProject();
      // Validation and normalization must finish without touching active data.
      const next=this.prepare(choice,incoming,filename,options);
      try{
        this.setProject(next);
        if(!this.getStore())throw Error("Lokaler Projektspeicher nicht verfügbar");
        // One full-project IndexedDB transaction, never per-object writes.
        await this.writeProject();
        return next;
      }catch(error){
        this.setProject(previous);
        throw error;
      }
    }
  }
  root.Pin2MapProjectTransferSession=ProjectTransferSession;
  if(typeof module!=="undefined"&&module.exports)module.exports=ProjectTransferSession;
})(typeof window!=="undefined"?window:globalThis);
