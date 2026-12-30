"use strict";

(function(root){
  class ProjectTagPicker{
    constructor({document:doc,getTags,getProject,create}){
      this.doc=doc;this.getTags=getTags;this.getProject=getProject;this.create=create;
      const make=(tag,attrs={})=>Object.assign(doc.createElement(tag),attrs);
      this.make=make;
      const round=root.Pin2MapObjectDialogCore.roundAction;
      this.panel=make("section",{className:"project-tag-picker hidden"});
      this.panel.setAttribute("role","dialog");
      this.panel.setAttribute("aria-label","Schlagwörter auswählen");
      this.search=make("input",{type:"search",placeholder:"Schlagwörter suchen"});
      this.search.setAttribute("aria-label","Schlagwörter suchen");
      this.search.addEventListener("input",()=>this.render());
      this.operator=make("select");
      this.operator.setAttribute("aria-label","Schlagwörter verknüpfen");
      for(const [value,textContent] of [["and","UND"],["or","ODER"]])
        this.operator.append(make("option",{value,textContent}));
      this.operator.addEventListener("change",()=>this.change());
      this.resetButton=make("button",{type:"button",textContent:"Auswahl zurücksetzen"});
      this.resetButton.addEventListener("click",()=>{this.selected.clear();this.change();});
      this.filterControls=make("div",{className:"project-tag-controls"});
      this.filterControls.append(this.operator,this.resetButton);
      this.chosen=make("div",{className:"project-tag-chosen"});
      this.list=make("div",{className:"project-tag-list"});
      this.list.setAttribute("role","group");
      this.list.setAttribute("aria-label","Verfügbare Schlagwörter");
      this.createButton=round(make("button",{type:"button"}),"plus","Schlagwort anlegen");
      this.createForm=make("form",{className:"project-tag-create hidden"});
      this.newTag=make("input",{type:"text",placeholder:"Name des Schlagworts",maxLength:120,required:true});
      this.newTag.setAttribute("aria-label","Name des neuen Schlagworts");
      const error=make("div",{className:"project-tag-error"});
      error.setAttribute("role","alert");
      this.createForm.append(this.newTag,round(make("button",{type:"submit"}),"check","Anlegen","confirm"),error);
      this.createButton.addEventListener("click",()=>{
        this.newTag.value=this.search.value.trim();
        error.textContent="";
        this.createForm.classList.remove("hidden");
        this.newTag.focus();
      });
      this.createForm.addEventListener("submit",event=>{
        event.preventDefault();
        try{
          const tag=this.create(this.newTag.value);
          this.selected.add(tag.id);
          this.search.value="";
          this.createForm.classList.add("hidden");
          this.change();
          this.createButton.focus();
        }catch(failure){error.textContent=failure.message;}
      });
      const done=this.done=make("button",{type:"button",className:"dialog-dismiss"});
      done.addEventListener("click",()=>{
        const session=this.session,ids=[...this.selected];
        this.close(true);
        if(session&&!session.live)session.onChange(ids);
      });
      const actions=make("footer",{className:"project-tag-controls"});
      actions.append(this.createButton,done);
      this.panel.append(this.search,this.filterControls,this.chosen,this.list,this.createForm,actions);
      this.dialog=make("dialog",{className:"project-tag-dialog"});
      this.dialog.setAttribute("aria-labelledby","projectTagDialogTitle");
      const header=make("header");
      const title=make("h2",{id:"projectTagDialogTitle",textContent:"Schlagwörter auswählen"});
      this.dismiss=round(make("button",{type:"button"}),"x","Schließen");
      this.dismiss.setAttribute("autofocus","");
      this.dismiss.addEventListener("click",()=>this.close(true));
      header.append(title,this.dismiss);
      this.dialog.append(header);
      this.dialog.addEventListener("cancel",event=>{event.preventDefault();this.close(true);});
      doc.body.append(this.dialog);
      this.panel.addEventListener("pointerdown",event=>event.stopPropagation());
      doc.body.append(this.panel);
      doc.addEventListener("pointerdown",event=>{
        if(this.session?.live&&!this.session.trigger.contains(event.target)&&!this.panel.contains(event.target))this.close();
      });
      doc.addEventListener("keydown",event=>{
        if(!this.session||event.key!=="Escape")return;
        event.preventDefault();event.stopImmediatePropagation();
        this.close(true);
      },true);
      const position=()=>this.position();
      doc.defaultView?.addEventListener("resize",position);
      doc.defaultView?.visualViewport?.addEventListener("resize",position);
      doc.defaultView?.visualViewport?.addEventListener("scroll",position);
    }

    button(id,onOpen){
      const trigger=this.make("button",{type:"button",id,className:"project-tag-trigger"});
      trigger.setAttribute("aria-haspopup","dialog");
      trigger.setAttribute("aria-expanded","false");
      const title=this.make("span",{className:"project-tag-title",textContent:"Schlagwörter"});
      const summary=this.make("span",{className:"project-tag-summary"});
      trigger.append(title,summary,this.make("span",{className:"project-tag-arrow",textContent:"▾"}));
      trigger.addEventListener("click",()=>onOpen(trigger));
      return trigger;
    }

    mountSearchRow(panel,trigger){
      const row=this.make("div",{className:"object-search-tag-row"});
      row.append(trigger);
      panel.append(row);
    }

    summary(trigger,ids){
      const names=this.getTags(this.getProject()).filter(tag=>ids?.includes(tag.id)).map(tag=>tag.name);
      const summary=trigger.querySelector(".project-tag-summary");
      const live=trigger.id==="searchTagField";
      trigger.classList.toggle("project-tag-object",!live);
      if(live){
        summary.replaceChildren(...names.slice(0,2).map(name=>this.make("span",{className:"project-tag-chip used",textContent:name})));
        if(!names.length)summary.textContent="Auswählen";
        trigger.dataset.more=names.length>2?"+"+(names.length-2):"";
      }else{
        summary.replaceChildren(...names.map(name=>this.make("span",{className:"project-tag-chip used",textContent:name})));
        if(!names.length)summary.textContent="Auswählen";
        trigger.setAttribute("aria-label",names.length?"Schlagwörter: "+names.join(", "):"Schlagwörter auswählen");
      }
    }

    show({trigger,owner,ids=[],operator="and",live=false,onChange}){
      if(this.session?.trigger===trigger){this.close(true);return;}
      this.close();
      this.session={trigger,owner,live,onChange};
      this.selected=new Set(ids);
      this.operator.value=operator;
      this.search.value="";
      trigger.setAttribute("aria-expanded","true");
      this.filterControls.classList.toggle("hidden",!live);
      this.createButton.classList.toggle("hidden",live);
      this.chosen.classList.toggle("hidden",!live);
      this.createForm.classList.add("hidden");
      this.done.className=live?"dialog-dismiss dialog-confirm":"dialog-dismiss";
      if(live)this.done.textContent="Fertig";
      else root.Pin2MapObjectDialogCore.roundAction(this.done,"check","Fertig","confirm");
      if(!live){
        this.panel.removeAttribute("role");
        this.dialog.append(this.panel);
        this.panel.removeAttribute("style");
      }else{
        this.panel.setAttribute("role","dialog");
        this.doc.body.append(this.panel);
      }
      this.panel.classList.remove("hidden");
      this.render();
      if(live)this.position();
      else this.dialog.showModal();
    }

    render(){
      const project=this.getProject();
      const createRow=tag=>{
        const row=this.make("label",{className:"project-tag-row"});
        const input=this.make("input",{type:"checkbox",checked:this.selected.has(tag.id)});
        input.addEventListener("change",()=>{
          if(input.checked)this.selected.add(tag.id);
          else this.selected.delete(tag.id);
          this.change(false);
        });
        row.append(input,this.doc.createTextNode(tag.name));
        return row;
      };
      const createChip=tag=>{
        const chip=this.make("button",{type:"button",className:"project-tag-chip",textContent:tag.name});
        chip.setAttribute("aria-pressed",String(this.selected.has(tag.id)));
        chip.addEventListener("click",()=>{
          if(this.selected.has(tag.id))this.selected.delete(tag.id);
          else this.selected.add(tag.id);
          chip.setAttribute("aria-pressed",String(this.selected.has(tag.id)));
        });
        return chip;
      };
      this.list.classList.toggle("project-tag-chips",!this.session.live);
      this.list.replaceChildren(...this.getTags(project,this.search.value).map(this.session.live?createRow:createChip));
      this.renderChosen(project);

    }

    renderChosen(project){
      if(!this.session.live)return;
      this.chosen.replaceChildren(...this.getTags(project).filter(tag=>this.selected.has(tag.id)).map(tag=>{
        const button=this.make("button",{type:"button",className:"project-tag-chip",textContent:tag.name+" ×"});
        button.setAttribute("aria-label",tag.name+" entfernen");
        button.setAttribute("aria-pressed","true");
        button.addEventListener("click",()=>{this.selected.delete(tag.id);this.change();});
        return button;
      }));
    }

    change(rebuild=true){
      if(rebuild)this.render();
      else this.renderChosen(this.getProject());
      if(this.session.live)this.session.onChange([...this.selected],this.operator.value);
    }

    position(){
      if(!this.session?.live)return;
      const {trigger,owner}=this.session;
      if(!trigger.getClientRects().length){this.close();return;}
      const rect=owner.getBoundingClientRect(),anchor=trigger.getBoundingClientRect();
      const win=this.doc.defaultView,vv=win.visualViewport;
      const viewTop=vv?.offsetTop||0,viewLeft=vv?.offsetLeft||0;
      const viewBottom=viewTop+(vv?.height||win.innerHeight)-8;
      const viewRight=viewLeft+(vv?.width||win.innerWidth)-8;
      const width=Math.min(rect.width,viewRight-viewLeft-8);
      const bottom=viewBottom;
      let top=Math.max(viewTop+8,anchor.bottom+5);
      if(bottom-top<180)top=Math.max(viewTop+8,bottom-220);
      Object.assign(this.panel.style,{
        left:Math.max(viewLeft+8,Math.min(rect.left,viewRight-width))+"px",
        top:top+"px",width:width+"px",maxHeight:Math.max(80,bottom-top)+"px"
      });
    }

    close(focus=false){
      if(!this.session)return;
      const {trigger}=this.session;
      this.session=null;
      trigger.setAttribute("aria-expanded","false");
      this.panel.classList.add("hidden");
      if(this.dialog.open)this.dialog.close();
      if(focus&&trigger.getClientRects().length)trigger.focus({preventScroll:true});
    }
  }
  root.Pin2MapProjectTagPicker=ProjectTagPicker;
  if(typeof module!=="undefined"&&module.exports)module.exports=ProjectTagPicker;
})(typeof window!=="undefined"?window:globalThis);
