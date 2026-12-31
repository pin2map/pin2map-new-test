"use strict";

(function(root){
  class OfflineMapLibraryView {
    constructor({dialog,inventory,onPrepare,onImport,onExport,onDelete,onRename,onShow,onRestore}){
      Object.assign(this,{dialog,inventory,onPrepare,onImport,onExport,onDelete,onRename,onShow,onRestore});
      this.document=dialog.ownerDocument;
      this.selected=new Set();
      this.packages=[];
      this.make();
    }

    node(tag,text,className){
      const element=this.document.createElement(tag);
      if(text)element.textContent=text;
      if(className)element.className=className;
      return element;
    }

    action(icon,label,handler,role){
      const button=this.node("button");
      button.type="button";
      root.Pin2MapObjectDialogCore.roundAction(button,icon,label,role);
      button.addEventListener("click",handler);
      return button;
    }

    make(){
      const title=this.node("h2","Offline-Karten");
      title.id=this.dialog.id+"-heading";
      this.dialog.setAttribute("aria-labelledby",title.id);
      this.dialog.classList.add("offline-map-library");
      const heading=this.node("header",null,"panel-head");
      heading.append(title,this.action("x","Schließen",()=>this.dialog.close()));
      this.restoreButton=this.node("button","Importierte Karte schließen","secondary");
      this.restoreButton.type="button";
      this.restoreButton.hidden=true;
      this.restoreButton.addEventListener("click",()=>this.onRestore?.());
      this.totals=this.node("div",null,"offline-map-totals");
      const filter=this.node("div",null,"offline-map-filters");
      this.search=this.node("input",null,"settings-field");
      this.search.type="search";
      this.search.placeholder="Suchen …";
      this.search.setAttribute("aria-label","Kartenpakete suchen");
      this.search.addEventListener("input",()=>this.render());
      this.sort=this.node("select",null,"settings-field");
      this.sort.setAttribute("aria-label","Sortierung");
      for(const [key,label] of [["recent","Neueste zuerst"],["name","Name"],["size","Größe"]]){
        const option=this.node("option",label);
        option.value=key;
        this.sort.append(option);
      }
      this.sort.addEventListener("change",()=>this.render());
      filter.append(this.search,this.sort);
      this.list=this.node("ul",null,"offline-map-rows");
      this.message=this.node("p",null,"offline-map-message");
      this.message.setAttribute("role","status");
      const footer=this.node("footer",null,"offline-map-footer");
      this.file=this.node("input");
      this.file.type="file";
      this.file.accept=".p2mmap";
      this.file.hidden=true;
      this.file.addEventListener("change",()=>{
        const file=this.file.files[0];
        this.file.value="";
        if(!file)return;
        const importFile=()=>this.onImport(file);
        if(this.busy)this.next=importFile;
        else void this.run(importFile);
      });
      this.count=this.node("span");
      this.exportButton=this.action("download","Ausgewählte Karten exportieren",
        ()=>this.run(()=>this.onExport(this.chosen())),"confirm");
      this.deleteButton=this.action("trash","Ausgewählte Karten löschen",
        ()=>{
          const {freeable}=this.inventory.inventory(this.packages,[...this.selected]);
          if(this.document.defaultView.confirm(this.selected.size+" Kartenpakete löschen? Frei werden "+this.size(freeable)+". Geteilte Inhalte bleiben erhalten. Reservierte Pakete sind geschützt."))
            void this.run(()=>this.onDelete([...this.selected],freeable));
        },"destructive");
      this.importButton=this.action("folder-open","Kartenarchiv importieren",()=>this.file.click(),"confirm");
      footer.append(this.importButton,
        this.count,this.exportButton,this.deleteButton);
      this.prepare=this.node("button","Kartenbereich herunterladen","secondary");
      this.prepare.onclick=()=>this.run(()=>this.onPrepare());
      this.prepare.hidden=!this.onPrepare;
      this.all=this.node("button","Alle auswählen","secondary");
      this.all.onclick=()=>{
        if(this.selected.size===this.packages.length)this.selected.clear();
        else for(const pkg of this.packages)this.selected.add(pkg.id);
        this.render();
      };
      this.notice=this.node("small",null,"offline-export-info");
      this.dialog.replaceChildren(heading,this.restoreButton,this.prepare,this.totals,filter,this.all,this.list,this.message,this.notice,footer,this.file);
    }

    setActive(active){this.restoreButton.hidden=!active;}

    size(bytes){
      if(bytes>0&&bytes<10000)return bytes.toLocaleString("de-DE")+" B";
      return new Intl.NumberFormat("de-DE",{style:"unit",unit:"megabyte",maximumFractionDigits:2})
        .format(bytes/1_000_000);
    }

    chosen(){return this.packages.filter(pkg=>this.selected.has(pkg.id));}

    async run(operation){
      if(this.busy)return;
      this.busy=true;
      this.dialog.setAttribute("aria-busy","true");
      this.renderSelection();
      this.message.textContent="Kartenbibliothek wird geprüft …";
      try{
        const result=await operation();
        if(result) this.setPackages(result);
        this.message.textContent="";
      }catch(error){this.message.textContent=error.message;}
      finally{
        this.busy=false;
        this.dialog.removeAttribute("aria-busy");
        this.renderSelection();
        if(this.next){const next=this.next;this.next=null;void this.run(next);}
      }
    }

    setPackages(packages){
      this.packages=packages;
      const available=new Set(packages.map(pkg=>pkg.id));
      for(const id of this.selected)if(!available.has(id))this.selected.delete(id);
      this.render();
    }

    renderSelection(){
      const selected=this.chosen();
      this.count.textContent=selected.length+" ausgewählt";
      this.importButton.disabled=this.prepare.disabled=this.busy===true;
      this.all.hidden=!this.packages.length;
      this.all.textContent=selected.length===this.packages.length?"Auswahl aufheben":"Alle auswählen";
      this.notice.textContent=selected.some(p=>p.origin!=="licensed-fixture")?
        "Export gesperrt. Die Freigabe für persönliche OpenFreeMap-Archive fehlt.":selected.length?
        "Nur für eigene Geräte. Name und Kartenausschnitt verraten das Reisegebiet.":"";
      this.notice.hidden=!selected.length;
      this.exportButton.disabled=this.busy===true||!selected.length||selected.some(pkg=>pkg.origin!=="licensed-fixture");
      this.deleteButton.disabled=this.busy===true||!selected.length||selected.some(pkg=>pkg.reserved);
    }

    render(){
      const totals=this.inventory.inventory(this.packages);
      const stored=this.node("span",totals.packages+(totals.packages===1?" Paket":" Pakete")+" · belegt");
      const saved=this.node("span","Gespart");
      stored.append(this.node("strong",this.size(totals.unique)));
      saved.append(this.node("strong",this.size(totals.saved)));
      this.totals.replaceChildren(stored,saved);
      const packages=this.inventory.list(this.packages,this.search.value,this.sort.value);
      this.list.replaceChildren(...packages.map(pkg=>{
        const item=this.node("li",null,"offline-map-row");
        const selected=this.node("input");
        selected.type="checkbox";
        selected.checked=this.selected.has(pkg.id);
        selected.setAttribute("aria-label",pkg.name+" auswählen");
        selected.addEventListener("change",()=>{
          if(selected.checked)this.selected.add(pkg.id);
          else this.selected.delete(pkg.id);
          this.renderSelection();
        });
        const text=this.node("div",null,"offline-map-row-title");
        text.append(this.node("strong",pkg.name),this.node("small",
          [pkg.region,pkg.detail?pkg.style+" · "+pkg.revision.slice(0,8)+" · Z"+pkg.min+"–"+pkg.max:"",new Date(pkg.date).toLocaleDateString("de-DE"),
            this.size(pkg.resources.reduce((bytes,row)=>bytes+row.bytes,0)),pkg.reserved?"Reserviert":""].filter(Boolean).join(" · ")));
        const show=this.action("map",pkg.name+" auf Karte anzeigen",()=>this.run(()=>this.onShow(pkg)));
        if(pkg.reserved){
          const lock=this.node("span",null,"offline-lock");
          lock.append(root.Pin2MapIcons.svg("lock-keyhole",this.document));
          text.prepend(lock);
        }
        const edit=this.action("pencil-line",pkg.name+" umbenennen",()=>{
          const name=this.document.defaultView.prompt("Kartenpaket umbenennen",pkg.name);
          if(name?.trim())void this.run(()=>this.onRename(pkg.id,name.trim()));
        });
        const hit=this.node("label",null,"offline-select");
        hit.append(selected);
        item.append(hit,text,show,edit);
        if(pkg.origin==="openfreemap-public"){
          const refresh=this.action("refresh-cw",pkg.name+" aktualisieren",()=>this.run(()=>this.onPrepare(pkg)));
          refresh.disabled=!!pkg.reserved;
          text.append(refresh);
        }
        return item;
      }));
      if(!packages.length)this.list.append(this.node("li","Keine Kartenpakete vorhanden."));
      this.renderSelection();
    }
  }

  root.Pin2MapOfflineMapLibraryView=OfflineMapLibraryView;
})(typeof window!=="undefined"?window:globalThis);
