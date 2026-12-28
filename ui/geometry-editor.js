"use strict";
/* Geometry editor presentation. Area: three rows only (name/comments/actions).
 * River: compact name and four round actions. No map or storage APIs.
 */
(function(root){
  class GeometryEditor{
    constructor({document:doc,icons,onUpdate,onDelete,onClose,onWikipedia,onFitArea,onTrackReverse,onTrackDownload,makeTagField=null,renderTagSummary=null}){
      this.doc=doc;this.icons=icons;this.core=root.Pin2MapObjectDialogCore;
      if(!this.core)throw new TypeError("Object dialog core must be loaded");
      this.makeTagField=makeTagField;this.renderTagSummary=renderTagSummary;
      this.onUpdate=onUpdate;this.onDelete=onDelete;this.onFitArea=onFitArea;
      this.onTrackReverse=onTrackReverse;this.onTrackDownload=onTrackDownload;
      this.onClose=onClose||(()=>{});this.onWikipedia=onWikipedia;
      this.model=null;this.type=null;this.draft=null;this.layers=[];
      this.popupMode=null;this.noteEditor=null;
      this.panel=this.build();
      this.buildDeleteOverlay();
      const Picker=root.Pin2MapObjectLayerPicker;
      if(!Picker)throw new TypeError("Shared object layer picker must load before geometry editor");
      this.layerPicker=new Picker({
        document:this.doc,icons:this.icons,
        getElement:id=>({
          geometryLayerMenu:this.layerMenu,geometryLayerTrigger:this.layerButton,
          geometryEditor:this.panel
        })[id]||this.doc.getElementById(id),
        triggerId:"geometryLayerTrigger",menuId:"geometryLayerMenu",
        panelId:"geometryEditor",pickerId:"geometryLayerTrigger",
        contained:true,header:this.header,actions:this.actions,bindTrigger:false,
        onOpenChange:open=>{if(open)this.popupMode="layer";else if(this.popupMode==="layer")this.popupMode=null;},
        onSelect:(id,layer)=>{
          if(!this.model)return;
          this.update({layerId:id});
          this.layerDot.style.backgroundColor=layer.color;
          if(!this.model.color){
            this.colorDot.style.backgroundColor=layer.color;
            this.nativeColor.value=layer.color;
          }
          this.layerButton.setAttribute("aria-label","Ebene: "+layer.name);
          this.popupMode=null;
        }
      });
    }
    makeButton(icon,label,callback,extra=""){
      const button=this.doc.createElement("button");
      button.type="button";button.className="geometry-round "+extra;
      button.title=label;button.setAttribute("aria-label",label);
      if(icon===null){}else if(icon==="wikipedia"){
        const img=this.doc.createElement("img");
        img.src="./assets/wikipedia-social.svg";img.alt="";img.className="pin-wikipedia-logo";
        button.append(img);
      }else button.append(this.icons.svg(icon,this.doc));
      button.addEventListener("click",e=>{e.preventDefault();e.stopPropagation();callback();});
      return button;
    }
    build(){
      const doc=this.doc;
      const panel=doc.createElement("section");
      panel.id="geometryEditor";panel.className="geometry-editor object-editor hidden";
      panel.setAttribute("role","dialog");panel.setAttribute("aria-label","Objekt bearbeiten");
      const header=doc.createElement("div");header.className="geometry-head pin-editor-head object-editor-head";
      const remove=this.makeButton(null,"Objekt löschen",()=>{},"geometry-remove");
      const field=doc.createElement("fieldset");field.className="pin-name-field";
      const legend=doc.createElement("legend");legend.id="geometryNameLegend";
      const name=doc.createElement("input");name.id="geometryName";
      name.type="text";name.maxLength=120;name.setAttribute("aria-label","Objektname");
      name.addEventListener("change",()=>this.update({name:name.value}));
      const fit=this.makeButton("scan-square","Objekt als Ganzes zeigen",()=>{
        this.flush();
        const item=this.model;
        this.close();
        if(item)this.onFitArea?.(item);
      },"geometry-fit");
      fit.id="geometryFitArea";
      this.fitArea=fit;
      field.append(legend,name);header.append(fit,field);
      const parts=this.core.makeNotes(doc,{
        type:"area",icons:this.icons,onChange:(note,noteLinks)=>this.update({note,noteLinks})
      });
      const notes=parts.note,notesLegend=parts.legend,textarea=parts.input,expand=parts.expand;
      notes.classList.add("geometry-notes");notes.id="geometryNotesRow";
      textarea.id="geometryNotes";expand.classList.add("geometry-expand");
      let actions;
      const layer=this.makeButton("layers","Ebene ändern",()=>this.toggleLayerPicker(),"geometry-layer");
      const colorDot=doc.createElement("span");colorDot.className="pin-layer-dot";layer.append(colorDot);this.layerDot=colorDot;
      const color=this.makeButton("palette","Objektfarbe auswählen",()=>this.toggleColorPicker(),"geometry-color");
      const colorDotObject=doc.createElement("span");colorDotObject.className="geometry-color-dot";
      color.append(colorDotObject);this.colorDot=colorDotObject;
      // The native system picker remains a genuine user-controlled input.
      // A separate reset action cannot be inserted into the OS picker itself.
      const colorMenu=doc.createElement("div");colorMenu.id="geometryColorMenu";
      colorMenu.className="geometry-color-menu hidden";
      colorMenu.setAttribute("role","group");colorMenu.setAttribute("aria-label","Objektfarbe");
      const chooseColor=doc.createElement("label");chooseColor.className="geometry-color-choice";
      chooseColor.textContent="Farbe wählen";
      const nativeColor=doc.createElement("input");nativeColor.type="color";
      nativeColor.className="geometry-native-color";nativeColor.setAttribute("aria-label","Individuelle Objektfarbe wählen");
      nativeColor.addEventListener("input",()=>this.applyObjectColor(nativeColor.value));
      nativeColor.addEventListener("change",()=>{this.applyObjectColor(nativeColor.value);this.dismissPopup();});
      chooseColor.append(nativeColor);
      const noColor=doc.createElement("button");noColor.type="button";
      noColor.className="geometry-no-color";noColor.textContent="Standard-Farbe";
      noColor.addEventListener("click",()=>this.resetObjectColor());
      colorMenu.append(chooseColor,noColor);
      this.colorMenu=colorMenu;this.noColorButton=noColor;this.nativeColor=nativeColor;
      const wiki=this.makeButton("wikipedia","Wikipedia",()=>this.onWikipedia(this.model?.name||""),"geometry-wiki");
      const ok=this.makeButton(null,"Dialog schließen",async()=>{
        this.flush();
        if(this.draft){
          if(this.saving)return;
          this.saving=true;
          const draft=this.draft;
          try{if(await draft.commit(this.model)&&this.draft===draft)this.close();}
          finally{this.saving=false;}
        }else this.close();
      },"geometry-ok");
      this.core.configureOk(ok,this.icons);
      actions=this.core.createFooter(doc,{remove,layer,wiki,ok});
      actions.insertBefore(color,wiki);
      const reverse=this.makeButton("arrow-left-right","Track umkehren",()=>{
        this.flush();this.onTrackReverse?.(this.model);
        this.inlineNotes.setContent(this.model.note,this.model.noteLinks);
      },"geometry-track-action");
      const download=this.makeButton("download","GPX herunterladen",()=>{
        this.flush();this.onTrackDownload?.(this.model);
      },"geometry-track-action");
      Object.assign(this,{reverse,download,wiki});
      actions.classList.add("geometry-actions");
      panel.append(header);
      if(this.makeTagField){
        this.tagField=this.makeTagField(panel,()=>this.model);
        panel.append(this.tagField);
      }
      panel.append(notes,actions,colorMenu);
      this.header=header;this.actions=actions;this.ok=ok;
      this.removeButton=remove;this.layerButton=layer;this.colorButton=color;
      this.nameInput=name;this.notesInput=textarea;this.inlineNotes=parts.editor;
      this.notesRow=notes;this.notesLegend=notesLegend;this.legend=legend;this.expandButton=expand;
      this.core.configureSurface(panel,header,notes,actions);
      this.createAreaPopups();
      const tip=doc.createElement("div");
      tip.className="object-editor-tip hidden";tip.setAttribute("aria-hidden","true");
      panel.append(tip);
      this.doc.getElementById("app").append(panel);this.tip=tip;
      // Popup outside-click, Escape and focus are owned by the common
      // Shared layer picker owns the viewport layout.
      this.doc.addEventListener("keydown",e=>{
        if(e.key==="Escape"&&!panel.classList.contains("hidden")&&!this.noteEditor?.open&&!this.deleteController?.dialog.open){
          e.preventDefault();
          if(this.popupMode)this.dismissPopup();
          else this.close();
        }
      });
      return panel;
    }
    flush(){
      if(!this.model)return;
      const changes={};
      if(this.nameInput.value.trim()&&this.nameInput.value!==this.model.name)
        changes.name=this.nameInput.value.trim();
      if(this.inlineNotes.note!==this.model.note)
        changes.note=this.inlineNotes.note;
      if(Object.keys(changes).length)this.update(changes);
    }
    update(patch){
      if(!this.model)return;
      if(this.draft){Object.assign(this.model,patch);return;}
      const changed=this.onUpdate(this.type,this.model.id,patch);
      if(changed)this.model=changed;
    }
    applyObjectColor(value){
      if(!this.model||!/^#[0-9a-f]{6}$/i.test(value))return;
      this.update({color:value.toUpperCase()});
      this.colorDot.style.backgroundColor=value;
      this.colorButton.setAttribute("title","Objektfarbe: "+value.toUpperCase());
    }
    resetObjectColor(){
      if(!this.model)return;
      this.update({color:null});
      const inherited=this.layers.find(layer=>layer.id===this.model.layerId)?.color||"#a4b0bd";
      this.colorDot.style.backgroundColor=inherited;
      this.nativeColor.value=inherited;
      this.colorButton.title="Objektfarbe auswählen";
      this.dismissPopup();
    }
    toggleColorPicker(){
      if(!this.model)return;
      if(!this.colorMenu.classList.contains("hidden"))return this.dismissPopup();
      this.dismissPopup();
      const button=this.colorButton.getBoundingClientRect();
      const parent=this.panel.getBoundingClientRect();
      const popupWidth=155,popupHeight=100;
      this.colorMenu.style.left=Math.max(8,Math.min(button.left-parent.left,parent.width-popupWidth-8))+"px";
      this.colorMenu.style.top=Math.max(8,button.top-parent.top-popupHeight-5)+"px";
      this.colorMenu.classList.remove("hidden");
      this.popupMode="color";
    }
    toggleLayerPicker(){
      if(!this.model)return;
      if(this.layerPicker.open){
        this.layerPicker.setOpen(false);
        return;
      }
      this.layerPicker.render({layers:this.layers,selectedLayerId:this.model.layerId});
      this.layerDot=this.layerButton.children[1];
      this.layerPicker.setOpen(true);
    }
    buildDeleteOverlay(){
      const doc=this.doc,dialog=doc.createElement("dialog");
      dialog.id="geometryDeleteDialog";
      dialog.className="object-delete-dialog";
      dialog.setAttribute("aria-labelledby","geometryDeleteQuestion");
      const form=doc.createElement("form");form.method="dialog";
      const title=doc.createElement("h2");title.id="geometryDeleteQuestion";
      const actions=doc.createElement("div");actions.className="dialog-actions";
      const confirm=doc.createElement("button");confirm.type="submit";
      confirm.value="confirm";confirm.className="danger delete-text";
      const confirmLabel=doc.createElement("span");confirmLabel.textContent="Löschen";
      confirm.append(this.icons.svg("trash",doc),confirmLabel);
      const cancel=doc.createElement("button");cancel.type="submit";
      cancel.value="cancel";cancel.className="secondary";cancel.textContent="Abbrechen";
      actions.append(confirm,cancel);form.append(title,actions);dialog.append(form);
      doc.body.append(dialog);
      this.deleteDialog=dialog;
      const Controller=root.Pin2MapObjectDeleteDialog;
      if(!Controller)throw new Error("Shared object deletion controller missing");
      this.deleteController=new Controller({
        getElement:id=>({
          geometryDeleteDialog:dialog,geometryDeleteTrigger:this.removeButton,
          geometryEditor:this.panel,geometryName:this.nameInput,
          geometryDeleteQuestion:title
        })[id]||doc.getElementById(id),
        getSelectedId:()=>this.model?.id||null,
        onConfirm:id=>{const type=this.type;this.onDelete(type,id);this.close();},
        buttonId:"geometryDeleteTrigger",dialogId:"geometryDeleteDialog",
        panelId:"geometryEditor",headerSelector:".geometry-head",
        nameId:"geometryName",nameLabelId:null,questionId:"geometryDeleteQuestion",
        objectType:()=>this.core.objectType(this.model?.kind==="track"?"track":this.model?.kind==="lake"?"lake":this.type)
      });
      this.deleteController.bind();
    }

    createAreaPopups(){
      const doc=this.doc;
      const menu=doc.createElement("div");menu.id="geometryLayerMenu";
      menu.className="pin-layer-menu hidden";menu.setAttribute("role","listbox");
      menu.setAttribute("aria-label","Flächenebene auswählen");
      this.layerMenu=menu; // shared picker mounts it into the owner's app overlay root
      const note=doc.createElement("section");note.id="geometryMobileNoteEditor";
      note.className="pin-note-editor hidden";note.setAttribute("role","dialog");
      note.setAttribute("aria-modal","true");note.setAttribute("aria-label","Flächen Kommentare");
      const header=doc.createElement("header");header.className="pin-note-editor-header";
      const title=doc.createElement("strong");title.id="geometryNoteEditorTitle";
      const mode=doc.createElement("button");mode.type="button";mode.className="dialog-button pin-note-mode";
      mode.textContent="Ändern";header.append(title,mode);
      const text=doc.createElement("div");text.id="geometryNoteEditorText";
      text.className="note-link-field";text.contentEditable="true";text.setAttribute("role","textbox");
      text.setAttribute("aria-multiline","true");
      text.dataset.placeholder="Notiz eingeben …";text.setAttribute("aria-label","Objektnotizen bearbeiten");
      const foot=doc.createElement("footer");foot.className="pin-note-editor-actions";
      const date=doc.createElement("button");date.id="geometryNoteInsertDate";date.type="button";date.textContent="Datum";
      const time=doc.createElement("button");time.id="geometryNoteInsertTime";time.type="button";time.textContent="Zeit";
      const space=doc.createElement("span");space.className="pin-note-editor-spacer";
      const done=doc.createElement("button");done.id="geometryNoteEditorDone";done.className="dialog-dismiss";done.type="button";done.textContent="Fertig";
      foot.append(date,time,space,done);note.append(header,text,foot);doc.body.append(note);
      this.noteNodes={pinMobileNoteEditor:note,pinNoteEditorTitle:title,pinNoteEditorText:text,
        pinNoteInsertDate:date,pinNoteInsertTime:time,pinNoteEditorDone:done,pinNoteEditorMode:mode};
      if(root.Pin2MapPinNoteEditor){
        this.noteEditor=new root.Pin2MapPinNoteEditor({
          getElement:id=>this.noteNodes[id],document:doc,mobileReadingMode:true,
          onChange:(value,noteLinks)=>{if(this.model){
            this.inlineNotes.setContent(value,noteLinks);this.update({note:value,noteLinks});}},
          onClose:()=>{}
        });
        this.noteEditor.bind();
        this.core.bindNoteLaunch({
          textarea:this.notesInput,expand:this.expandButton,editor:this.noteEditor,
          getName:()=>this.model?.name||"",getFallbackTitle:()=>this.notesLegend.textContent,getNote:()=>this.inlineNotes.note,getNoteLinks:()=>this.model?.noteLinks,
          closeTransient:()=>this.dismissPopup(),tapToExpandOnMobile:true,
          matchMedia:query=>this.doc.defaultView?.matchMedia?.(query)
        });
      }

    }
    dismissPopup(){
      this.popupMode=null;
      this.colorMenu?.classList.add("hidden");
      if(this.layerPicker)this.layerPicker.setOpen(false);
      else if(this.layerMenu)this.layerMenu.classList.add("hidden");
      this.layerButton?.setAttribute("aria-expanded","false");
      // The shared picker exclusively owns filter DOM, rows and state.
    }
    renderTags(){if(this.tagField)this.renderTagSummary(this.tagField,this.model?.tagIds);}
    show(type,item,layers,screen,{showFit=true,draft=null}={}){
      this.close(false);
      this.draft=draft;this.type=type;this.model=item;this.layers=layers.filter(layer=>layer?.id);
      this.panel.classList.remove("is-river");
      // All three geometry types keep the identical shared header, notes
      // and footer; the Pin's Navi/Routing/Meteo/Move are explicit extensions.
      this.panel.setAttribute("aria-label",item.kind==="track"?"Track bearbeiten":type==="river"?"Fluss bearbeiten":"Fläche bearbeiten");
      const kind=item.kind==="track"?"track":item.kind==="lake"?"lake":type==="river"?"river":"area";
      const savedTrack=kind==="track"&&!draft;
      this.panel.classList.toggle("saved-track-editor",savedTrack);
      if(savedTrack&&this.colorButton.parentNode===this.actions){
        this.colorButton.replaceWith(this.reverse);
        this.wiki.replaceWith(this.download);
      }else if(!savedTrack&&this.reverse.parentNode===this.actions){
        this.reverse.replaceWith(this.colorButton);
        this.download.replaceWith(this.wiki);
      }
      this.removeButton.classList.toggle("hidden",Boolean(draft));
      if(draft){
        this.header.append(this.fitArea);
        this.ok.classList.remove("object-dialog-ok");
        this.ok.textContent="Speichern";
        this.ok.title="Track speichern";
      }else{
        this.header.prepend(this.fitArea);
        this.core.configureOk(this.ok,this.icons);
      }
      this.ok.setAttribute("aria-label",draft?"Track speichern":"Dialog schließen");
      this.cancelDraft?.remove();
      if(draft){
        this.cancelDraft=this.makeButton("x","Abbrechen",()=>{if(!this.saving)this.close();},"geometry-draft-cancel");
        this.actions.insertBefore(this.cancelDraft,this.ok);
      }
      this.core.configureName({legend:this.legend,input:this.nameInput,type:kind,name:item.name,categoryId:item.categoryId});
      this.core.configureNotes({legend:this.notesLegend,type:kind});
      this.core.mountDeleteSymbol(this.removeButton,kind,this.doc,this.icons);
      this.notesRow.classList.remove("hidden");
      this.expandButton.classList.remove("hidden");
      const inheritedColor=this.layers.find(l=>l.id===item.layerId)?.color||"#a4b0bd";
      this.layerDot.style.backgroundColor=inheritedColor;
      this.colorDot.style.backgroundColor=item.color||inheritedColor;
      this.nativeColor.value=/^#[0-9a-f]{6}$/i.test(item.color||"")?item.color:inheritedColor;
      this.colorButton.title=item.color?"Objektfarbe: "+item.color:"Objektfarbe auswählen";
      this.layerButton.setAttribute("aria-label","Ebene: "+(this.layers.find(l=>l.id===item.layerId)?.name||"Privat"));
      this.nameInput.value=item.name||"";
      this.inlineNotes.setContent(item.note,item.noteLinks);
      const noteType=kind==="track"?"Track-Notizen":this.notesLegend.textContent;
      this.noteNodes.pinMobileNoteEditor.setAttribute("aria-label",noteType);
      this.noteNodes.pinNoteEditorText.setAttribute("aria-label",noteType+" bearbeiten");
      this.renderTags();
      this.panel.classList.remove("hidden");
      this.fitArea.classList.toggle("hidden",!this.onFitArea||!showFit);
      this.reposition(screen);
      this.removeButton.classList.remove("river-remove");
    }
    reposition(screen){
      if(!this.model||this.panel.classList.contains("hidden")||!screen)return;
      const app=this.doc.getElementById("app");
      const rect=app.getBoundingClientRect();
      const Positioner=root.Pin2MapPinPanelPositioner||
        (typeof require==="function"?require("./pin-panel-positioner.js"):null);
      if(!Positioner?.clampedObjectAnchor)
        throw new TypeError("Shared object dialog anchor must be loaded");
      const geometry=Positioner.clampedObjectAnchor({
        point:{x:screen.x,y:screen.y},mapRect:rect,appRect:rect,
        panelWidth:this.panel.offsetWidth,panelHeight:this.panel.offsetHeight,
        viewportWidth:this.doc.defaultView.innerWidth,
        viewportHeight:this.doc.defaultView.innerHeight
      });
      const centered=Number.isFinite(screen.centerX);
      const left=centered?Math.max(8,Math.min(screen.centerX-rect.left-geometry.panel.width/2,
        rect.width-geometry.panel.width-8)):geometry.panel.left;
      const tipLeft=centered?Math.max(12,Math.min(screen.x-rect.left-left,geometry.panel.width-12)):geometry.tip.left;
      this.panel.style.left=left+"px";
      this.panel.style.top=geometry.panel.top+"px";
      this.tip.style.left=tipLeft+"px";
      // CSS bottom:-14px attaches the 15px triangle to the LIVE panel edge.
      // Never use a stale offsetHeight from before the final browser layout.
      this.tip.style.top="";
      this.tip.classList.remove("hidden");
    }
    close(notify=true){
      this.trackAnchor=null;this.trackCenter=null;
      if(notify)this.onClose();
      this.dismissPopup();
      this.deleteController?.close();
      if(this.noteEditor?.open)this.noteEditor.close();
      this.panel.classList.add("hidden");
      this.fitArea.classList.add("hidden");
      this.tip?.classList.add("hidden");
      this.model=null;this.type=null;this.draft=null;
    }
  }
  root.Pin2MapGeometryEditor=GeometryEditor;
  if(typeof module!=="undefined"&&module.exports)module.exports=GeometryEditor;
})(typeof window!=="undefined"?window:globalThis);
