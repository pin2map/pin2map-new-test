"use strict";

(function(root){
  class OfflineMapLibraryView {
    constructor({dialog,inventory,onImport,onExport,onDelete,onRename,onShow,onRestore}){
      Object.assign(this,{dialog,inventory,onImport,onExport,onDelete,onRename,onShow,onRestore});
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
      this.restoreButton=this.node("button","Online-Karte anzeigen","secondary");
      this.restoreButton.type="button";
      this.restoreButton.hidden=true;
      this.restoreButton.addEventListener("click",()=>this.onRestore?.());
      this.totals=this.node("div",null,"offline-map-totals");
      const filter=this.node("div",null,"offline-map-filters");
      this.search=this.node("input",null,"settings-field");
      this.search.type="search";
      this.search.placeholder="Kartenpakete suchen …";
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
        if(file)void this.run(()=>this.onImport(file));
      });
      this.count=this.node("span");
      this.exportButton=this.action("download","Ausgewählte Karten exportieren",
        ()=>this.run(()=>this.onExport(this.chosen())),"confirm");
      this.deleteButton=this.action("trash","Ausgewählte Karten löschen",
        ()=>{
          const {freeable}=this.inventory.inventory(this.packages,[...this.selected]);
          if(this.document.defaultView.confirm(this.selected.size+" Kartenpakete löschen? Frei werden "+this.size(freeable)+"."))
            void this.run(()=>this.onDelete([...this.selected]));
        },"destructive");
      this.importButton=this.action("folder-open","Kartenarchiv importieren",()=>this.file.click(),"confirm");
      footer.append(this.importButton,
        this.count,this.exportButton,this.deleteButton);
      this.dialog.replaceChildren(heading,this.restoreButton,this.totals,filter,this.list,this.message,footer,this.file);
    }

    setActive(active){this.restoreButton.hidden=!active;}

    size(bytes){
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
      this.importButton.disabled=this.busy===true;
      this.exportButton.disabled=this.busy===true||!selected.length||selected.some(pkg=>pkg.origin!=="licensed-fixture");
      this.deleteButton.disabled=this.busy===true||!selected.length||selected.some(pkg=>pkg.reserved);
    }

    render(){
      const totals=this.inventory.inventory(this.packages);
      this.totals.textContent=totals.packages+" Pakete · "+this.size(totals.unique)+" belegt · "+this.size(totals.saved)+" gespart";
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
          [pkg.region,new Date(pkg.date).toLocaleDateString("de-DE"),
            this.size(pkg.resources.reduce((bytes,row)=>bytes+row.bytes,0)),pkg.reserved?"Reserviert":""].filter(Boolean).join(" · ")));
        const show=this.action("map",pkg.name+" auf Karte anzeigen",()=>this.run(()=>this.onShow(pkg)));
        const edit=this.action("pencil-line",pkg.name+" umbenennen",()=>{
          const name=this.document.defaultView.prompt("Kartenpaket umbenennen",pkg.name);
          if(name?.trim())void this.run(()=>this.onRename(pkg.id,name.trim()));
        });
        item.append(selected,text,show,edit);
        return item;
      }));
      if(!packages.length)this.list.append(this.node("li","Keine Kartenpakete vorhanden."));
      this.renderSelection();
    }
  }

  root.Pin2MapOfflineMapLibraryView=OfflineMapLibraryView;
})(typeof window!=="undefined"?window:globalThis);
