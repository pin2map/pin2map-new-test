"use strict";

(function(root){
  class ProjectTagSettings{
    constructor({document:doc,getElement,read,mutate,onError}){
      this.doc=doc;this.el=getElement;this.read=read;this.mutate=mutate;this.onError=onError;
      this.selected=new Set();
    }
    bind(){
      this.el("projectTagSearch").addEventListener("input",()=>this.render());
      this.el("projectTagAdd").addEventListener("submit",event=>{
        event.preventDefault();
        const field=this.el("projectTagNew");
        if(this.change("create",field.value))field.value="";
      });
      this.el("projectTagMerge").addEventListener("submit",event=>{
        event.preventDefault();
        const target=this.el("projectTagMergeTarget").value;
        if(target&&this.selected.size>1&&this.change("merge",[...this.selected],target)){
          this.selected.clear();this.render();
        }
      });
    }
    change(action,...values){
      try{this.mutate(action,...values);this.render();return true;}
      catch(error){this.onError(error.message);return false;}
    }
    render(){
      const query=this.el("projectTagSearch").value;
      const all=this.read();
      const current=new Set(all.map(tag=>tag.id));
      for(const id of this.selected)if(!current.has(id))this.selected.delete(id);
      const list=this.el("projectTagSettingsList");
      list.replaceChildren(...this.read(query).map(tag=>{
        const row=this.doc.createElement("form");
        row.className="project-tag-settings-row";
        const selected=this.doc.createElement("input");
        selected.type="checkbox";selected.checked=this.selected.has(tag.id);
        selected.setAttribute("aria-label",tag.name+" zum Zusammenführen wählen");
        selected.addEventListener("change",()=>{
          if(selected.checked)this.selected.add(tag.id);
          else this.selected.delete(tag.id);
          this.renderMerge(all);
        });
        const name=this.doc.createElement("input");name.value=tag.name;name.maxLength=120;
        name.setAttribute("aria-label","Schlagwort "+tag.name+" umbenennen");
        const count=this.doc.createElement("span");count.textContent=String(tag.count);
        count.setAttribute("aria-label",tag.count+" zugeordnete Objekte");
        const save=this.doc.createElement("button");save.type="submit";save.textContent="Speichern";
        save.setAttribute("aria-label","Neuen Namen für "+tag.name+" speichern");
        const changed=()=>name.value.trim()!==tag.name&&name.value.trim()!=="";
        save.disabled=true;
        name.addEventListener("input",()=>{save.disabled=!changed();});
        row.addEventListener("submit",event=>{event.preventDefault();if(changed())this.change("rename",tag.id,name.value);});
        const remove=this.doc.createElement("button");remove.type="button";remove.textContent="Löschen";
        remove.setAttribute("aria-label",tag.name+" löschen");
        remove.addEventListener("click",()=>this.change("remove",[tag.id]));
        row.append(selected,name,count,save,remove);
        return row;
      }));
      this.renderMerge(all);
    }
    renderMerge(all){
      const target=this.el("projectTagMergeTarget"),previous=target.value;
      target.replaceChildren(...all.filter(tag=>this.selected.has(tag.id)).map(tag=>{
        const option=this.doc.createElement("option");option.value=tag.id;option.textContent=tag.name;
        return option;
      }));
      if(this.selected.has(previous))target.value=previous;
      this.el("projectTagMerge").classList.toggle("hidden",this.selected.size<2);
    }
  }
  root.Pin2MapProjectTagSettings=ProjectTagSettings;
  if(typeof module!=="undefined"&&module.exports)module.exports=ProjectTagSettings;
})(typeof window!=="undefined"?window:globalThis);
