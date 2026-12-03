"use strict";
(function(root){
  const dateFormat=new Intl.DateTimeFormat("de-DE",{day:"2-digit",month:"2-digit",year:"numeric"});
  const timeFormat=new Intl.DateTimeFormat("de-DE",{hour:"2-digit",minute:"2-digit"});
  function formatCreatedAt(value){
    const date=new Date(value||"");
    return Number.isNaN(date.getTime())?"":dateFormat.format(date)+" • "+timeFormat.format(date);
  }
  class PinNotesExport{
    constructor({document,getElement,icons,updateNote,writeClipboard,download,getObsidian,openObsidian}){
      Object.assign(this,{document,getElement,updateNote,writeClipboard,download,getObsidian,openObsidian});
      this.dialog=getElement("pinNotesExport");
      this.list=getElement("pinNotesExportList");
      this.feedback=getElement("pinNotesExportFeedback");
      this.emptyToggle=getElement("pinNotesExportHideEmpty");
      this.emptyToggle.onclick=()=>{
        this.hideEmpty=!this.hideEmpty;
        this.updateEmptyFilter();
        this.fitFields?.();
      };
      this.viewport=document.defaultView.visualViewport;
      const resize=()=>this.layout();
      this.viewport?.addEventListener("resize",resize);
      this.viewport?.addEventListener("scroll",resize);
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
      this.list.addEventListener("focusout",event=>this.commit(event.target));
      getElement("pinNotesExportCopy").onclick=()=>void this.copy();
      getElement("pinNotesExportSave").onclick=()=>{this.commitActive();this.download(this.text(),this.name);};
      getElement("pinNotesExportObsidian").onclick=()=>void this.send();
      getElement("pinNotesExportDone").onclick=()=>this.finish();
    }
    layout(){
      if(!this.dialog.open||!this.viewport)return;
      const {pageTop,pageLeft,height,width}=this.viewport;
      for(const [key,value] of Object.entries({top:pageTop,left:pageLeft,height,width}))
        this.dialog.style.setProperty("--notes-view-"+key,value+"px");
    }
    open(pins,{name}){
      this.name=name;
      this.feedback.textContent="";
      this.hideEmpty=false;
      this.rows=new Map();
      const date=pin=>Date.parse(pin.createdAt)||0;
      const fragment=this.document.createDocumentFragment();
      for(const pin of [...pins].sort((a,b)=>date(a)-date(b))){
        const form=this.document.createElement("form");
        const heading=this.document.createElement("h4");
        const coords=this.document.createElement("div");
        const created=this.document.createElement("div");
        const urlLine=this.document.createElement("div");
        const field=this.document.createElement("textarea");
        heading.textContent=pin.name||"Pin";
        coords.textContent=pin.lat+", "+pin.lng;
        created.textContent=formatCreatedAt(pin.createdAt);
        const url=String(pin.url||"").trim();
        const href=root.Pin2MapObjectDialogCore.normalizedUrl(url);
        if(href){
          const link=this.document.createElement("a");
          link.href=href;
          link.target="_blank";
          link.rel="noopener noreferrer";
          link.textContent=url;
          urlLine.append(link);
        }else urlLine.textContent=url;
        field.value=pin.note||"";
        field.rows=1;
        field.setAttribute("aria-label","Notiz zu "+heading.textContent);
        form.append(heading,coords,created,urlLine,field);
        form.addEventListener("submit",event=>event.preventDefault());
        fragment.append(form);
        this.rows.set(field,{
          id:pin.id,form,heading:heading.textContent,coords:coords.textContent,
          created:created.textContent,url,note:field.value
        });
      }
      this.list.replaceChildren(fragment);
      this.updateEmptyFilter();
      this.dialog.showModal();
      this.layout();
      this.fitFields?.();
      this.list.scrollTop=0;
    }
    updateEmptyFilter(){
      this.emptyToggle.textContent=this.hideEmpty?"Leere einblenden":"Leere ausblenden";
      this.emptyToggle.setAttribute("aria-pressed",String(this.hideEmpty));
      for(const [field,{form}] of this.rows)form.hidden=this.hideEmpty&&!field.value.trim();
    }
    commit(field){
      const row=this.rows?.get(field);
      if(!row||field.value===row.note)return;
      this.updateNote(row.id,field.value);
      row.note=field.value;
      row.form.hidden=this.hideEmpty&&!row.note.trim();
    }
    commitActive(){this.commit(this.document.activeElement);}
    text(markdown=false){
      const blocks=[];
      for(const [field,{form,heading,coords,created,url}] of this.rows){
        if(form.hidden)continue;
        blocks.push([markdown?"---\n#### "+heading:heading,coords,created,url,field.value].join("\n"));
      }
      return blocks.join("\n\n")+(markdown&&blocks.length?"\n\n":"");
    }
    finish(){
      this.commitActive();
      this.dialog.close();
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
      const params=new URLSearchParams({vault,file,content:this.text(true)});
      const uri=()=>"obsidian://new?"+params.toString().replace(/\+/g,"%20");
      if(uri().length<=2000){
        this.openObsidian(uri());
        return;
      }
      // A long export can exceed the platform's protocol URL limit.
      // Keep the app-opening tap explicit after writing the clipboard.
      try{
        const rows=this.rows;
        await this.writeClipboard(this.text(true));
        if(!this.dialog.open||this.rows!==rows)return;
        params.delete("content");
        params.set("clipboard","true");
        const link=this.document.createElement("a");
        link.href=uri();
        link.textContent="Export in Obsidian öffnen";
        this.feedback.replaceChildren(link);
      }catch{
        this.feedback.textContent="Die Notizen konnten für Obsidian nicht kopiert werden. Speichern erstellt eine Textdatei.";
      }
    }
  }
  root.Pin2MapPinNotesExport=PinNotesExport;
})(window);
