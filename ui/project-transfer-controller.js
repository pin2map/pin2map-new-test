"use strict";
/* File transfer dialog and download interaction only. Project replacement
 * is delegated to the application session; no storage or map engine here. */
(function(root){
  class ProjectTransferController{
    constructor({getElement,document,openNotes,transfer,session,getProject,filterPins,getMapObjectMode=()=>"all",getObsidian=()=>({vault:""}),
      onCloseOtherMenus,onSave,onApplied,onNotice,onError,fileSession,encodeFile,applyExportName,fixedSurface=false}){
      Object.assign(this,{getElement,document,openNotes,transfer,session,getProject,
        filterPins,getMapObjectMode,getObsidian,onCloseOtherMenus,onSave,onApplied,onNotice,onError,fileSession,encodeFile,applyExportName});
      if(fixedSurface){
        this.frame=this.el("app");
        const panel=this.el("transferPanel");
        panel.classList.add("transfer-fixed-surface");
        panel.setAttribute("aria-modal","true");
        document.body.append(panel);
      }
      this.pending=null;this.busy=false;this.readGeneration=0;
      this.viewport=document.defaultView?.visualViewport;
      this.layoutExport=()=>{
        if(!this.exportOpen||!this.viewport)return;
        const style=this.el("transferPanel").style;
        style.setProperty("--transfer-view-x",(this.frame?this.viewport.offsetLeft:this.viewport.pageLeft)+"px");
        style.setProperty("--transfer-view-y",(this.frame?this.viewport.offsetTop:this.viewport.pageTop)+"px");
        style.setProperty("--transfer-view-width",this.viewport.width+"px");
        style.setProperty("--transfer-view-height",this.viewport.height+"px");
      };
    }
    el(id){return this.getElement(id);}
    showStep(id,title,focus){
      for(const step of ["transferImportOptions","transferObsidianOptions","transferExportOptions","transferConfirm","transferReplaceConfirm","transferMigrateConfirm"]){
        const classes=this.el(step).classList;
        if(step===id)classes.remove("hidden");
        else classes.add("hidden");
      }
      this.exportOpen=id==="transferExportOptions"||id==="transferObsidianOptions";
      if(this.exportOpen)this.el("transferPanel").classList.add("transfer-exporting");
      else this.el("transferPanel").classList.remove("transfer-exporting");
      this.layoutExport();
      const titleText=this.el("transferTitleText")||this.el("transferTitle");
      titleText.textContent=title;
      const titleIcon=this.el("transferTitleIcon");
      if(titleIcon){
        const icon=id==="transferExportOptions"?"download":id==="transferImportOptions"?"square-arrow-up-enter":null;
        titleIcon.replaceChildren(...(icon?[root.Pin2MapIcons.svg(icon,this.document)]:[]));
      }
      this.el("transferPanel").classList.toggle("transfer-compact",
        ["transferImportOptions","transferExportOptions"].includes(id));
      this.el("transferFeedback").textContent="";
      this.el(focus).focus({preventScroll:true});
    }
    close(){
      const panel=this.el("transferPanel");
      if(panel.open){
        if(this.frame){
          const focused=this.document.activeElement;
          if(panel.contains(focused))focused.blur();
          panel.removeAttribute("open");
          this.frame.inert=this.previousInert;
        }else panel.close();
      }
      panel.classList.add("hidden");
      panel.classList.remove("transfer-exporting");
      this.exportOpen=false;
      this.el("transferButton").setAttribute("aria-expanded","false");
      this.el("transferExportButton")?.setAttribute("aria-expanded","false");
      this.pending=null;this.readGeneration++;
      this.el("transferFileInput").value="";
      this.el("transferFolderInput").value="";
      this.el("transferObsidianLink").value="";
      this.el("transferObsidianText").value="";
    }
    open(mode="import"){
      this.onCloseOtherMenus();
      const panel=this.el("transferPanel");
      panel.classList.remove("hidden");
      if(this.frame){
        this.previousInert=this.frame.inert;
        this.frame.inert=true;
        panel.setAttribute("open","");
      }else panel.showModal();
      this.el(mode==="export"?"transferExportButton":"transferButton").setAttribute("aria-expanded","true");
      if(mode==="export")this.showExport();
      else this.showImport();
    }
    showImport(){
      this.pending=null;
      this.readGeneration++;
      this.el("transferOpenObsidian").classList.toggle("hidden",!this.getObsidian().vault?.trim());
      this.showStep("transferImportOptions","Importieren","transferImport");
    }
    showExport(){
      this.suggestedLayerName=null;
      this.el("transferExportName").value=this.getProject().projectName||"";
      const layerSelect=this.el("transferExportLayer");
      const selected=layerSelect.value;
      layerSelect.length=1;
      for(const layer of this.getProject().layers){
        const option=this.document.createElement("option");
        option.value=layer.id;option.textContent=layer.name;layerSelect.append(option);
      }
      layerSelect.value=selected;
      this.updateExportScope();
      this.showStep("transferExportOptions","Exportieren","transferExportName");
      this.el("transferExportName").select();
    }
    updateExportScope(){
      const select=this.el("transferExportLayer");
      const enabled=this.el("transferLayerScope").checked;
      select.disabled=!enabled;
      const field=this.el("transferExportName");
      if(enabled&&select.value){
        if(!this.suggestedLayerName)this.originalExportName=field.value;
        this.suggestedLayerName=select.selectedOptions[0].textContent;
        field.value=this.suggestedLayerName;
      }else if(this.suggestedLayerName){
        field.value=this.originalExportName;
        this.suggestedLayerName=null;
      }
    }
    getExportProject(visible,layerId=null,fileSync=false){
      const project=this.getProject();
      return visible||layerId?this.transfer.exportSubset(project,{
        visible,layerId,fileSync,mapMode:this.getMapObjectMode(),filterPins:pin=>this.filterPins(pin,project)
      }):project;
    }
    exportName(){
      return this.el("transferExportName").value.trim().replace(/\.(?:pin2map|gpx|txt|md)$/i,"")
        .replace(/[\\/:*?"<>|\r\n]+/g,"-").slice(0,96);
    }
    filename(ext){
      return (this.exportName()||"pin2map-"+new Date().toISOString().slice(0,10))+"."+ext;
    }
    handOffProjectFile(content,name){
      const nav=this.document.defaultView?.navigator;
      if(!nav?.share||!nav.canShare||!(/iPad|iPhone|iPod/.test(nav.userAgent)||
        /^(MacIntel|MacARM)$/.test(nav.platform)&&nav.maxTouchPoints>1))return null;
      const files=[new File([content],name,{type:"application/json"})];
      if(!nav.canShare({files}))return null;
      // iOS requires the system file dialog to start in the original save gesture.
      return nav.share({files});
    }
    download(content,extension,mime,preferredName=null){
      const blob=new Blob([content],{type:mime}),name=preferredName||this.filename(extension);
      const url=URL.createObjectURL(blob),link=this.document.createElement("a");
      link.href=url;link.download=name;
      this.document.body.append(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    }
    async exportRecovery(){
      const name="pin2map-sicherung-"+new Date().toISOString().replace(/[:.]/g,"-")+".pin2map";
      try{
        const project=this.getProject();
        const content=this.encodeFile?this.encodeFile(project,{kind:"full"}).content:this.transfer.encodeProject(project);
        const handoff=this.handOffProjectFile(content,name);
        if(handoff)await handoff;
        else this.download(content,"pin2map","application/octet-stream",name);
        this.onNotice("Sicherung zum Speichern übergeben.");
      }catch(error){
        if(error?.name!=="AbortError")this.onNotice("Sicherung fehlgeschlagen: "+error.message);
      }
    }
    async export(){
      if(this.busy)return;
      this.busy=true;
      const scope=this.document.querySelector('input[name="transferScope"]:checked')?.value;
      const visible=scope==="visible";
      const layerId=scope==="layer"?this.el("transferExportLayer").value:null;
      const type=this.document.querySelector('input[name="transferFormat"]:checked')?.value;
      try{
        if(scope==="layer"&&!this.getProject().layers.some(layer=>layer.id===layerId))
          throw Error("Bitte eine Ebene auswählen.");
        const project=this.getExportProject(visible,layerId,type==="project"&&Boolean(this.encodeFile));
        if(type==="pintext"){
          if(!project.pins.length&&!project.areas?.length&&!project.rivers?.length){
            this.el("transferFeedback").textContent="Keine Objekte zum Exportieren vorhanden.";
            return;
          }
          this.close();
          this.openNotes(project,{name:this.filename("txt"),visible,layerId});
          return;
        }
        const subset=visible||layerId?project:this.transfer.exportSubset(project);
        const current=this.getProject();
        const name=type==="project"?this.exportName():null;
        if(type==="project"&&!name){
          this.el("transferFeedback").textContent="Bitte einen Dateinamen eingeben.";
          this.el("transferExportName").focus();
          return;
        }
        const setName=type==="project"&&!current.projectName;
        let encoded;
        if(type==="project"&&this.encodeFile){
          encoded=this.encodeFile(visible||layerId?project:current,
            layerId?{kind:"layer",layerId}:{kind:visible?"visible":"full"},setName?name:null);
        }else if(setName)subset.projectName=name;
        const content=encoded?.content??(type==="gpx"?this.transfer.encodeGpx(subset):this.transfer.encodeProject(subset));
        const handoff=type==="project"?this.handOffProjectFile(content,name+".pin2map"):null;
        if(handoff){
          await handoff;
          this.close();
          this.onNotice("Datei zum Speichern übergeben.");
        }else{
          this.download(content,type==="gpx"?"gpx":"pin2map",
            type==="gpx"?"application/gpx+xml;charset=utf-8":"application/octet-stream",
            name?name+".pin2map":null);
          this.close();
          this.onNotice("Download gestartet.");
        }
        if(setName&&this.getProject()===current&&!current.projectName){
          current.projectName=name;
          if(encoded)this.applyExportName(current,encoded.at);
        }
        void this.onSave().catch(()=>this.onNotice("Lokale Speicherung nicht bestätigt"));
      }catch(error){
        this.el("transferFeedback").textContent=error?.name==="AbortError"
          ?"Speichern abgebrochen."
          :"Export fehlgeschlagen: "+String(error?.message||error);
      }finally{this.busy=false;}
    }
    async read(file,{startPinOnly=false}={}){
      if(/\.gpx$/i.test(file.name)&&file.size>50*1024*1024)throw Error("Maximale GPX-Dateigröße: 50 MB.");
      const contents=await file.text();
      if(startPinOnly&&!/\.gpx$/i.test(file.name))throw Error("Bitte eine GPX-Datei auswählen.");
      if(/\.gpx$/i.test(file.name))return this.transfer.gpxRead(contents,undefined,{filename:file.name,startPinOnly});
      const result=this.transfer.parseProject(contents,file.name);
      if(result.historicalProject||result.fileScope?.kind==="full"||result.fileScope?.kind==="visible"){
        const bytes=new TextEncoder().encode(contents);
        const digest=await root.crypto.subtle.digest("SHA-256",bytes);
        result.importReceipt=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
      }
      return result;
    }
    async readGpxFiles(entries,generation){
      if(!entries.length)throw Error("Der Ordner enthält keine GPX-Dateien.");
      let project;
      const pins=[],rivers=[];
      const batchSize=12;
      for(let offset=0;offset<entries.length;offset+=batchSize){
        if(generation!==this.readGeneration)return null;
        const batch=await Promise.all(entries.slice(offset,offset+batchSize).map(async file=>{
          try{return await this.read(file);}
          catch(error){throw Error((file.webkitRelativePath||file.name)+" · "+error.message);}
        }));
        for(const result of batch){
          project??=result.project;
          for(const pin of result.project.pins)pins.push(pin);
          for(const line of result.project.rivers||[])rivers.push(line);
        }
        if(generation===this.readGeneration)
          this.el("transferFeedback").textContent="GPX-Dateien geprüft ("+Math.min(offset+batchSize,entries.length)+"/"+entries.length+")";
      }
      return {project:{...project,pins,rivers},gpx:true,unresolved:0};
    }
    choose(file,folderFiles=null,{startPinOnly=false,selection=false}={}){
      if(this.busy||(!file&&!folderFiles?.length))return;
      const entries=file?null:Array.from(folderFiles).filter(file=>
        /\.gpx$/i.test(file.name)&&!file.name.startsWith("._")&&
        !file.webkitRelativePath?.split("/").includes("__MACOSX"));
      const filename=file?.name||(selection?"GPX-Dateien":entries[0]?.webkitRelativePath?.split("/")[0]||"GPX-Ordner");
      const generation=++this.readGeneration;
      this.busy=true;
      this.el("transferFeedback").textContent=file?"Datei wird geprüft …":"GPX-Ordner wird geprüft …";
      return (async()=>{
        if(selection&&entries.length!==folderFiles.length)throw Error("Für eine Mehrfachauswahl bitte ausschließlich GPX-Dateien auswählen.");
        const result=file?await this.read(file,{startPinOnly}):await this.readGpxFiles(entries,generation);
        if(generation!==this.readGeneration)return;
        if(result.fileScope&&this.fileSession?.linked(result.project,result.fileScope)){
          const outcome=await this.fileSession.commit("sync",result.project,result.fileScope);
          this.close();
          if(outcome.changed)await this.onApplied(outcome.project,"sync",0,[]);
          const {added,updated,deleted}=outcome.counts;
          const name=outcome.project.projectName||"ohne Namen";
          this.onNotice("Projekt "+name+" aktualisiert: "+added+" hinzugefügt, "+updated+" aktualisiert, "+deleted+" gelöscht.");
          return;
        }
        this.showImportConfirmation(result,filename);
      })().catch(error=>{
        if(generation!==this.readGeneration)return;
        this.pending=null;
        this.el("transferFeedback").textContent="Import nicht möglich: "+String(error?.message||error);
      }).finally(()=>{
        this.busy=false;
        this.el("transferFileInput").value="";
        this.el("transferFolderInput").value="";
      });
    }
    showImportConfirmation(result,filename){
      const {addOnly}=result;
      this.pending={...result,filename};
      this.el("transferReplace").classList.toggle("hidden",Boolean(addOnly));
      this.el("transferMigrate")?.classList.toggle("hidden",!this.fileSession?.canMigrate(result.fileScope));
      this.el("transferAdd").textContent=addOnly
        ?"Pins zu Privat hinzufügen":result.fileScope?.kind==="layer"?"Ebene hinzufügen":
          result.fileScope?"Enthaltene Ebenen hinzufügen":"Hinzufügen: Neue Ebene mit Importnamen";
      this.el("transferFileInfo").textContent=filename;
      const project=result.project;
      const lines=project.rivers||[];
      const tracks=lines.filter(line=>line.kind==="track").length;
      const counts=project.pins.length+" Pins, "+(project.areas||[]).length+
        " Flächen, "+(lines.length-tracks)+" Flüsse, "+(tracks?tracks+" Tracks, ":"")+
        project.layers.length+" Ebenen";
      this.el("transferFileSummary").textContent=counts+
        (result.unresolved?" · "+result.unresolved+" alte Orts-/Gebietsabfragen konnten ohne Geodaten nicht übernommen werden. Bitte die Originaldatei aufbewahren.":"")+
        (result.gpx?" · GPX enthält keine pin2map-Ebenen/Favoriten.":"")+
        (result.project.pins.some(pin=>pin.gpxAttachment)?" · Start-Pins mit GPX-Trackanhang.":"");
      this.showStep("transferConfirm","Importieren","transferAdd");
      if(!addOnly)this.el("transferFeedback").textContent=result.fileScope
        ?"Dieses Projekt hat eine andere Projekt-ID."
        :"Bitte vollständiges Ersetzen oder Import in eine neue Ebene auswählen.";
    }
    chooseObsidian(){
      try{
        const result=this.transfer.obsidianRead(this.el("transferObsidianText").value,this.el("transferObsidianLink").value);
        this.showImportConfirmation({...result,addOnly:true},result.filename);
      }catch(error){
        this.el("transferFeedback").textContent=error.message;
      }
    }
    fillObsidianClipboard(text){
      let payload;
      try{payload=JSON.parse(text);}catch{}
      if(payload?.format!=="pin2map-obsidian-v1"||
        typeof payload.url!=="string"||typeof payload.markdown!=="string")
        throw Error("Die Zwischenablage enthält keine Obsidian-Notiz aus der pin2map-Vorlage.");
      this.el("transferObsidianLink").value=payload.url;
      this.el("transferObsidianText").value=payload.markdown;
      this.chooseObsidian();
    }
    async pasteObsidian(){
      const generation=++this.readGeneration;
      let text;
      try{text=await this.document.defaultView.navigator.clipboard.readText();}
      catch{
        if(generation===this.readGeneration&&!this.el("transferObsidianOptions").classList.contains("hidden"))
          this.el("transferFeedback").textContent="Bitte den kopierten Inhalt direkt in das Feld „Obsidian-Link zur Notiz“ einfügen.";
        return;
      }
      if(generation!==this.readGeneration||this.el("transferObsidianOptions").classList.contains("hidden"))return;
      try{this.fillObsidianClipboard(text);}
      catch(error){this.el("transferFeedback").textContent=error.message;}
    }
    async apply(choice){
      if(this.busy||!this.pending||this.pending.addOnly&&choice!=="add")return;
      this.busy=true;
      let committed=false;
      try{
        const mode=this.pending.addOnly?"obsidian":choice;
        const previousPinCount=this.getProject().pins.length;
        const existingLines=this.pending.gpx&&mode==="add"?new Set((this.getProject().rivers||[]).map(line=>line.id)):null;
        const gpx=this.pending.gpx;
        let next;
        if(this.fileSession&&(this.pending.fileScope||this.pending.historicalProject||mode==="replace"&&!gpx)){
          const legacyName=this.pending.fileScope?null:this.pending.filename.replace(/\.pin2map$/i,"").slice(0,120);
          const project=mode==="replace"&&legacyName?{
            ...this.pending.project,projectName:legacyName.slice(0,96)
          }:this.pending.project;
          const outcome=await this.fileSession.commit(mode,project,this.pending.fileScope,legacyName,this.pending.importReceipt);
          if(!outcome.changed){
            this.close();
            this.onNotice("Diese Datei wurde bereits hinzugefügt.");
            return;
          }
          next=outcome.project;
        }else{
          next=await this.session.commit(mode,this.pending.project,this.pending.filename,{
            ownedIncoming:true,nameFromFile:!gpx&&!this.pending.addOnly,preserveProjectName:gpx
          });
        }
        committed=true;
        const structured=Boolean(this.pending.fileScope);
        this.close();
        const importedTracks=gpx?(next.rivers||[]).filter(line=>line.kind==="track"&&!existingLines?.has(line.id)):[];
        await this.onApplied(next,mode,previousPinCount,importedTracks);
        this.onNotice(mode==="obsidian"?"Pins zu Privat hinzugefügt":
          mode==="add"?(structured?"Ebenen und Objekte hinzugefügt":"Objekte in neue Ebene importiert"):mode==="migrate"?"Bestandsprojekt zugeordnet":"Projekt vollständig ersetzt");
      }catch(error){
        if(committed){
          this.close();
          this.onNotice("Daten importiert, aber Kartenanzeige konnte nicht vollständig aktualisiert werden.");
          this.onError("Imported project display:",error);
        }else{
          this.el("transferFeedback").textContent=
            "Import abgebrochen, bisheriges Projekt bleibt erhalten: "+String(error?.message||error);
        }
      }finally{this.busy=false;}
    }
    bind(){
      this.viewport?.addEventListener("resize",this.layoutExport);
      this.viewport?.addEventListener("scroll",this.layoutExport);
      this.el("transferButton").addEventListener("click",()=>this.open("import"));
      this.el("transferExportButton").addEventListener("click",()=>this.open("export"));
      this.el("transferClose").addEventListener("click",()=>this.close());
      this.el("transferPanel").addEventListener("cancel",event=>{
        event.preventDefault();this.close();
      });
      if(this.frame)this.el("transferPanel").addEventListener("keydown",event=>{
        if(event.key==="Escape"){event.preventDefault();this.close();}
      });
      for(const button of this.el("transferPanel").querySelectorAll("[data-transfer-cancel]"))
        button.addEventListener("click",()=>this.close());
      const showObsidian=()=>this.showStep("transferObsidianOptions","Obsidian-Notiz importieren","transferClose");
      this.el("transferOpenObsidian").addEventListener("click",()=>{
        showObsidian();
        void this.pasteObsidian();
      });
      this.el("transferObsidianPaste").addEventListener("click",()=>void this.pasteObsidian());
      this.el("transferObsidianLink").addEventListener("paste",event=>{
        const text=event.clipboardData?.getData("text/plain");
        if(!text?.trimStart().startsWith("{"))return;
        event.preventDefault();
        try{this.fillObsidianClipboard(text);}
        catch(error){this.el("transferFeedback").textContent=error.message;}
      });
      this.el("transferObsidianBack").addEventListener("click",()=>this.showImport());
      this.el("transferObsidianOptions").addEventListener("submit",event=>{
        event.preventDefault();
        this.chooseObsidian();
      });
      this.el("transferImport").addEventListener("click",()=>{
        const input=this.el("transferFileInput");
        this.startPinOnly=false;input.accept="";input.click();
      });
      this.el("transferFileInput").addEventListener("change",event=>{
        const files=event.target.files;
        if(files?.length>1)return this.choose(null,files,{selection:true});
        return this.choose(files?.[0],null,{startPinOnly:this.startPinOnly});
      });
      this.el("transferImportFolder").addEventListener("click",()=>this.el("transferFolderInput").click());
      this.el("transferFolderInput").addEventListener("change",event=>this.choose(null,event.target.files));
      const exportForm=this.el("transferExportOptions");
      this.el("transferScope").addEventListener("change",()=>this.updateExportScope());
      exportForm.addEventListener("submit",event=>{event.preventDefault();void this.export();});
      this.el("transferAdd").addEventListener("click",()=>void this.apply("add"));
      this.el("transferReplace").addEventListener("click",()=>{
        if(this.pending&&!this.pending.addOnly&&!this.busy)this.showStep("transferReplaceConfirm","Projekt ersetzen","transferReplaceBack");
      });
      this.el("transferMigrate").addEventListener("click",()=>{
        if(!this.busy&&this.pending)this.showStep("transferMigrateConfirm","Bestandsprojekt zuordnen","transferMigrateProceed");
      });
      this.el("transferMigrateProceed").addEventListener("click",()=>void this.apply("migrate"));
      this.el("transferReplaceProceed").addEventListener("click",()=>void this.apply("replace"));
      this.el("transferReplaceBack").addEventListener("click",()=>
        this.showStep("transferConfirm","Importieren","transferAdd"));
      this.el("transferBack").addEventListener("click",()=>{
        if(this.pending?.addOnly){this.pending=null;showObsidian();}
        else this.showImport();
      });
    }
  }
  root.Pin2MapProjectTransferController=ProjectTransferController;
  if(typeof module!=="undefined"&&module.exports)module.exports=ProjectTransferController;
})(typeof window!=="undefined"?window:globalThis);
