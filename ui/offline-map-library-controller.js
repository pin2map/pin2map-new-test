"use strict";

(function(root){
  class OfflineMapLibraryController {
    constructor({map,gridButton,storage,getStyle,getSources,dialog,launchers,onBeforeOpen,onDisplay,onRestore,onDownload,onError,readSelection,writeSelection}){
      Object.assign(this,{map,getSources,dialog,onDisplay,onRestore,onDownload,onError,readSelection,writeSelection});
      // Also guard the reverse mix: previous app.js calling this controller.
      if(!gridButton||!storage||!root.Pin2MapOfflineMapManager||!root.Pin2MapOfflineGridView||
        !root.Pin2MapOfflineMapGrid||!root.Pin2MapOfflineMapConnection||!root.Pin2MapOfflineMapQueue){
        const update=()=>onError("Für Offline-Karten bitte „Neueste Version laden“ wählen.");
        for(const button of [...launchers,gridButton])button?.addEventListener("click",update);
        return;
      }
      this.view=new root.Pin2MapOfflineMapLibraryView({
        dialog,inventory:root.Pin2MapOfflineMapInventory,
        onPrepare:pkg=>this.prepare(pkg),
        onImport:file=>this.import(file),
        onExport:packages=>this.export(packages),
        onDelete:(ids,bytes)=>this.delete(ids,bytes),
        onRename:async(id,name)=>{
          const library=await this.storage();
          await library.rename(id,name);
          return this.packages();
        },
        onShow:async manifest=>{
          if(manifest.origin==="licensed-fixture")await this.display(manifest);
          if(manifest.corners)this.focus(manifest);
          this.dialog.close();
          if(manifest.origin==="openfreemap-public")await this.manager.open();
        },
        onRestore:()=>{
          this.clear();
          this.onRestore();
          this.dialog.close();
        }
      });
      this.manager=new root.Pin2MapOfflineMapManager(this,storage,getStyle,onBeforeOpen);
      gridButton?.addEventListener("click",()=>this.manager.open());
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

    async service(grant){
      return new root.Pin2MapOfflineMapService(await this.storage(),undefined,
        ()=>this.manager.connection.policy(grant)==="allow");
    }

    async prepare(pkg){
      const pending=await (await this.storage()).pending("state");
      root.Pin2MapOfflineMapPreparation(this,await this.service(),this.getSources(),pkg,pending);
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
      this.manager.route.hidden=this.getSources().length<2;
      void this.manager.initialize().then(()=>{if(!this.manager.queue.active)return this.manager.queue.restore();})
        .catch(e=>this.onError(e.message));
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

    async delete(ids,freeable){
      if(ids.includes(this.current?.manifest.id))throw new Error("Die aktuell angezeigte Karte kann nicht gelöscht werden");
      const library=await this.storage();
      const released=await this.map.releaseOfflineDisplay(ids);
      try{await library.delete(ids,freeable);}
      finally{if(released)this.onRestore();}
      return this.packages();
    }

    async display(manifest){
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
      this.current?.release();
      this.current={manifest,library,release};
      this.lastStatus=null;
      this.onDisplay(this.current);
      this.writeSelection(manifest.id);
    }

    clear(){
      this.current?.release();
      this.current=null;
      this.writeSelection(null);
    }

    async restore(){
      if(!this.manager)return false;
      try{
        const id=this.readSelection();
        if(!id)return false;
        const manifest=(await this.packages()).find(pkg=>pkg.id===id);
        // Only explicitly imported stand-alone maps remain separate from OFM.
        if(manifest?.origin!=="licensed-fixture")return false;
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
