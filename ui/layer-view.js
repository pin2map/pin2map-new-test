"use strict";
/* The layer list uses the SAME list-dialog core as Favorites.
 * This view delegates every state mutation to injected application ports. */
(function(root){
 const Core=root.Pin2MapListDialogCore||
  (typeof require==="function"?require("./list-dialog-core.js"):null);
 const objectIcons=()=>root.Pin2MapObjectTypeIcons||
  (typeof require==="function"?require("./object-type-icons.js"):null);
 const filter=root.Pin2MapPinFilter||
  (typeof require==="function"?require("../domain/pin-filter.js"):null);
 const OBJECT_TYPES=[["pins","Pins","pin"],["areas","Flächen","area"],
  ["waters","Gewässer","river"],["tracks","Tracks","track"]];
 class LayerView extends Core{
  constructor({getElement,document,onVisibility,onDelete,onRename=()=>{},
   onCreate=()=>{},onChooseLayer=()=>{},onOpenRoutingSet=()=>{},onAddLayer=()=>false,onDeleteContents=null,onDeleteLayer=null,onMergeRequest=()=>{},
   onVisibilityCycle=()=>{},onReorder=()=>{},onObjectVisibility=()=>{},
   getPalette=()=>[],getSuggestedName=()=>"Ebene 1",getNextIndex=()=>0,
   onClose=()=>{},onOpen=()=>{}}){
   super({getElement,document,icons:root.Pin2MapIcons||{
    mount:(button,icon)=>{button.textContent=icon;}
   },panelId:"layersPanel",listId:"layersList",searchId:"layersSearch",
     clearId:"layersSearchClear"});
   this.onVisibility=onVisibility;this.onDelete=onDelete;
   this.onRename=onRename;this.onCreate=onCreate;
   this.onChooseLayer=onChooseLayer;this.onOpenRoutingSet=onOpenRoutingSet;this.onAddLayer=onAddLayer;
   this.onDeleteContents=onDeleteContents||onDelete;
   this.onDeleteLayer=onDeleteLayer||onDelete;
   this.onMergeRequest=onMergeRequest;this.onVisibilityCycle=onVisibilityCycle;
   this.onReorder=onReorder;this.onObjectVisibility=onObjectVisibility;this.getPalette=getPalette;
   this.getSuggestedName=getSuggestedName;this.getNextIndex=getNextIndex;
   this.onClose=onClose;this.onOpen=onOpen;
   this.selectedIds=new Set();this.mergeMode=false;
   this.counts={};this.geometryCounts={};this.selectedLayerId=null;
   this.visibilityCycle=0;this.originalVisibility=null;
   this.el("layerEditor")?.addEventListener("close",()=>{
    if(!this.el("layerEditor").open){this.mode=null;this.index=null;}
   });
   const mergeDialog=this.el("layerMergeDialog");
   let backdropDown=false;
   const onBackdrop=event=>{
    if(event.target!==mergeDialog)return false;
    const box=mergeDialog.getBoundingClientRect();
    return event.clientX<box.left||event.clientX>=box.right||
     event.clientY<box.top||event.clientY>=box.bottom;
   };
   mergeDialog?.addEventListener("pointerdown",event=>{backdropDown=onBackdrop(event);});
   mergeDialog?.addEventListener("click",event=>{
    if(backdropDown&&onBackdrop(event))mergeDialog.close();
    backdropDown=false;
   });
   this.el("layersVisibilityCycle")?.addEventListener("click",()=>this.cycleVisibility());
   if(this.el("layersSearch")&&this.el("layersSearchClear"))this.bindFilter();
   // Other map overlays can hide our panel. Mirror that close into the
   // shared controller so the next opening cannot be mistaken for a toggle-off.
   const Observer=document.defaultView?.MutationObserver;
   if(Observer&&this.el("layersPanel")){
    this.visibilityObserver=new Observer(()=>{
     if(this.el("layersPanel").classList.contains("hidden")){
        this.start(null);
        this.closeMergeDialog();
        this.open=false;this.mergeMode=false;
        this.stopViewport();
        this.selectedIds.clear();
        this.el("layersButton")?.setAttribute("aria-expanded","false");
        this.el("layersButton")?.setAttribute("aria-pressed","false");
      }
    });
    this.visibilityObserver.observe(this.el("layersPanel"),
      {attributes:true,attributeFilter:["class"]});
   }
  }
  show(){
   this.open=true;this.mode=null;this.index=null;
   this.watchViewport();
   this.mergeMode=false;this.selectedIds.clear();
   this.resetVisibilityCycle();
   this.el("layersPanel").classList.remove("hidden");
   this.el("layersButton")?.setAttribute("aria-expanded","true");
   this.el("layersButton")?.setAttribute("aria-pressed","true");
   this.render();
   this.onOpen();
   this.el("layersClose")?.focus?.({preventScroll:true});
  }
  close(){
   this.start(null);
   this.closeMergeDialog();
   this.open=false;this.mode=null;this.index=null;this.mergeMode=false;
   this.stopViewport();
   this.el("layersPanel").classList.add("hidden");
   this.el("layersButton")?.setAttribute("aria-expanded","false");
   this.el("layersButton")?.setAttribute("aria-pressed","false");
   this.selectedIds.clear();
   this.keepEditorVisible();
   this.onClose();
  }
  toggle(){this.open?this.close():this.show();}
  beginMerge(){
   if(this.mergeMode){this.cancelMerge();return;}
   if(this.values.filter(layer=>layer.id!=="private").length===0||this.values.length<2)return;
   this.mergeMode=true;this.mode=null;this.index=null;this.render();
  }
  cycleVisibility(){
   if(!this.values.length)return;
   if(this.visibilityCycle===0)
     this.originalVisibility=Object.fromEntries(this.values.map(l=>[l.id,!!l.visible]));
   this.visibilityCycle=(this.visibilityCycle%4)+1;
   const next=Object.fromEntries(this.values.map(l=>[l.id,
     this.visibilityCycle===1?!this.originalVisibility[l.id]:
     this.visibilityCycle===2?true:this.visibilityCycle===3?false:
     this.originalVisibility[l.id]]));
   this.onVisibilityCycle(next);
   if(this.visibilityCycle===4){this.visibilityCycle=0;this.originalVisibility=null;}
  }
  resetVisibilityCycle(){this.visibilityCycle=0;this.originalVisibility=null;}
  closeMergeDialog(){
   const dialog=this.el("layerMergeDialog");
   if(dialog?.open)dialog.close();
  }
  cancelMerge(){
   this.closeMergeDialog();
   this.mergeMode=false;this.selectedIds.clear();this.render();
  }
  mergeParticipants(){
   return this.values.filter(layer=>this.selectedIds.has(layer.id));
  }
  canChooseMergeTarget(){
   const participants=this.mergeParticipants();
   return this.mergeMode&&participants.length>=2&&participants.some(layer=>layer.id!=="private");
  }
  updateAddLayerAvailability(){
   const add=this.el("addLayer");
   if(!add)return;
   add.disabled=this.mergeMode&&!this.canChooseMergeTarget();
   add.setAttribute("aria-disabled",String(add.disabled));
  }
  openMergeDialog(){
   if(!this.canChooseMergeTarget())return false;
   const participants=this.mergeParticipants();
   return this.chooseTarget({
    title:"Ebenen zusammenführen",
    prompt:"Alle Objekte aus den markierten Ebenen verschieben in:",
    layers:participants.filter(layer=>layer.id!=="private"),
    note:participants.some(layer=>layer.id==="private")?
     "„Privat“ bleibt als leere, geschützte Systemebene erhalten.":"",
    action:"Zusammenführen",onConfirm:id=>this.confirmMerge(id)
   });
  }
  chooseMoveTarget(count,onConfirm){
   return this.chooseTarget({
    title:"Objekte verschieben",prompt:count+" gefundene Objekte verschieben in:",
    layers:this.values,action:"Verschieben",onConfirm,allowNew:true
   });
  }
  chooseTarget({title,prompt,layers,note,action,onConfirm,allowNew=false}){
   const dialog=this.el("layerMergeDialog");
   const heading=this.doc.createElement("h2");
   heading.id="layerMergeTitle";heading.tabIndex=-1;heading.textContent=title;
   const header=this.doc.createElement("header");
   header.append(heading);
   if(!allowNew)header.append(this.button("x","Schließen",()=>this.closeMergeDialog(),"close"));
   const form=this.doc.createElement("form");
   if(allowNew)form.className="layer-target-form";
   const choices=this.doc.createElement("fieldset");
   const legend=this.doc.createElement("legend");
   legend.textContent=prompt;
   choices.append(legend);
   let target=null,draft=null;
   const actions=this.doc.createElement("div");actions.className="layer-editor-actions";
   const draftId=Symbol("new layer");
   const confirm=this.labeledButton(action,()=>{
    if(target&&onConfirm(target,target===draftId?draft:null)!==false)this.closeMergeDialog();
   });
   confirm.classList.add("layer-editor-primary");confirm.disabled=true;
   const rows=this.doc.createElement("div");
   rows.className="layer-target-rows";choices.append(rows);
   const row=layer=>{
    const label=this.doc.createElement("label");
    const option=this.doc.createElement("input");option.type="radio";option.name="layerMergeTarget";
    option.value=layer.id===draftId?"":layer.id;option.checked=target===layer.id;
    option.addEventListener("change",()=>{
     if(option.checked){target=layer.id;confirm.disabled=false;}
    });
    const color=this.doc.createElement("span");color.className="layer-merge-color";
    color.style.backgroundColor=layer.color;
    const name=this.doc.createElement("span");name.textContent=layer.name;
    label.append(option,color,name);
    return label;
   };
   const update=query=>rows.replaceChildren(...Core.search(draft?[...layers,draft]:layers,query,item=>item.name).map(({item})=>row(item)));
   if(allowNew){
    const search=this.doc.createElement("input");search.type="search";
    search.placeholder="Ebenen suchen";search.setAttribute("aria-label","Ebenen suchen");
    search.addEventListener("input",()=>update(search.value));
    choices.insertBefore(search,rows);
    form.append(choices,this.labeledButton("+ Neue Ebene anlegen",()=>this.start("new",null,(name,color,index)=>{
     draft={id:draftId,name,color,index};target=draft.id;
     search.value="";update("");confirm.disabled=false;
    }),"layer-target-create"));
   }else form.append(choices);
   update("");
   form.addEventListener("submit",event=>event.preventDefault());
   if(note){
    const message=this.doc.createElement("p");message.className="settings-help";
    message.textContent=note;form.append(message);
   }
   actions.append(confirm,this.labeledButton("Abbrechen",()=>this.closeMergeDialog()));
   dialog.replaceChildren(header,form,actions);
   dialog.showModal();
   heading.focus({preventScroll:true});
   return true;
  }
  confirmMerge(targetId){
   const participants=this.mergeParticipants();
   if(!this.canChooseMergeTarget()||targetId==="private"||
    !participants.some(layer=>layer.id===targetId))return false;
   if(this.onMergeRequest([...this.selectedIds],targetId)===false)return false;
   this.cancelMerge();
   return true;
  }
  footerAction(){
   if(this.mergeMode)return this.openMergeDialog();
   if(!this.onAddLayer())this.start("new");
   return true;
  }
  footerCancel(){
   if(this.mergeMode){this.cancelMerge();return;}
   this.close();
  }
  start(mode,index=null,onCreate=this.onCreate){
   const dialog=this.el("layerEditor");
   if(!mode){
    this.mode=null;this.index=null;
    if(dialog?.open)dialog.close();
    return;
   }
   this.mode=mode;this.index=index;
   const layer=this.values[index],creating=mode==="new";
   const heading=this.doc.createElement("h2");
   heading.id="layerEditorTitle";heading.tabIndex=-1;heading.setAttribute("autofocus","");
   heading.textContent=creating?"Neue Ebene":mode==="delete"?"Was möchtest du löschen?":"Ebene bearbeiten";
   const header=this.doc.createElement("header");header.append(heading,
    this.button("x","Schließen",()=>this.start(null),"close"));
   dialog.replaceChildren(header);
   const actions=this.doc.createElement("div");actions.className="layer-editor-actions";
   const cancel=this.labeledButton("Abbrechen",()=>this.start(null));
   if(mode==="delete"){
    const counts=this.geometryCounts[layer.id]||{};
    const savedRoutes=this.routingSets?.filter(route=>route.layerId===layer.id).length||0;
    const total=(this.counts[layer.id]||0)+(counts.areas||0)+(counts.waters||0)+(counts.tracks||0)+savedRoutes;
    const message=this.doc.createElement("p");
    message.className="settings-help";
    message.textContent='Die Ebene „'+layer.name+'“ enthält '+total+' Objekte.';
    const removeContents=this.deleteButton("Nur die "+total+" Objekte",()=>{
     this.start(null);this.onDeleteContents(layer.id);
    });
    actions.classList.add("layer-editor-delete-actions");
    actions.append(removeContents);
    if(layer.id!=="private")actions.append(this.deleteButton("Die gesamte Ebene",()=>{
     this.start(null);this.onDeleteLayer(layer.id);
    }));
    actions.append(cancel);dialog.append(message,actions);
   }else{
    const input=this.doc.createElement("textarea");input.rows=2;
    input.id="layerNameDraft";input.maxLength=120;input.className="settings-field";
    input.setAttribute("aria-label","Name der Ebene");
    const nameLabel=this.doc.createElement("label");
    nameLabel.htmlFor=input.id;nameLabel.className="settings-field-label";nameLabel.textContent="Name";
    input.value=creating?this.getSuggestedName():layer.name;
    input.readOnly=layer?.id==="private";
    if(!input.readOnly)input.addEventListener("click",()=>input.select(),{once:true});
    const palette=this.doc.createElement("div");palette.className="layer-editor-palette";
    const colorLabel=this.doc.createElement("div");
    colorLabel.id="layerColorLabel";colorLabel.className="settings-field-label";colorLabel.textContent="Ebenenfarbe";
    palette.setAttribute("role","group");palette.setAttribute("aria-labelledby",colorLabel.id);
    const colors=this.getPalette();
    let paletteIndex=creating?this.getNextIndex():layer.paletteIndex??0;
    let color=creating?colors[paletteIndex]:layer.color;
    const chosen=colors.indexOf(color);
    const dots=colors.map((value,i)=>{
     const dot=this.button(null,"Farbe "+(i+1),()=>{
      color=value;paletteIndex=i;
      for(const [j,button] of dots.entries())button.setAttribute("aria-pressed",String(j===i));
     },"layer-palette-dot");
     dot.style.backgroundColor=value;
     const mark=this.doc.createElement("span");mark.className="layer-palette-check";mark.setAttribute("aria-hidden","true");
     if(this.icons.svg)mark.append(this.icons.svg("check",this.doc));
     dot.append(mark);
     dot.setAttribute("aria-pressed",String(i===chosen));
     return dot;
    });
    palette.append(...dots);
    const confirm=this.labeledButton(creating?"Erstellen":"OK",()=>{
     const name=input.value.trim().replace(/\r?\n/g," ");
     if(!name){input.focus();return;}
     this.start(null);
     if(creating){this.el("layersList").scrollTop=0;onCreate(name,color,paletteIndex);}
     else this.onRename(layer.id,layer.id==="private"?"Privat":name,color,paletteIndex);
    });
    input.addEventListener("keydown",event=>{
     if(event.key==="Enter"){event.preventDefault();confirm.click();}
    });
    confirm.classList.add("layer-editor-primary");
    dialog.append(nameLabel,input,colorLabel,palette);
    if(!creating)dialog.append(this.deleteButton("Löschen …",()=>this.start("delete",index)));
    actions.append(confirm,cancel);dialog.append(actions);
   }
   if(!dialog.open)dialog.showModal();
   const nameDraft=dialog.querySelector("#layerNameDraft");
   if(nameDraft)nameDraft.style.height=Math.max(nameDraft.offsetHeight,nameDraft.scrollHeight+2)+"px";
   heading.focus({preventScroll:true});
  }
  deleteButton(label,action){
   const button=this.button(null,label,action,"settings-text-action settings-delete layer-editor-delete");
   if(this.icons.svg)button.append(this.icons.svg("trash",this.doc));
   button.append(label);
   return button;
  }
  render({layers=this.values,counts=this.counts||{},
    geometryCounts=this.geometryCounts||{},routingSets=this.routingSets||[],selectedLayerId=this.selectedLayerId??null}={}){
   // Private is always the first UI row, independent of any historical
   // project order. Do not mutate/sort the persisted project array.
   layers=[...layers].sort((a,b)=>a.id==="private"?-1:b.id==="private"?1:0);
   this.values=layers;this.counts=counts;this.geometryCounts=geometryCounts;this.routingSets=routingSets;
   this.selectedLayerId=selectedLayerId;
   const list=this.el("layersList"),select=this.el("pinLayer");
   if(!list||!select)return;
   const previous=select.value;
   const scroll=list.scrollTop;
   list.replaceChildren();select.replaceChildren();
   const maxCount=layers.reduce((max,layer)=>Math.max(max,counts[layer.id]||0,
    ...OBJECT_TYPES.map(([kind])=>geometryCounts[layer.id]?.[kind]||0)),0);
   list.style.setProperty("--layer-count-ch",String(Math.max(2,String(maxCount).length))+"ch");
   for(const layer of layers){
    const option=this.doc.createElement("option");
    option.value=layer.id;option.textContent=layer.name;select.append(option);
   }
   select.value=selectedLayerId??previous;
   if(this.el("layersSearchClear"))this.configureFilter();
   const matches=Core.search(layers,this.mergeMode?"":this.searchText,l=>l.name);
    const cycleButton=this.el("layersVisibilityCycle");
    if(cycleButton){
      const [state,icon]=[
       ["Wie ursprünglich ausgewählt","eye-original"],
       ["Ursprüngliche Auswahl umgekehrt","eye-inverted"],
       ["Alle eingeblendet","eye-all-on"],["Alle ausgeblendet","eye-all-off"],
       ["Wie ursprünglich ausgewählt","eye-original"]
      ][this.visibilityCycle];
      const label="Sichtbarkeit: "+state;
      cycleButton.setAttribute("aria-label",label);cycleButton.title=label;
      const status=this.el("layersVisibilityStatus");
      if(status&&this.icons.svg){
       this.icons.mount(cycleButton,icon);
       status.textContent=label;
       const symbol=cycleButton.querySelector("svg").getBoundingClientRect();
       status.style.setProperty("--layer-visibility-inset",
        Math.max(0,symbol.left-status.getBoundingClientRect().left)+"px");
      }
      cycleButton.disabled=this.mergeMode;
    }
   const help=this.el("layersReorderHelp");
   if(help){
    help.textContent=this.mergeMode?"Mindestens zwei Ebenen zum Zusammenführen markieren.":
     "1 Sek. halten zum Verschieben. Symbol zum Zusammenführen.";
    help.title=help.textContent;
   }
   if(!matches.length){
    const empty=this.doc.createElement("p");empty.className="favorites-empty";
    empty.textContent=layers.length?"Keine passenden Ebenen gefunden.":"Keine Ebenen vorhanden.";
    list.append(empty);
   }
   for(const {item:layer,index} of matches){
    const id=layer.id,privateLayer=id==="private";
    const leading=this.doc.createElement("div");leading.className="layer-leading";
    const eye=this.button(layer.visible?"eye":"eye-off",
     layer.visible?"Ebene ausblenden":"Ebene einblenden",
     ()=>{this.resetVisibilityCycle();this.onVisibility(id,!layer.visible);},"favorite-icon layer-eye"+(layer.visible?" is-visible":" is-invisible"));
    eye.disabled=this.mergeMode;
    leading.append(eye);
    const color=layer.color||"#ffffff";
    if(this.mergeMode){
     const circle=this.doc.createElement("label");
     circle.className="layer-color-checkbox";
     circle.style.setProperty("--layer-color",color);
     const check=this.doc.createElement("input");check.type="checkbox";
     check.className="layer-merge-check";check.checked=this.selectedIds.has(id);
     check.setAttribute("aria-label",layer.name+" zum Zusammenführen auswählen");
     check.addEventListener("change",()=>{
      if(check.checked)this.selectedIds.add(id);
      else this.selectedIds.delete(id);
      this.updateAddLayerAvailability();
     });
     circle.append(check);leading.append(circle);
    }else{
     const edit=this.button("pencil-line","Ebene bearbeiten",
      ()=>this.start(privateLayer?"private-color":"rename",index),"favorite-icon favorite-edit layer-edit");
     edit.style.setProperty("--layer-color",color);
     const hex=color.match(/^#([0-9a-f]{6})$/i)?.[1];
     if(hex){
      const channels=hex.match(/../g).map(channel=>parseInt(channel,16));
      const [red,green,blue]=channels.map(value=>{
       const unit=value/255;
       return unit<=0.04045?unit/12.92:((unit+0.055)/1.055)**2.4;
      });
      const luminance=0.2126*red+0.7152*green+0.0722*blue;
      const ink=luminance>0.179?"#172b49":"#fff";
      const darken=amount=>"rgb("+channels.map(value=>Math.round(value*amount)).join(", ")+")";
      const reference=hex.toLowerCase()==="2196f3";
      edit.style.setProperty("--layer-edit-ink",ink);
      edit.style.setProperty("--layer-edit-hover",reference?"#126cb1":darken(luminance>0.5?0.54:0.7));
      edit.style.setProperty("--layer-edit-hover-border",reference?"#0f5189":darken(0.54));
     }
     leading.append(edit);
    }
    const grid=this.doc.createElement("div");grid.className="layer-type-grid";
    const counts={...this.geometryCounts[id],pins:this.counts[id]||0};
    for(const [kind,label,icon] of OBJECT_TYPES){
     const count=counts[kind]||0;
     const enabled=filter.showsObject(layer,kind);
     const control=this.button(null,label+": "+count,()=>this.onObjectVisibility(id,kind),"layer-type-button");
     control.disabled=this.mergeMode||count===0;
     control.setAttribute("aria-pressed",String(enabled));
     const number=this.doc.createElement("span");number.className="layer-type-count";number.textContent=String(count);
     control.classList.toggle("layer-type-empty",count===0);
     control.append(icon==="track"?this.icons.svg("route",this.doc):objectIcons().element(icon,this.doc,this.icons),number);
     grid.append(control);
    }
    const row=this.row({name:layer.name,iconLeft:leading,
     onChoose:()=>{if(!this.mergeMode)this.onChooseLayer(id);},
     selectedMode:this.mode,selectedIndex:index,itemId:id,chooseOnRow:false});
    row.querySelector(".favorite-date").remove();
    row.classList.add("layer-card");
    row.classList.toggle("layer-is-hidden",!layer.visible);
    const name=row.querySelector(".favorite-name");
    const nameText=this.doc.createElement("span");
    nameText.className="layer-card-title";nameText.textContent=layer.name;
    name.replaceChildren(nameText);
    name.disabled=this.mergeMode;
    row.append(grid);
    list.append(row);
    if(!this.mergeMode){
     for(const set of routingSets.filter(item=>item.layerId===id)){
      const open=this.labeledButton(set.name,()=>this.onOpenRoutingSet(set.id),"layer-routing-set");
      open.title="Routing-Set öffnen · "+set.name;
      row.querySelector(".list-dialog-details").append(open);
     }
    }
   }
   list.scrollTop=scroll;
   if(!this.mergeMode&&!this.mode&&!this.searchText)
     this.wireReorder({activation:"longpress",holdMs:1000,handle:"row",moveCard:true,allow:id=>id!=="private",
       onMove:(from,to)=>this.onReorder(from,to)});
   const unite=this.el("layersUnite");
   const shown=layers.length>=2&&layers.some(layer=>layer.id!=="private");
   if(unite){
    unite.classList.remove("hidden");
    unite.disabled=!shown;
    Core.toggleButton(unite,this.mergeMode);
    unite.setAttribute("aria-disabled",String(!!unite.disabled));
   }
   // Filter reset retains its own location and meaning in every mode.
   const add=this.el("addLayer"),cancel=this.el("layersCloseBottom");
   if(add){
    add.textContent=this.mergeMode?"Zusammenführen":"+ Ebene hinzufügen";
    this.updateAddLayerAvailability();
   }
   if(cancel){
    cancel.textContent="Abbrechen";
    cancel.title=this.mergeMode?"Zusammenführen abbrechen":"Ebenendialog schließen";
    cancel.setAttribute("aria-label",cancel.title);
   }
   if(this.el("layersPanel"))this.finishRender(null);
  }
 }
 root.Pin2MapLayerView=LayerView;
 if(typeof module!=="undefined"&&module.exports)module.exports=LayerView;
})(typeof window!=="undefined"?window:globalThis);
