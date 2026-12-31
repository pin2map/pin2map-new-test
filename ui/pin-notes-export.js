"use strict";
(function(root){
  const images=root.Pin2MapNoteImageSlots||(typeof require==="function"?require("../domain/note-image-slots.js"):null);
  const dateFormat=new Intl.DateTimeFormat("de-DE",{day:"2-digit",month:"2-digit",year:"numeric"});
  const timeFormat=new Intl.DateTimeFormat("de-DE",{hour:"2-digit",minute:"2-digit"});
  function formatCreatedAt(value){
    const date=new Date(value||"");
    return Number.isNaN(date.getTime())?"":dateFormat.format(date)+" • "+timeFormat.format(date);
  }
  class PinNotesExport{
    constructor({document,getElement,icons,updateNote,getProject,onOpenObject,onReturn,writeClipboard,download,getObsidian,openObsidian,fixedSurface=false}){
      Object.assign(this,{document,getElement,updateNote,getProject,onOpenObject,onReturn,writeClipboard,download,getObsidian,openObsidian});
      this.dialog=getElement("pinNotesExport");
      if(fixedSurface){
        // Use the ordinary document layer like the iPad pin-note editor.
        // The native modal top layer takes and restores focus automatically.
        this.fixedSurface=getElement("app");
        this.dialog.classList.add("notes-fixed-surface");
        this.dialog.setAttribute("aria-modal","true");
        this.dialog.querySelector("[autofocus]")?.removeAttribute("autofocus");
        document.body.append(this.dialog);
        document.addEventListener("keydown",event=>{
          if(this.dialog.open&&event.key==="Escape"){event.preventDefault();this.finish();}
        });
      }
      this.list=getElement("pinNotesExportList");
      this.feedback=getElement("pinNotesExportFeedback");
      this.returnAction=getElement("notesMapReturn");
      getElement("notesMapReturnButton").onclick=()=>this.resume();
      this.emptyToggle=getElement("pinNotesExportHideEmpty");
      this.emptyToggle.onclick=()=>{
        this.hideEmpty=!this.hideEmpty;
        this.updateEmptyFilter();
        this.fitFields?.();
      };
      this.window=document.defaultView;
      this.touchLayout=this.window.matchMedia("(pointer:coarse),(max-width:700px)");
      this.viewport=root.Pin2MapDialogViewport?.for(document);
      for(const [id,icon] of [["pinNotesExportCopy","clipboard-list"],["pinNotesExportSave","file-text"]])
        getElement(id).prepend(icons.svg(icon,document));
      this.dialog.addEventListener("cancel",event=>{event.preventDefault();this.finish();});
      if(!document.defaultView.CSS.supports("field-sizing","content")){
        const fit=field=>{field.style.height="auto";field.style.height=(field.scrollHeight+field.offsetHeight-field.clientHeight)+"px";};
        this.list.addEventListener("input",event=>fit(event.target));
        let width;
        this.fitFields=()=>{for(const [field,{form}] of this.rows)if(!form.hidden)fit(field);};
        const resize=new document.defaultView.ResizeObserver(([entry])=>{
          if(!this.dialog.open||entry.contentRect.width===width)return;
          width=entry.contentRect.width;
          this.fitFields();
        });
        resize.observe(this.list);
      }
      this.list.addEventListener("pointerdown",event=>{
        if(!this.rows?.has(event.target))return;
        this.editPoint={field:event.target,y:event.clientY-event.target.getBoundingClientRect().top};
      });
      this.list.addEventListener("focusin",()=>this.layout());
      this.list.addEventListener("focusout",event=>this.commit(event.target));
      getElement("pinNotesExportCopy").onclick=()=>void this.copy();
      getElement("pinNotesExportSave").onclick=()=>{this.commitActive();this.download(this.text(),this.name);};
      getElement("pinNotesExportObsidian").onclick=()=>void this.send();
      getElement("pinNotesExportDone").onclick=()=>this.finish();
    }
    layout(bounds=this.viewport?.bounds()){
      if(!this.dialog.open||!bounds)return;
      const {pageTop,pageLeft,top,left,height,width,reduced}=bounds;
      const touch=Boolean(this.fixedSurface)||this.touchLayout.matches;
      const field=this.document.activeElement;
      const editing=this.rows?.has(field);
      const keyboard=touch&&reduced;
      this.dialog.classList.toggle("notes-keyboard-visible",keyboard);
      for(const [key,value] of Object.entries({top:touch?top:pageTop,left:touch?left:pageLeft,height,width}))
        this.dialog.style.setProperty("--notes-view-"+key,(value||0)+"px");
      if(!touch||!editing)return;
      this.window.cancelAnimationFrame(this.editFrame);
      this.editFrame=this.window.requestAnimationFrame(()=>{
        if(!this.dialog.open||this.document.activeElement!==field)return;
        const bounds=this.list.getBoundingClientRect(),box=field.getBoundingClientRect(),padding=8;
        if(box.height<=bounds.height-padding*2){
          if(box.top<bounds.top+padding)this.list.scrollTop+=box.top-bounds.top-padding;
          else if(box.bottom>bounds.bottom-padding)this.list.scrollTop+=box.bottom-bounds.bottom+padding;
        }else{
          const y=box.top+(this.editPoint?.field===field?this.editPoint.y:0);
          if(y<bounds.top+padding||y>bounds.bottom-padding)
            this.list.scrollTop+=y-(bounds.top+bounds.height/2);
        }
      });
    }
    cancelVisit(){
      this.excursion=null;
      this.returnAction.classList.add("hidden");
    }
    open(project,{name,visible=false,layerId=null,hideEmpty=false,scrollTop=0,focusId=null}){
      if(this.excursion)this.onReturn();
      this.cancelVisit();
      this.name=name;
      this.visible=visible;this.layerId=layerId;
      this.feedback.textContent="";
      this.hideEmpty=hideEmpty;
      this.rows=new Map();
      const date=pin=>Date.parse(pin.createdAt)||0;
      const fragment=this.document.createDocumentFragment();
      const entries=[
        ...project.pins.map(item=>({item,type:"pin"})),
        ...(project.areas||[]).map(item=>({item,type:"area"})),
        ...(project.rivers||[]).map(item=>({item,type:"river"}))
      ].sort((a,b)=>date(a.item)-date(b.item));
      let focus;
      for(const {item,type} of entries){
        const form=this.document.createElement("form");
        const heading=this.document.createElement("h4");
        const coords=this.document.createElement("div");
        const created=this.document.createElement("div");
        const field=this.document.createElement("textarea");
        const name=this.document.createElement("button");
        name.type="button";
        name.className="notes-object-link";
        name.textContent=item.name||"Objekt";
        name.onclick=()=>this.visit(type,item.id);
        heading.append(name);
        if(item.id===focusId)focus=name;
        coords.textContent=type==="pin"?item.lat+", "+item.lng:"";
        created.textContent=formatCreatedAt(item.createdAt);
        field.value=item.note||"";
        field.rows=1;
        field.setAttribute("aria-label","Notiz zu "+heading.textContent);
        form.append(heading);
        for(const line of [coords,created])if(line.textContent)form.append(line);
        form.append(field);
        form.addEventListener("submit",event=>event.preventDefault());
        fragment.append(form);
        this.rows.set(field,{
          id:item.id,type,form,heading:heading.textContent,coords:coords.textContent,
          created:created.textContent,note:field.value,noteImages:item.noteImages
        });
      }
      this.list.replaceChildren(fragment);
      this.updateEmptyFilter();
      if(this.fixedSurface){
        this.document.activeElement?.blur();
        this.previousInert=this.fixedSurface.inert;
        this.fixedSurface.inert=true;
        this.dialog.setAttribute("open","");
      }else this.dialog.showModal();
      this.finishViewport?.();
      this.finishViewport=this.viewport?.watch(bounds=>this.layout(bounds));
      this.fitFields?.();
      if(!this.fixedSurface)focus?.focus({preventScroll:true});
      this.list.scrollTop=scrollTop;
    }
    visit(type,id){
      this.commitActive();
      this.excursion={type,id,scrollTop:this.list.scrollTop};
      this.closeSurface();
      if(this.onOpenObject(type,id))return;
      this.resume();
      this.feedback.textContent="Das Objekt ist auf der Karte nicht mehr verfügbar.";
    }
    resume(){
      if(!this.excursion)return;
      const {id,scrollTop}=this.excursion;
      this.excursion=null;
      this.returnAction.classList.add("hidden");
      this.onReturn();
      this.open(this.getProject(this.visible,this.layerId),{name:this.name,visible:this.visible,layerId:this.layerId,hideEmpty:this.hideEmpty,scrollTop,focusId:id});
    }
    positionReturn(anchor,rect){
      if(!this.excursion||!anchor)return;
      this.returnAction.classList.remove("hidden");
      root.Pin2MapObjectDialogCore.positionBelowAnchor(this.returnAction,anchor,rect);
    }
    updateEmptyFilter(){
      this.emptyToggle.textContent=this.hideEmpty?"Leere einblenden":"Leere ausblenden";
      this.emptyToggle.setAttribute("aria-pressed",String(this.hideEmpty));
      for(const [field,row] of this.rows)row.form.hidden=this.hideEmpty&&!field.value.trim()&&!images?.occupied(row);
    }
    commit(field){
      const row=this.rows?.get(field);
      if(!row||field.value===row.note.replace(/\r\n?/g,"\n"))return;
      this.updateNote(row.type,row.id,field.value);
      row.note=field.value;
      row.form.hidden=this.hideEmpty&&!row.note.trim()&&!images?.occupied(row);
    }
    commitActive(){this.commit(this.document.activeElement);}
    text(markdown=false){
      const blocks=[];
      for(const {form,heading,coords,created,note,noteImages} of this.rows.values()){
        if(form.hidden)continue;
        const title=markdown?"---\n#### "+heading:heading;
        const header=[title,coords,created].filter(Boolean).join("\n");
        if(markdown){
          const lines=note?note.split(/\r\n?|\n/).length:0;
          blocks.push(header+"\n<!-- pin2map-note-lines:"+lines+" -->"+(lines?"\n"+note:"")+(images?.trailer({noteImages})||""));
        }else blocks.push(header+(note.trim()?"\n"+note:""));
      }
      const content=blocks.join("\n\n");
      return markdown&&content?"\n"+content+"\n\n":content;
    }
    closeSurface(){
      this.finishViewport?.();this.finishViewport=null;
      this.window.cancelAnimationFrame(this.editFrame);
      if(!this.fixedSurface){this.dialog.close();return;}
      const active=this.document.activeElement;
      if(this.dialog.contains(active))active.blur();
      this.dialog.removeAttribute("open");
      this.fixedSurface.inert=this.previousInert;
    }
    finish(){
      this.commitActive();
      this.closeSurface();
      this.rows.clear();
      this.list.replaceChildren();
    }
    async copy(){
      this.commitActive();
      try{
        await this.writeClipboard(this.text());
        this.feedback.textContent="Notizen kopiert.";
      }catch{this.feedback.textContent="Kopieren fehlgeschlagen. Die Notizen können als Textdatei gespeichert werden.";}
    }
    async send(){
      this.commitActive();
      const {vault,folder}=this.getObsidian();
      if(!vault){
        this.feedback.textContent="Bitte zuerst unter Eigenschaften → Obsidian einen Vault eintragen.";
        return;
      }
      const filename=this.name.replace(/\.txt$/i,"")+".md";
      const file=[folder.replace(/^\/+|\/+$/g,""),filename].filter(Boolean).join("/");
      const content=this.text(true);
      const params=new URLSearchParams({vault,file,content});
      const uri=()=>"obsidian://new?"+params.toString().replace(/\+/g,"%20");
      if(uri().length<=2000){
        this.openObsidian(uri());
        return;
      }
      // Long exports use Obsidian's clipboard URI in the same button action.
      try{
        const rows=this.rows;
        await this.writeClipboard(content);
        if(!this.dialog.open||this.rows!==rows)return;
        params.delete("content");
        params.set("clipboard","true");
        this.openObsidian(uri());
      }catch{
        this.feedback.textContent="Die Notizen konnten für Obsidian nicht kopiert werden. Speichern erstellt eine Textdatei.";
      }
    }
  }
  root.Pin2MapPinNotesExport=PinNotesExport;
})(window);
