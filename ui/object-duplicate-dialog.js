"use strict";

(function(root){
  class ObjectDuplicateDialog{
    constructor({dialog,select}){
      this.dialog=dialog;
      this.select=select;
    }
    choose(matches,getLayer){
      if(this.dialog.open)return Promise.resolve(null);
      const doc=this.dialog.ownerDocument;
      this.select.replaceChildren();
      for(const [index,{object,meters}] of matches.entries()){
        const option=doc.createElement("option");
        option.value=String(index);
        const distance=Number.isFinite(meters)?" · "+new Intl.NumberFormat("de-DE",{
          maximumFractionDigits:1
        }).format(meters)+" m":"";
        option.textContent=(object.name||"Unbenannt")+" · "+getLayer(object.layerId).name+distance;
        this.select.append(option);
      }
      this.dialog.returnValue="";
      return new Promise(resolve=>{
        this.dialog.addEventListener("close",()=>{
          const choice=this.dialog.returnValue;
          resolve(choice==="existing"?matches[Number(this.select.value)]:choice==="new"?"new":null);
        },{once:true});
        this.dialog.showModal();
      });
    }
    close(){if(this.dialog.open)this.dialog.close();}
  }
  root.Pin2MapObjectDuplicateDialog=ObjectDuplicateDialog;
  if(typeof module!=="undefined"&&module.exports)module.exports=ObjectDuplicateDialog;
})(typeof window!=="undefined"?window:globalThis);
