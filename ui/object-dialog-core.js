"use strict";
/* Shared visual/interaction contract for the five editable map object dialogs.
 * Type identity is read from the SEARCH chooser, never duplicated here.
 * No project mutation, maps, networking or storage in this module. */
(function(root){
 class ObjectDialogCore{
  static descriptor(type){
   if(type==="track")return {id:"track",label:"Track",icon:"route",asset:null};
   const id=type==="lake"?"lake":type==="river"?"river":type==="area"?"area":"pin";
   const objectIcons=root.Pin2MapObjectTypeIcons||
    (typeof require==="function"?require("./object-type-icons.js"):null);
   const choice=objectIcons.descriptor(id);
   if(!choice)throw new Error("Missing canonical object symbol for "+id);
   return {id,label:({pin:"Pin",area:"Gebiet",lake:"See",river:"Fluss"})[id],
    icon:choice.icon||null,asset:choice.asset||null};
  }
  static objectType(type){return type==="track"?"Track":type==="area"?"Fläche":type==="lake"?"See":type==="river"?"Fluss":"Pin";}
  static setOpened(button,open){
   if(!button)return;
   button.setAttribute("aria-expanded",String(Boolean(open)));
   button.classList.toggle("is-active",Boolean(open));
  }
  static roundAction(button,icon,label,role="neutral",icons=root.Pin2MapIcons){
   button.classList.add("p2m-icon-control","object-context-action");
   button.dataset.actionRole=role;
   button.replaceChildren(icons.svg(icon,button.ownerDocument));
   button.title=label;
   button.setAttribute("aria-label",label);
   return button;
  }
  static configureOk(button,icons=root.Pin2MapIcons){
   if(!button)return;
   button.replaceChildren(icons.svg("check",button.ownerDocument));
   button.classList.add("object-dialog-ok");
   button.title="Dialog schließen";
   button.setAttribute("aria-label","Dialog schließen");
  }
  static configureSurface(panel,header,notes,footer){
   panel.classList.add("object-editor");
   header?.classList.add("object-editor-head");
   notes?.classList.add("object-editor-notes");
   footer?.classList.add("object-editor-actions");
  }
  static mountDeleteSymbol(button,type,doc,icons){
   const expanded=button.getAttribute?.("aria-expanded")||"false";
   button.replaceChildren();
   button.classList.add("object-delete-trigger");
   const holder=doc.createElement("span");
   holder.className="object-delete-art";
   holder.append(icons.svg("trash",doc));
   button.append(holder);
   button.setAttribute("aria-label",this.objectType(type)+" löschen");
   button.setAttribute("title",this.objectType(type)+" löschen");
   button.setAttribute("aria-haspopup","dialog");
   button.setAttribute("aria-expanded",expanded);
  }
  static makeNotes(doc,{type}){
   const note=doc.createElement("fieldset");note.className="object-editor-notes";
   const legend=doc.createElement("legend");
   legend.className="object-editor-notes-legend";
   const input=doc.createElement("div");
   input.className="object-editor-notes-input note-link-field";
   const Editor=root.Pin2MapPinNoteEditor||(typeof require==="function"?require("./pin-note-editor.js"):null);
   const editor=Editor.bindInline(input,doc);
   note.append(legend,input);
   this.configureNotes({legend,type});
   return {note,legend,input,editor};
  }
  static configureNotes({legend,type}){
   const labels={pin:"Pin Notizen",area:"Flächen Notizen",lake:"See Notizen",river:"Fluss Notizen",track:"Track-Notizen"};
   legend.textContent=labels[type]||"Notizen";
  }
  static bindNoteLaunch({textarea,editor,getName,getNote,getObject,saveImages,getFallbackTitle=()=>"Pin Notizen",getNoteLinks=()=>[],closeTransient=()=>{},matchMedia}){
   if(getObject&&root.Pin2MapNoteImageSlots&&root.Pin2MapNoteImages){
    editor.gallery=new root.Pin2MapNoteImages({editor,textarea,getObject,saveImages,closeTransient});
   }
   textarea.tabIndex=0;
   textarea.setAttribute("role","group");
   textarea.setAttribute("aria-label","Notiz-Anzeige. Editor öffnen mit Eingabe oder Leertaste.");
   textarea.setAttribute("aria-keyshortcuts","Enter Space");
   const doc=textarea.ownerDocument;
   const selected=()=>{
    const selection=doc.getSelection();
    // ProseMirror also creates hidden ranges for whole-node selections.
    return selection&&!selection.isCollapsed&&textarea.contains(selection.anchorNode)&&
      !textarea.classList.contains("ProseMirror-hideselection");
   };
   const open=(keyboard=false)=>{
    if(editor.open)return;
    closeTransient();
    const mobile=matchMedia?.("(max-width: 700px), (pointer: coarse)")?.matches;
    editor.show({name:getName(),fallbackTitle:getFallbackTitle(),note:getNote(),noteLinks:getNoteLinks(),
     desktop:!mobile,returnFocus:keyboard?textarea:null});
   };
   let press=null,timer;
   const stationary=(start,x,y)=>start&&!start.moved&&Date.now()-start.time<=500&&
     start.top===textarea.scrollTop&&Math.hypot(x-start.x,y-start.y)<=8;
   textarea.addEventListener("pointerdown",event=>{
    clearTimeout(timer);press=null;
    const edge=textarea.getBoundingClientRect().left+textarea.clientWidth;
    if(event.button===0&&event.isPrimary&&event.clientX<edge&&!event.target.closest?.("a"))
     press={type:event.pointerType,x:event.clientX,y:event.clientY,top:textarea.scrollTop,time:Date.now()};
   });
   textarea.addEventListener("pointermove",event=>{
    if(press&&Math.hypot(event.clientX-press.x,event.clientY-press.y)>8)press.moved=true;
   });
   textarea.addEventListener("pointercancel",()=>{press=null;});
   textarea.addEventListener("touchend",event=>{
    const start=press;
    if(start?.type!=="touch")return;
    press=null;
    const touch=event.changedTouches[0];
    if(event.defaultPrevented||event.touches.length||event.changedTouches.length!==1||
       event.target.closest?.("a")||selected()||!stationary(start,touch.clientX,touch.clientY))return;
    // Standalone iPad WebKit can omit the compatibility click on empty notes.
    event.preventDefault();
    open();
   },{passive:false});
   textarea.addEventListener("click",event=>{
    const start=press;press=null;
    if(event.defaultPrevented||event.target.closest?.("a")||selected()||event.detail>1||
       !stationary(start,event.clientX,event.clientY))return;
    if(start.type==="mouse"&&String(getNote()??"").trim())timer=setTimeout(()=>{if(!selected()&&textarea.getClientRects().length)open();},260);
    else open();
   });
   textarea.addEventListener("keydown",event=>{
    if(event.target!==textarea||!["Enter"," "].includes(event.key))return;
    event.preventDefault();open(true);
   });
  }
  static createFooter(doc,actions){
   const footer=doc.createElement("div");footer.className="object-editor-actions";
   this.arrangeFooter(footer,actions);
   return footer;
  }
  static arrangeFooter(footer,{remove,layer,wiki,routing=null,meteo=null,ok}){
   // One footer ordering contract, with two Pin-only extensions.
   for(const node of [remove,layer,routing,wiki,meteo,ok])
    if(node)footer.append(node);
  }
  static configureName({legend,input,type,name,categoryId}){
   const labels={pin:"Pin Name",area:"Flächenname",lake:"Seename",river:"Flussname",track:"Track-Name"};
   const category=categoryId&&root.Pin2MapAreaHierarchy?.categoryLabel(categoryId);
   const label=category||labels[type]||"Name";
   if(legend)legend.textContent=label;
   input.setAttribute?.("aria-label",category||(type==="pin"?label:"Objektname"));
   if(name!==undefined)input.value=String(name??"");
  }
  static positionBelowAnchor(action,screen,rect){
   const half=action.offsetWidth/2;
   const left=Math.max(rect.left+half+8,Math.min(screen.x,rect.right-half-8));
   const below=(screen.labelBottom??screen.y+13)+6;
   const top=Math.max(rect.top+8,Math.min(below,rect.bottom-action.offsetHeight-8));
   action.style.left=left+"px";
   action.style.top=top+"px";
  }

  /* One viewport-clamped surface layout for every object layer chooser.
   * External map geometry, note heights and map layers never determine the
   * size of the chooser. Only the owner panel, viewport and row count do.
   * The geometry editor's menu is contained in its panel; the Pin menu
   * uses the same sizing policy but is anchored beside the panel. */
  static layerMenuLayout({panel,trigger,viewport,contained=false,visibleRows=0,header=null,footer=null}){
   const margin=12,gap=8;
   const left=viewport.left||0,top=viewport.top||0;
   const right=left+viewport.width,bottom=top+viewport.height;
   const panelLeft=Math.max(left+margin,panel.left);
   const panelRight=Math.min(right-margin,panel.right??panel.left+panel.width);
   const width=Math.max(0,Math.min(390,viewport.width-2*margin,
    contained?Math.max(0,panel.width-20):390,
    contained?Math.max(0,panelRight-panelLeft):390));
   // The title and footer are HARD boundaries, even for long layer lists.
   const popupTop=Math.max(top+margin,panel.top+gap,(header?.bottom??panel.top)+gap);
   const popupBottom=Math.min(bottom-margin,panel.bottom-gap,(footer?.top??panel.bottom)-gap);
   const ownerRoom=Math.max(0,popupBottom-popupTop);
   // When the keyboard or a stale visual viewport leaves no room inside the
   // editor, keep the layer selector usable inside the CURRENT visual viewport.
   const cramped=ownerRoom<44;
   const bottomEdge=cramped?bottom-margin:popupBottom;
   const height=Math.min(
    cramped?Math.max(0,bottom-top-2*margin):ownerRoom,
    Math.min(460,14+43*Math.max(1,visibleRows)));
   const x=Math.max(panelLeft,Math.min(panel.left+(panel.width-width)/2,panelRight-width));
   return {left:x,top:bottomEdge-height,width,height};
  }

 }
 root.Pin2MapObjectDialogCore=ObjectDialogCore;
 if(typeof module!=="undefined"&&module.exports)module.exports=ObjectDialogCore;
})(typeof window!=="undefined"?window:globalThis);
