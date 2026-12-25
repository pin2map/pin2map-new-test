"use strict";
/* Shared visual/interaction contract for the four editable map object dialogs.
 * Type identity is read from the SEARCH chooser, never duplicated here.
 * No project mutation, maps, networking or storage in this module. */
(function(root){
 const OK_LABEL="OK";
 class ObjectDialogCore{
  static get okLabel(){return OK_LABEL;}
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
  static configureOk(button){
   if(!button)return;
   button.textContent=OK_LABEL;
   button.classList.add("object-dialog-ok");
   button.setAttribute("aria-label","Dialog schließen");
  }
  static configureSurface(panel,header,notes,footer){
   panel.classList.add("object-editor");
   header?.classList.add("object-editor-head");
   notes?.classList.add("object-editor-notes");
   footer?.classList.add("object-editor-actions");
  }
  static mountDeleteSymbol(button,type,doc,icons,categoryId){
   const choice=this.descriptor(type);
   const expanded=button.getAttribute?.("aria-expanded")||"false";
   button.replaceChildren();
   button.classList.add("object-delete-trigger");
   const holder=doc.createElement("span");
   holder.className="object-delete-art";
   const objectIcons=root.Pin2MapObjectTypeIcons||
    (typeof require==="function"?require("./object-type-icons.js"):null);
   const path=root.Pin2MapAreaHierarchy?.iconPath(categoryId,type==="pin"?"other-object":"other-area");
   if(path){
    const symbol=doc.createElement("img");
    holder.classList.add("object-category-art");
    symbol.src=path;symbol.alt="";
    holder.append(symbol);
   }else holder.append(type==="track"?icons.svg("route",doc):objectIcons.element(choice.id,doc,icons));
   button.append(holder);
   button.setAttribute("aria-label",this.objectType(type)+" löschen");
   button.setAttribute("title",this.objectType(type)+" löschen");
   button.setAttribute("aria-haspopup","dialog");
   button.setAttribute("aria-expanded",expanded);
  }
  static makeNotes(doc,{type,onChange,onExpand,icons=root.Pin2MapIcons}){
   const note=doc.createElement("fieldset");note.className="object-editor-notes";
   const legend=doc.createElement("legend");
   legend.className="object-editor-notes-legend";
   const input=doc.createElement("div");
   input.className="object-editor-notes-input note-link-field";
   input.contentEditable="true";input.setAttribute("role","textbox");
   input.setAttribute("aria-multiline","true");input.setAttribute("aria-label","Notizen");
   input.dataset.placeholder="Notiz eingeben …";
   const Editor=root.Pin2MapPinNoteEditor||(typeof require==="function"?require("./pin-note-editor.js"):null);
   const editor=Editor.bindInline(input,doc,onChange);
   const expand=doc.createElement("button");expand.type="button";
   expand.className="object-editor-expand";
   expand.setAttribute("aria-label","Notizeditor vergrößern");
   expand.setAttribute("title","Notizeditor vergrößern");
   expand.append(icons.svg("square-chevron-right",doc));
   if(onExpand)expand.addEventListener("click",onExpand);
   note.append(legend,input,expand);
   this.configureNotes({legend,type});
   return {note,legend,input,expand,editor};
  }
  static configureNotes({legend,type}){
   const labels={pin:"Pin Notizen",area:"Flächen Notizen",lake:"See Notizen",river:"Fluss Notizen"};
   legend.textContent=labels[type]||"Notizen";
  }
  static bindNoteLaunch({textarea,expand,editor,getName,getNote,getNoteLinks=()=>[],closeTransient=()=>{},matchMedia,directTouchFocus=false,tapToExpandOnMobile=false}){
   if(!textarea||!expand||!editor||!getName||!getNote)
    throw new TypeError("Shared note-editor launch ports required");
   const open=desktop=>{
    if(editor.open)return;
    closeTransient();
    editor.show({name:getName(),note:getNote(),noteLinks:getNoteLinks(),desktop});
   };
   const mobile=()=>Boolean(matchMedia?.("(max-width: 700px), (pointer: coarse)")?.matches);
   expand.addEventListener("click",()=>open(tapToExpandOnMobile?!mobile():true));
   if(tapToExpandOnMobile){
    const sync=()=>textarea.setAttribute("contenteditable",String(!mobile()));
    sync();
    textarea.ownerDocument.defaultView?.addEventListener("resize",sync);
    let tap=null;
    textarea.addEventListener("touchstart",event=>{
     const point=event.touches[0];
     tap=mobile()&&event.touches.length===1&&!event.target.closest?.("a")
      ?{x:point.clientX,y:point.clientY,scroll:textarea.scrollTop,time:Date.now()}:null;
    },{passive:true});
    textarea.addEventListener("touchcancel",()=>{tap=null;});
    textarea.addEventListener("touchmove",event=>{
     const point=event.touches[0];
     if(tap&&(event.touches.length!==1||Math.hypot(point.clientX-tap.x,point.clientY-tap.y)>8))tap=null;
    },{passive:true});
    textarea.addEventListener("touchend",event=>{
     const start=tap;
     tap=null;
     const point=event.changedTouches[0];
     if(!start||event.touches.length||!point||textarea.scrollTop!==start.scroll||
       Date.now()-start.time>500||Math.hypot(point.clientX-start.x,point.clientY-start.y)>8)return;
     // WebKit can suppress the click on static text. Open on touch release
     // after excluding scroll gestures and leaving links to their own handler.
     if(event.cancelable)event.preventDefault();
     open(false);
    },{passive:false});
    textarea.addEventListener("click",event=>{
     if(!event.defaultPrevented&&!event.target.closest?.("a")&&mobile())open(false);
    });
    return;
   }
   if(directTouchFocus){
    textarea.addEventListener("touchstart",event=>{
     if(event.target.closest?.("a")||!event.cancelable||!matchMedia?.("(max-width: 700px), (pointer: coarse)")?.matches)return;
     // Avoid focusing the inline field before the iPad opens the external editor.
     event.preventDefault();
     open(false);
    },{passive:false});
   }
   textarea.addEventListener("focus",()=>{
    if(editor.open)return;
    if(matchMedia?.("(max-width: 700px), (pointer: coarse)")?.matches){
     textarea.blur();
     open(false);
    }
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
