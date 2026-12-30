"use strict";

(function(root){
  class ProjectTagSettings{
    constructor({document:doc,getElement,read,mutate,onError,onShow,hasName,icons,getProject}){
      Object.assign(this,{doc,el:getElement,read,mutate,onError,onShow,hasName,icons,getProject});
    }
    bind(){
      this.el("projectTagSearch").addEventListener("input",()=>this.render());
      this.el("projectTagCreate").addEventListener("click",()=>this.edit());
    }
    element(tag,text){
      const node=this.doc.createElement(tag);
      if(text)node.textContent=text;
      return node;
    }
    button(label,action,icon,iconOnly=false){
      const button=this.element("button");button.type="button";
      if(icon)button.append(this.icons.svg(icon,this.doc));
      if(iconOnly)button.setAttribute("aria-label",label);
      else button.append(label);
      button.addEventListener("click",action);
      return button;
    }
    change(action,value,target){
      try{
        const result=this.mutate(action,value,target);
        this.render(result?.id||target||(action==="rename"?value:null));
        return true;
      }catch(error){
        const dialog=this.el("projectTagAction");
        if(dialog.open){
          const feedback=dialog.querySelector("[role=alert]")||this.element("p");
          feedback.setAttribute("role","alert");
          feedback.textContent=error.message;
          if(!feedback.isConnected)dialog.append(feedback);
        }else this.onError(error.message);
        return false;
      }
    }
    chip(tag,action,pressed){
      const chip=this.button("",action);
      chip.className="project-tag-chip";
      chip.classList.toggle("used",tag.count>0);
      const name=this.element("span",tag.name);
      name.className="project-tag-chip-name";
      const count=this.element("span","("+tag.count+")");
      count.className="project-tag-chip-count";
      chip.append(name,count);
      chip.setAttribute("aria-label",tag.name+" · "+tag.count+" Objekte");
      chip.dataset.tagId=tag.id;
      if(pressed!==undefined)chip.setAttribute("aria-pressed",String(pressed));
      return chip;
    }
    render(focusId){
      const search=this.el("projectTagSearch");
      const list=this.el("projectTagSettingsList"),tags=this.read(search.value);
      this.el("projectTagCreate").disabled=this.hasName(search.value);
      const chips=tags.map(tag=>this.chip(tag,()=>this.edit(tag)));
      list.replaceChildren(...(chips.length?chips:[this.element("p",search.value.trim()?
        "Keine passenden Schlagwörter.":"Bisher keine Tags.")]));
      chips.find(chip=>chip.dataset.tagId===focusId)?.scrollIntoView({block:"nearest"});
    }
    present(title){
      const dialog=this.el("projectTagAction");
      const heading=this.element("h2",title);heading.id="projectTagActionTitle";
      heading.tabIndex=-1;heading.setAttribute("autofocus","");
      const header=this.element("header");
      const close=this.button("Schließen",()=>dialog.close(),"x",true);
      close.className="close";
      header.append(heading,close);
      dialog.replaceChildren(header);
      if(!dialog.open)dialog.showModal();
      heading.focus({preventScroll:true});
      return dialog;
    }
    confirmButton(label,action){
      const button=this.button(label,action,"check",true);
      button.className="project-tag-confirm";
      return button;
    }
    edit(tag){
      const search=this.el("projectTagSearch"),dialog=this.present(tag?"Schlagwort":"Schlagwort anlegen");
      const input=this.element("input");
      input.maxLength=120;input.value=tag?.name??search.value;
      input.setAttribute("aria-label","Name des Schlagworts");
      input.addEventListener("click",()=>input.select(),{once:true});
      const name=this.element("label");
      name.className="focus-field";
      name.append(input,this.icons.svg("pencil-line",this.doc));
      const form=this.element("form");
      const confirm=this.confirmButton("Speichern",()=>form.requestSubmit());
      const validate=()=>{confirm.disabled=!input.value.trim()||
        input.value===tag?.name||this.hasName(input.value,tag?.id);};
      input.addEventListener("input",validate);validate();
      form.addEventListener("submit",event=>{
        event.preventDefault();
        if(confirm.disabled)return;
        const filter=search.value;
        if(!tag)search.value="";
        if(this.change(tag?"rename":"create",tag?.id??input.value,tag?input.value:undefined))dialog.close();
        else search.value=filter;
      });
      form.append(name,confirm);
      if(tag){
        const header=dialog.querySelector("header");
        header.querySelector("h2").classList.add("sr-only");
        header.insertBefore(form,header.querySelector(".close"));
      }else dialog.append(form);
      if(!tag){input.focus({preventScroll:true});input.select();return;}
      if(tag.count)dialog.append(this.button(tag.count+" Objekte anzeigen",()=>{
        dialog.close();this.onShow(tag.id);
      },"map"));
      dialog.append(this.button("Zusammenführen",()=>this.merge(tag),"squares-unite"));
      const unused=this.read().filter(item=>!item.count);
      dialog.append(this.removeButton(!tag.count&&unused.length>1?'Nur „'+tag.name+'“ löschen':"Löschen",()=>{
        const latest=this.read().find(item=>item.id===tag.id);
        if(!latest)return;
        if(latest.count)this.confirmDelete('„'+tag.name+'“ von '+latest.count+' Objekten entfernen?',()=>[tag.id]);
        else if(this.change("remove",[latest.id])){
          dialog.close();
          this.offerUndo(latest);
        }
      }));
      if(!tag.count&&unused.length>1)
        dialog.append(this.removeButton("Alle "+unused.length+" ungenutzten löschen",()=>this.confirmDelete(
          unused.length+" ungenutzte Schlagwörter löschen?",()=>{
            const ids=new Set(unused.map(item=>item.id));
            return this.read().filter(item=>!item.count&&ids.has(item.id)).map(item=>item.id);
          })));
    }
    offerUndo(tag){
      const project=this.getProject();
      const notice=this.el("projectTagUndo");
      const clear=()=>{notice.replaceChildren();notice.classList.add("hidden");};
      this.doc.defaultView.clearTimeout(this.undoTimer);
      const undo=this.button("Rückgängig",()=>{
        this.doc.defaultView.clearTimeout(this.undoTimer);
        clear();
        if(this.getProject()===project)this.change("restore",tag);
      },"undo-2");
      notice.replaceChildren(this.element("span","„"+tag.name+"“ gelöscht."),undo);
      notice.classList.remove("hidden");
      this.undoTimer=this.doc.defaultView.setTimeout(clear,15000);
    }
    removeButton(label,action){
      const button=this.button(label,action,"trash");
      button.className="project-tag-delete";
      return button;
    }
    confirmDelete(message,ids){
      const dialog=this.present("Schlagwörter löschen");
      dialog.append(this.element("p",message),this.confirmButton("Löschen bestätigen",()=>{
        if(this.change("remove",ids()))dialog.close();
      }));
    }
    merge(tag){
      const dialog=this.present('Zusammenführen mit „'+tag.name+'“');
      const search=this.element("input"),list=this.element("div"),selected=new Set();
      search.type="search";search.placeholder="Schlagwörter suchen";
      search.setAttribute("aria-label","Quell-Schlagwörter suchen");
      search.className="settings-field";
      list.className="project-tag-chips project-tag-merge-list";
      const confirm=this.button("Zusammenführen",()=>{
        if(selected.size&&this.change("merge",[...selected],tag.id))dialog.close();
      },"check");
      confirm.className="project-tag-merge-confirm";
      confirm.disabled=true;
      const render=()=>list.replaceChildren(...this.read(search.value).filter(item=>item.id!==tag.id).map(item=>{
        const chip=this.chip(item,()=>{
          if(!selected.delete(item.id))selected.add(item.id);
          chip.setAttribute("aria-pressed",String(selected.has(item.id)));
          confirm.disabled=selected.size===0;
        },selected.has(item.id));
        return chip;
      }));
      search.addEventListener("input",render);render();
      dialog.append(search,list,confirm);
    }
  }
  root.Pin2MapProjectTagSettings=ProjectTagSettings;
  if(typeof module!=="undefined"&&module.exports)module.exports=ProjectTagSettings;
})(typeof window!=="undefined"?window:globalThis);
