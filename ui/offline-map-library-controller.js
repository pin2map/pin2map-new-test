"use strict";

(function(root){
  class OfflineMapLibraryController {
    constructor({map,getSources,dialog,launchers,onBeforeOpen,onDisplay,onRestore,onDownload,onError,readSelection,writeSelection}){
      Object.assign(this,{map,getSources,dialog,onDisplay,onRestore,onDownload,onError,readSelection,writeSelection});
      this.view=new root.Pin2MapOfflineMapLibraryView({
        dialog,inventory:root.Pin2MapOfflineMapInventory,
        onPrepare:pkg=>this.prepare(pkg),
        onImport:file=>this.import(file),
        onExport:packages=>this.export(packages),
        onDelete:ids=>this.delete(ids),
        onRename:async(id,name)=>{
          const library=await this.storage();
          await library.rename(id,name);
          return this.packages();
        },
        onShow:async manifest=>{
          await this.display(manifest);
          if(manifest.corners)this.focus(manifest);
          this.dialog.close();
        },
        onRestore:()=>{
          this.clear();
          this.onRestore();
          this.dialog.close();
        }
      });
      dialog.addEventListener("click",event=>{
        if(event.target!==dialog)return;
        const {left,right,top,bottom}=dialog.getBoundingClientRect();
        if(event.clientX<left||event.clientX>right||event.clientY<top||event.clientY>bottom)dialog.close();
      });
      for(const button of launchers)button.addEventListener("click",()=>{
        onBeforeOpen();
        this.open();
      });
    }

    focus(part){
      this.map.fitBounds(part.corners,{padding:[22,22],animate:false,maxZoom:part.max+2});
    }

    mark(part){this.map.markOfflineArea(part);}

    preview(part,restore){
      this.focus(part);
      const button=this.dialog.ownerDocument.createElement("button");
      button.className="offline-back";button.textContent="Zurück zur Vorbereitung";
      this.dialog.ownerDocument.body.append(button);
      button.onclick=()=>{button.remove();restore();};
      button.focus();
    }

    async service(){
      return this.downloads??=new root.Pin2MapOfflineMapService(await this.storage());
    }

    async prepare(pkg){
      const service=await this.service();
      const pending=await service.store.pending("state");
      root.Pin2MapOfflineMapPreparation(this,service,this.getSources(),pkg,pending);
    }

    status(){
      const pkg=this.current?.manifest;
      if(!pkg?.detail)return;
      const state=root.Pin2MapOfflineMapPlan.viewportStatus(pkg,this.map.getImageryQueryViewport());
      if(this.lastStatus===state)return;
      this.lastStatus=state;
      this.onError({complete:"Lokale Karte · "+pkg.name,partial:"Offline-Karte deckt den Ausschnitt nur teilweise ab.",
        absent:"Außerhalb der lokalen Karte oder ihrer Zoomstufen."}[state]);
    }

    async fallback(){
      if(this.current||root.navigator.onLine)return false;
      const view=this.map.getImageryQueryViewport();
      const pkg=(await this.packages()).find(p=>p.automatic&&root.Pin2MapOfflineMapPlan.viewportStatus(p,view)==="complete");
      if(this.current||root.navigator.onLine)return false;
      if(!pkg){this.onError("Offline · Keine freigegebene Karte für diesen Ausschnitt.");return false;}
      await this.display(pkg,true);
      return true;
    }

    storage(){
      this.library??=root.Pin2MapOfflineMapLibrary.open().catch(error=>{
        this.library=null;
        throw error;
      });
      return this.library;
    }

    async packages(){
      return (await (await this.storage()).list()).map(pkg=>({
        ...pkg,reserved:pkg.reserved||pkg.id===this.current?.manifest.id
      }));
    }

    open(){
      if(this.dialog.open)return;
      this.dialog.showModal();
      this.view.setActive(!!this.current);
      void this.view.run(()=>this.packages());
    }

    async import(file){
      const Store=root.Pin2MapOfflineMapLibrary;
      const archive=await root.Pin2MapOfflineMapArchive.read(file,Store.digest);
      const library=await this.storage();
      await library.installBatch(archive.manifests,archive.payloads);
      return this.packages();
    }

    async export(packages){
      const library=await this.storage();
      const blob=await root.Pin2MapOfflineMapArchive.write(packages.map(({reserved,...pkg})=>pkg),hash=>library.payload(hash));
      const label=packages.length===1?packages[0].name:"Offline-Karten";
      const filename=label.replace(/[\\/:*?"<>|\x00-\x1f]/g,"_").slice(0,100).trim()||"Offline-Karten";
      const fileName=filename+".p2mmap";
      const nav=root.navigator;
      if(nav.share&&nav.canShare&&(/iPad|iPhone|iPod/.test(nav.userAgent)||nav.platform==="MacIntel"&&nav.maxTouchPoints>1)){
        const files=[new File([blob],fileName,{type:blob.type})];
        if(nav.canShare({files})){
          // Archive assembly is asynchronous. Obtain a fresh user gesture on iOS.
          const save=this.view.node("button","Sicherung in Dateien speichern","secondary");
          this.dialog.append(save);
          this.dialog.addEventListener("close",()=>save.remove(),{once:true});
          save.onclick=async()=>{
            try{await nav.share({files});save.remove();}
            catch(error){if(error.name!=="AbortError")this.onDownload(blob,fileName);}
          };
          return;
        }
      }
      this.onDownload(blob,fileName);
    }

    async delete(ids){
      if(ids.includes(this.current?.manifest.id))throw new Error("Die aktuell angezeigte Karte kann nicht gelöscht werden");
      const library=await this.storage();
      await library.delete(ids);
      return this.packages();
    }

    async display(manifest,automatic=false){
      const library=await this.storage();
      const release=await library.hold(manifest.id);
      try{
        const latest=(await library.list()).find(pkg=>pkg.id===manifest.id);
        if(!latest)throw new Error("Kartenpaket fehlt");
        await library.verify(latest);
        manifest=latest;
      }catch(error){
        release();
        throw error;
      }
      if(automatic&&(this.current||root.navigator.onLine)){release();return;}
      this.current?.release();
      this.current={manifest,library,release,automatic};
      this.lastStatus=null;
      this.onDisplay(this.current);
      if(!automatic)this.writeSelection(manifest.id);
      this.status();
    }

    clear(){
      this.current?.release();
      this.current=null;
      this.writeSelection(null);
    }

    async restore(){
      this.map.on("moveend zoomend",()=>this.status());
      root.addEventListener("offline",()=>this.fallback().catch(e=>this.onError(e.message)));
      root.addEventListener("online",()=>{
        if(this.current?.automatic)this.onError("Wieder online. Die ursprüngliche Karte kannst du unter Offline-Karten aktivieren.");
      });
      try{
        const id=this.readSelection();
        if(!id)return await this.fallback();
        const manifest=(await this.packages()).find(pkg=>pkg.id===id);
        if(!manifest)throw new Error("Die zuletzt gewählte Offline-Karte fehlt");
        await this.display(manifest);
        return true;
      }catch(error){
        this.onError(error.message);
        return false;
      }
    }
  }

  root.Pin2MapOfflineMapLibraryController=OfflineMapLibraryController;
})(typeof window!=="undefined"?window:globalThis);
