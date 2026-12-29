"use strict";
/* Settings-panel tabs and version, storage information and reset.
 * Browser APIs and the color view are injected so the settings UI
 * remains independent of persistence, service-worker and map adapters. */
(function(root){
  class SettingsTabsController{
    constructor({getElement,renderColors,versionOf,parseVersion,getWorkerController,
      getMessageChannel,fetchWorker,document:doc,inspectStorage,resetStorage,confirmReset,reload,getObsidian=()=>({}),setObsidian=()=>{},renderTags=null,getProject=()=>null,setProjectName=value=>value,hasProjectBackup=()=>false,deleteProject,restoreProject,locale="de-DE"}){
      const ports=[getElement,renderColors,versionOf,parseVersion,getWorkerController,
        getMessageChannel,fetchWorker,inspectStorage,resetStorage,confirmReset,reload];
      if(!doc||ports.some(fn=>typeof fn!=="function"))
        throw new TypeError("Settings tabs ports required");
      Object.assign(this,{getElement,renderColors,versionOf,parseVersion,getWorkerController,
        getMessageChannel,fetchWorker,doc,inspectStorage,resetStorage,confirmReset,reload,getObsidian,setObsidian,renderTags,getProject,setProjectName,hasProjectBackup,deleteProject,restoreProject,locale});
      this.tabs=["General","Interface","Gps","Routing","Tags","Obsidian","Services"];
      this.handlers=[];this.bound=false;this.storageUpdate=0;
    }
    async updateVersion(){
      const version=this.getElement("settingsProductVersion");
      version.textContent="Version wird ermittelt …";
      try{
        const worker=await this.versionOf(this.getWorkerController(),this.getMessageChannel(),1200);
        const response=worker?null:await this.fetchWorker("./sw.js?version="+Date.now(),{cache:"no-store"});
        const code=worker||(response?.ok?this.parseVersion(await response.text()):"nicht verfügbar");
        version.textContent=code.replace(/^pin2map-(?:preview|new)-v/,"v");
      }catch{version.textContent="nicht verfügbar";}
    }
    formatBytes(bytes){
      const unit=bytes>=1048576?" MiB":bytes>=1024?" KiB":" B";
      const divisor=bytes>=1048576?1048576:bytes>=1024?1024:1;
      return (bytes/divisor).toLocaleString(this.locale,{maximumFractionDigits:1})+unit;
    }
    async updateStorage(){
      const update=++this.storageUpdate;
      const usage=this.getElement("settingsStorageUsage");
      const list=this.getElement("settingsStorageDetails");
      usage.textContent="Wird ermittelt …";
      try{
        const rows=await this.inspectStorage();
        if(update!==this.storageUpdate)return;
        list.replaceChildren(...rows.map(({label,bytes,entries,unknown})=>{
          const line=this.doc.createElement("div");
          const title=this.doc.createElement("dt");
          const detail=this.doc.createElement("dd");
          title.textContent=label;
          const count=entries===undefined?"":" · "+entries.toLocaleString(this.locale);
          detail.textContent=unknown
            ?(bytes?this.formatBytes(bytes)+" · ":"")+unknown.toLocaleString(this.locale)+" ohne messbare Größe"
            :this.formatBytes(bytes)+count;
          line.append(title,detail);
          return line;
        }));
        usage.textContent="";
      }catch{
        if(update!==this.storageUpdate)return;
        list.replaceChildren();
        usage.textContent="Details derzeit nicht verfügbar.";
      }
    }
    async deleteData(){
      const button=this.getElement("settingsResetData");
      if(button.disabled||!this.confirmReset("Alle lokalen pin2map-Daten dieser App endgültig löschen? Pins, Ebenen und Einstellungen gehen verloren."))return;
      button.disabled=true;
      this.storageUpdate++;
      const status=this.getElement("settingsStorageUsage");
      status.textContent="Lokale Daten werden gelöscht …";
      try{
        await this.resetStorage();
        this.reload();
      }catch{
        status.textContent="Lokale Daten konnten nicht vollständig gelöscht werden.";
        button.disabled=false;
      }
    }
    async changeProject(button,action,question){
      if(button.disabled||!this.confirmReset(question))return;
      button.disabled=true;
      const stats=this.getElement("settingsProjectStats");
      try{
        await action();
        this.reload();
      }catch(error){
        button.disabled=false;
        const feedback=this.doc.createElement("dd");
        feedback.setAttribute("role","status");
        feedback.textContent="Projekt unverändert: "+error.message;
        stats.append(feedback);
      }
    }
    renderProject(){
      const project=this.getProject();
      if(!project)return;
      this.getElement("settingsProjectName").value=project.projectName||"";
      const restore=this.getElement("settingsRestoreProject");
      if(restore)Promise.resolve(this.hasProjectBackup())
        .then(exists=>restore.classList.toggle("hidden",!exists)).catch(()=>{});
      const counts={"Ebenen":project.layers.length,"Pins":project.pins.length,
        "Flächen":0,"Seen":0,"Flüsse":0,"Tracks":0,"Schlagwörter":project.tags?.length||0};
      for(const area of project.areas||[])counts[area.kind==="lake"?"Seen":"Flächen"]++;
      for(const river of project.rivers||[])counts[river.kind==="track"?"Tracks":"Flüsse"]++;
      this.getElement("settingsProjectStats").replaceChildren(...Object.entries(counts).map(([label,count])=>{
        const row=this.doc.createElement("div");
        const name=this.doc.createElement("dt"),value=this.doc.createElement("dd");
        name.textContent=label;value.textContent=count.toLocaleString(this.locale);
        row.append(name,value);
        return row;
      }));
    }
    select(key){
      for(const tab of this.tabs){
        const selected=key===tab;
        this.getElement("settings"+tab+"Content").classList.toggle("hidden",!selected);
      }
      this.getElement("settingsBack").classList.toggle("hidden",!key);
      this.getElement("settingsHeadingIcon").classList.toggle("hidden",!!key);
      this.getElement("settingsNavigation").classList.toggle("hidden",!!key);
      this.getElement("settingsTitle").textContent=key?
        this.getElement("settings"+key+"Tab").querySelector("strong").textContent:"Einstellungen";
      this.getElement("settingsPanel").querySelector(".settings-body").scrollTop=0;
      this.updateViewport();
      if(key==="Interface")this.renderColors();
      if(key==="Tags")this.renderTags?.();
      if(key==="General"){this.renderProject();void this.updateVersion();void this.updateStorage();}
    }
    updateViewport(){
      const viewport=this.doc.defaultView?.visualViewport;
      const panel=this.getElement("settingsPanel");
      if(!viewport||panel.classList.contains("hidden"))return;
      const top=panel.getBoundingClientRect().top;
      panel.style.setProperty("--settings-visible-height",Math.max(1,viewport.offsetTop+viewport.height-top-8)+"px");
    }
    bind(){
      if(this.bound)return;
      this.bound=true;
      const listen=(node,type,handler)=>{
        node.addEventListener(type,handler);
        this.handlers.push({node,type,handler});
      };
      const viewport=this.doc.defaultView?.visualViewport;
      if(viewport){
        listen(viewport,"resize",()=>this.updateViewport());
        listen(viewport,"scroll",()=>this.updateViewport());
      }
      for(const tab of this.tabs)
        listen(this.getElement("settings"+tab+"Tab"),"click",()=>{
          this.select(tab);
          this.getElement("settingsTitle")?.focus({preventScroll:true});
        });
      const name=this.getElement("settingsProjectName");
      if(name)listen(name,"change",()=>{name.value=this.setProjectName(name.value);});
      const back=this.getElement("settingsBack");
      if(back)listen(back,"click",()=>{
        this.select(null);
        this.getElement("settingsTitle").focus({preventScroll:true});
      });
      listen(this.getElement("settingsResetData"),"click",()=>this.deleteData());
      const remove=this.getElement("settingsDeleteProject");
      const restore=this.getElement("settingsRestoreProject");
      if(remove&&this.deleteProject)listen(remove,"click",()=>this.changeProject(remove,this.deleteProject,
        "Dieses Projekt nur auf diesem Gerät löschen? Sichere es bei Bedarf vorher als pin2map-Datei."));
      if(restore&&this.restoreProject)listen(restore,"click",()=>this.changeProject(restore,this.restoreProject,
        "Die lokale Sicherung wiederherstellen und das aktuell geladene Projekt ersetzen?"));
      listen(this.getElement("settingsButton"),"click",()=>{
        if(!this.getElement("settingsPanel").classList.contains("hidden"))this.select(null);
      });
      const obsidian=this.getObsidian();
      for(const [field,id] of [["vault","obsidianVault"],["folder","obsidianFolder"]]){
        const input=this.getElement(id);
        input.value=obsidian[field]||"";
        listen(input,"change",()=>this.setObsidian(field,input.value.trim()));
      }
      this.select(null);
    }
    dispose(){
      for(const {node,type,handler} of this.handlers)node.removeEventListener(type,handler);
      this.handlers=[];this.bound=false;
    }
  }
  root.Pin2MapSettingsTabsController=SettingsTabsController;
  if(typeof module!=="undefined"&&module.exports)module.exports=SettingsTabsController;
})(typeof window!=="undefined"?window:globalThis);
