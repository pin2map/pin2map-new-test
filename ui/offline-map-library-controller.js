"use strict";

(function(root){
  class OfflineMapLibraryController {
    constructor({dialog,launchers,onBeforeOpen,onDisplay,onRestore,onDownload,onError,readSelection,writeSelection}){
      Object.assign(this,{dialog,onDisplay,onRestore,onDownload,onError,readSelection,writeSelection});
      this.view=new root.Pin2MapOfflineMapLibraryView({
        dialog,inventory:root.Pin2MapOfflineMapInventory,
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
      this.onDownload(blob,filename+".p2mmap");
    }

    async delete(ids){
      if(ids.includes(this.current?.manifest.id))throw new Error("Die aktuell angezeigte Karte kann nicht gelöscht werden");
      const library=await this.storage();
      await library.delete(ids);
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
      this.onDisplay(this.current);
      this.writeSelection(manifest.id);
    }

    clear(){
      this.current?.release();
      this.current=null;
      this.writeSelection(null);
    }

    async restore(){
      try{
        const id=this.readSelection();
        if(!id)return false;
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
