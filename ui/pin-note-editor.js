"use strict";
/* Common object-note surface. The host supplies object identity and persistence. */
(function(root){
  const markdown=root.Pin2MapNoteMarkdown||require("../domain/note-markdown.js");
  const actions=[
    ["heading","heading","Überschrift"],["strong","bold","Fett"],["em","italic","Kursiv"],
    ["bullet_list","list","Aufzählung"],["ordered_list","list-ordered","Nummerierung"],
    ["link","link","Hyperlink"],["horizontal_rule","minus","Horizontale Linie"],["code","code","Inline-Code"]
  ];
  class PinNoteEditor{
    constructor({getElement,document:doc,onChange,onClose,inline=false,icons=root.Pin2MapIcons}){
      if(typeof getElement!=="function"||!doc||typeof onChange!=="function"||typeof onClose!=="function")
        throw new TypeError("Note editor ports required");
      this.el=getElement;this.document=doc;this.onChange=onChange;this.onClose=onClose;
      this.inline=inline;this.icons=icons;
      this.open=false;this.desktop=false;this.note="";this.noteLinks=[];
      if(inline)return;
      const vv=doc.defaultView?.visualViewport;
      for(const type of ["resize","scroll"])vv?.addEventListener(type,()=>this.layoutViewport());
    }
    static bindInline(field,doc,onChange){
      return new PinNoteEditor({getElement:()=>field,document:doc,onChange,onClose:()=>{},inline:true});
    }
    makeSurface(){
      if(this.surface)return this.surface;
      const field=this.el("pinNoteEditorText");
      const Editor=root.Pin2MapNoteRichText||require("./note-rich-text.js");
      const mobile=this.document.defaultView?.matchMedia?.("(max-width: 700px), (pointer: coarse)");
      const surface=new Editor(field,{
        editable:()=>!this.inline||!mobile?.matches,
        onChange:(note,noteLinks)=>{
          this.note=note;this.noteLinks=noteLinks;
          this.onChange(note,noteLinks);
        },
        onSelection:()=>this.refreshToolbar(),
        onLinkEdit:this.inline?null:range=>this.editLink(range)
      });
      if(this.inline)mobile?.addEventListener?.("change",()=>surface.view.setProps({editable:()=>!mobile.matches}));
      this.surface=surface;
      return surface;
    }
    setContent(note,noteLinks=[]){
      const value=String(note??"");
      if(this.surface&&value===this.note&&JSON.stringify(noteLinks)===JSON.stringify(this.noteLinks))return;
      this.note=value;this.noteLinks=noteLinks;
      this.makeSurface().setContent(value,noteLinks);
    }
    bind(){
      const doc=this.document,editor=this.el("pinMobileNoteEditor");
      const toolbar=doc.createElement("div");
      toolbar.className="note-format-toolbar";
      toolbar.setAttribute("role","group");
      toolbar.setAttribute("aria-label","Notiz formatieren");
      this.buttons=actions.map(([kind,icon,label])=>{
        const button=doc.createElement("button");
        button.type="button";
        button.dataset.format=kind;
        button.setAttribute("aria-label",label);button.title=label;
        button.append(this.icons.svg(icon,doc));
        button.addEventListener("pointerdown",event=>event.preventDefault());
        button.addEventListener("click",()=>{
          if(kind==="link")this.editLink(this.surface.selectedLink());
          else this.surface.format(kind);
          this.refreshToolbar();
        });
        toolbar.append(button);
        return {kind,button};
      });
      editor.append(toolbar);
      const date=this.el("pinNoteInsertDate");
      date.addEventListener("pointerdown",event=>event.preventDefault());
      date.addEventListener("click",()=>this.insertDate());
      this.el("pinNoteEditorDone").addEventListener("click",()=>this.close());
      doc.addEventListener("pointerdown",event=>{
        if(this.open&&!editor.contains(event.target))this.close();
      });
      doc.addEventListener("keydown",event=>{
        if(this.open&&!this.linkDialog?.open&&event.key==="Escape"){event.preventDefault();this.close();}
      });
    }
    refreshToolbar(){
      if(!this.surface)return;
      for(const {kind,button} of this.buttons||[]){
        if(kind!=="horizontal_rule")button.setAttribute("aria-pressed",String(this.surface.active(kind)));
      }
    }
    editLink(range){
      if(this.linkDialog?.open)return;
      const doc=this.document;
      const dialog=this.linkDialog=doc.createElement("dialog");
      dialog.className="note-link-dialog";
      dialog.setAttribute("aria-label","Hyperlink");
      const form=doc.createElement("form");
      const controls={};
      for(const [key,title,value] of [["label","Anzeigetext",range.label],["href","Internetadresse",range.href||""]]){
        const label=doc.createElement("label");
        label.textContent=title;
        const input=controls[key]=doc.createElement("input");
        input.value=value;input.required=true;
        input.addEventListener("input",()=>input.setCustomValidity(""));
        label.append(input);form.append(label);
      }
      controls.href.setAttribute("inputmode","url");
      const save=(label,href)=>{dialog.close();this.surface.applyLink(range,label,href);};
      const footer=doc.createElement("footer");
      footer.className="note-link-dialog-actions";
      const add=(title,callback)=>{
        const button=doc.createElement("button");
        button.type=callback?"button":"submit";button.textContent=title;
        button.className=callback?"dialog-button":"dialog-confirm";
        if(callback)button.addEventListener("click",callback);
        footer.append(button);
      };
      if(range.href)add("Verknüpfung entfernen",()=>save(range.label,null));
      add("OK");
      add("Abbrechen",()=>dialog.close());
      form.append(footer);
      form.addEventListener("submit",event=>{
        event.preventDefault();
        const label=controls.label.value;
        if(!label.trim()){
          controls.label.setCustomValidity("Bitte einen Anzeigetext eingeben.");
          controls.label.reportValidity();return;
        }
        const href=markdown.linkValue(controls.href.value);
        if(!href){
          controls.href.setCustomValidity("Bitte eine gültige Internetadresse eingeben.");
          controls.href.reportValidity();return;
        }
        save(label,href);
      });
      const hitBackdrop=event=>{
        if(event.target!==dialog)return false;
        const box=dialog.getBoundingClientRect();
        return event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom;
      };
      let pressedBackdrop=false;
      dialog.addEventListener("pointerdown",event=>{pressedBackdrop=hitBackdrop(event);});
      dialog.addEventListener("pointercancel",()=>{pressedBackdrop=false;});
      dialog.addEventListener("click",event=>{
        // The touch that opened the dialog may end with a click on its backdrop.
        if(pressedBackdrop&&hitBackdrop(event))dialog.close();
        pressedBackdrop=false;
      });
      dialog.addEventListener("close",()=>{dialog.remove();this.linkDialog=null;},{once:true});
      dialog.append(form);this.el("pinMobileNoteEditor").append(dialog);
      controls.href.autofocus=true;dialog.showModal();
    }
    insertDate(){
      const value=new Date().toLocaleDateString("de-DE",{day:"2-digit",month:"2-digit",year:"numeric"});
      this.surface.insertText(value+" - ");
    }
    layoutViewport(){
      if(!this.open||this.desktop)return;
      const node=this.el("pinMobileNoteEditor"),win=this.document.defaultView;
      const vv=win?.visualViewport;
      if(!vv)return;
      const keyboard=win.innerHeight-vv.height>90;
      node.classList.toggle("is-keyboard-visible",keyboard);
      node.classList.toggle("is-tablet-keyboard",keyboard&&vv.width>=700);
      node.classList.toggle("is-short-keyboard",keyboard&&vv.height<240);
      if(this.viewportHeight!==vv.height){
        this.viewportHeight=vv.height;
        if(keyboard&&this.document.activeElement===this.el("pinNoteEditorText"))
          win.requestAnimationFrame(()=>{if(this.open)this.surface?.keepCaretVisible();});
      }
      node.style.top=(vv.offsetTop||0)+"px";node.style.height=vv.height+"px";node.style.bottom="auto";
      node.style.left=(vv.offsetLeft||0)+"px";node.style.width=vv.width+"px";
    }
    show({name="",fallbackTitle="Pin Notizen",note="",noteLinks=[],desktop=false}={}){
      this.el("pinNoteEditorTitle").textContent=String(name).trim()||fallbackTitle;
      const editor=this.el("pinMobileNoteEditor");
      this.desktop=Boolean(desktop);
      editor.classList.toggle("is-desktop",this.desktop);
      editor.classList.remove("hidden");
      this.document.body.classList.add("pin-note-editor-open");
      this.open=true;
      this.makeSurface().setContent(note,noteLinks);
      this.note=note;this.noteLinks=noteLinks;
      this.el("pinNoteEditorText").scrollTop=0;
      this.layoutViewport();
      this.refreshToolbar();
    }
    close(){
      if(!this.open)return;
      this.linkDialog?.close();
      this.open=false;
      this.el("pinNoteEditorText").blur();
      const node=this.el("pinMobileNoteEditor");
      node.classList.add("hidden");
      node.style.top="";node.style.height="";node.style.bottom="";node.style.left="";node.style.width="";
      node.classList.remove("is-desktop","is-keyboard-visible","is-tablet-keyboard","is-short-keyboard");
      this.document.body.classList.remove("pin-note-editor-open");
      this.onClose();
    }
  }
  root.Pin2MapPinNoteEditor=PinNoteEditor;
  if(typeof module!=="undefined"&&module.exports)module.exports=PinNoteEditor;
})(typeof window!=="undefined"?window:globalThis);
