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
      if(!inline)this.viewport=root.Pin2MapDialogViewport?.for(doc);
    }
    static bindInline(field,doc){
      return new PinNoteEditor({getElement:()=>field,document:doc,onChange:()=>{},onClose:()=>{},inline:true});
    }
    makeSurface(){
      if(this.surface)return this.surface;
      const field=this.el("pinNoteEditorText");
      const Editor=root.Pin2MapNoteRichText||require("./note-rich-text.js");
      const surface=new Editor(field,{
        editable:()=>!this.inline,
        dateShortcuts:!this.inline,
        onChange:(note,noteLinks)=>{
          this.note=note;this.noteLinks=noteLinks;
          this.onChange(note,noteLinks);
        },
        onSelection:()=>this.refreshToolbar(),
        onLinkEdit:this.inline?null:range=>this.editLink(range)
      });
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
        root.Pin2MapObjectDialogCore.roundAction(button,icon,label,"neutral",this.icons);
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
      const close=this.el("pinNoteEditorDone");
      const undo=this.undoButton=doc.createElement("button");
      undo.type="button";undo.disabled=true;
      root.Pin2MapObjectDialogCore.roundAction(undo,"undo-2","Rückgängig","neutral",this.icons);
      close.parentNode.insertBefore(undo,close);
      const keepFocus=event=>event.preventDefault();
      undo.addEventListener("pointerdown",keepFocus);
      // WebKit can still emit a focus-changing compatibility mousedown after a tap.
      undo.addEventListener("mousedown",keepFocus);
      undo.addEventListener("click",()=>this.surface.undo());
      root.Pin2MapObjectDialogCore.roundAction(close,"check","Speichern und schließen","confirm",this.icons);
      close.addEventListener("click",()=>this.close());
      doc.addEventListener("pointerdown",event=>{
        if(this.open&&!editor.contains(event.target)&&!event.target.closest?.(".note-image-viewer"))this.close();
      });
      doc.addEventListener("keydown",event=>{
        if(this.open&&!this.linkDialog?.open&&event.key==="Escape"&&!doc.querySelector?.(".note-image-viewer[open]")){event.preventDefault();this.close();}
      });
    }
    refreshToolbar(){
      if(!this.surface)return;
      if(this.undoButton)this.undoButton.disabled=!this.surface.canUndo();
      for(const {kind,button} of this.buttons||[]){
        if(kind!=="horizontal_rule")button.setAttribute("aria-pressed",String(this.surface.active(kind)));
      }
    }
    editLink(range,image=null){
      if(this.linkDialog?.open)return;
      const doc=this.document;
      const dialog=this.linkDialog=doc.createElement("dialog");
      dialog.className="note-link-dialog";
      const titleText=image?(range.href?"Bildadresse bearbeiten":"Bild hinzufügen"):range.href?"Hyperlink bearbeiten":"Hyperlink anlegen";
      dialog.setAttribute("aria-label",titleText);
      const header=doc.createElement("header"),title=doc.createElement("h2");
      title.textContent=titleText;
      const round=(icon,label,role,type="button")=>{
        const button=doc.createElement("button");
        button.type=type;
        return root.Pin2MapObjectDialogCore.roundAction(button,icon,label,role,this.icons);
      };
      const cancel=round("x","Schließen","neutral");
      cancel.addEventListener("click",()=>dialog.close());
      header.append(title,cancel);
      const form=doc.createElement("form");
      const controls={};
      for(const [key,title,value] of [["label","Anzeigetext",range.label],["href","Internetadresse",range.href||""]]){
        const label=doc.createElement("fieldset"),legend=doc.createElement("legend");
        label.className="focus-field";
        legend.textContent=title;
        const input=controls[key]=doc.createElement("input");
        input.value=value||"";input.required=!image||key==="href";
        if(image)input.maxLength=key==="href"?8192:512;
        input.setAttribute("aria-label",title);
        input.addEventListener("input",()=>input.setCustomValidity(""));
        label.append(legend,input);form.append(label);
      }
      controls.href.setAttribute("inputmode","url");
      const errorText=image?doc.createElement("div"):null;
      if(errorText){
        errorText.setAttribute("role","alert");
        errorText.hidden=true;
        form.append(errorText);
        form.addEventListener("input",()=>{errorText.hidden=true;});
      }
      const save=(label,href)=>{dialog.close();this.surface.applyLink(range,label,href);};
      const footer=doc.createElement("footer");
      footer.className="note-link-dialog-actions";
      if(!image&&range.href){
        const remove=round("unlink","Verknüpfung entfernen","destructive");
        remove.addEventListener("click",()=>save(range.label,null));
        footer.append(remove);
      }
      footer.append(round("check","Bestätigen","confirm","submit"));
      form.append(footer);
      form.addEventListener("submit",async event=>{
        event.preventDefault();
        const label=controls.label.value;
        if(image){
          const submit=footer.querySelector('[type="submit"]');
          if(submit.disabled)return;
          submit.disabled=true;
          controls.label.readOnly=controls.href.readOnly=true;
          try{
            const data=await this.gallery.prepare(controls.href.value,label,range);
            if(!dialog.open)return;
            image.save(data);
            dialog.close();
          }catch(error){
            if(dialog.open){
              controls.href.readOnly=controls.label.readOnly=false;
              errorText.textContent=error.message;
              errorText.hidden=false;
              controls.href.focus();
              submit.disabled=false;
            }
          }
          return;
        }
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
      dialog.addEventListener("close",()=>{
        dialog.remove();
        if(this.linkDialog===dialog)this.linkDialog=null;
        if(image?.viewer.open)image.returnFocus().focus({preventScroll:true});
      },{once:true});
      dialog.append(header,form);
      if(image){
        dialog.addEventListener("keydown",event=>event.stopPropagation());
        image.viewer.append(dialog);
      }else this.el("pinMobileNoteEditor").append(dialog);
      controls.href.autofocus=true;dialog.showModal();
    }
    layoutViewport(bounds){
      const node=this.el("pinMobileNoteEditor"),win=this.document.defaultView;
      const {top,left,width,height,reduced}=bounds;
      if(this.desktop){
        node.classList.toggle("is-viewport-constrained",reduced);
        return;
      }
      const keyboard=reduced;
      node.classList.toggle("is-keyboard-visible",keyboard);
      node.classList.toggle("is-tablet-keyboard",keyboard&&width>=700);
      node.classList.toggle("is-short-keyboard",keyboard&&height<240);
      if(this.viewportHeight!==height){
        this.viewportHeight=height;
        if(keyboard&&this.document.activeElement===this.el("pinNoteEditorText"))
          win.requestAnimationFrame(()=>{if(this.open)this.surface?.keepCaretVisible();});
      }
      node.style.top=top+"px";node.style.height=height+"px";node.style.bottom="auto";
      node.style.left=left+"px";node.style.width=width+"px";
    }
    show({name="",fallbackTitle="Pin Notizen",note="",noteLinks=[],desktop=false,returnFocus=null}={}){
      this.returnFocus=returnFocus;
      const title=this.el("pinNoteEditorTitle");
      title.textContent=String(name).trim()||fallbackTitle;
      const editor=this.el("pinMobileNoteEditor");
      this.desktop=Boolean(desktop);
      editor.classList.toggle("is-desktop",this.desktop);
      editor.classList.remove("hidden");
      this.document.body.classList.add("pin-note-editor-open");
      this.open=true;
      this.gallery?.refresh();
      this.makeSurface().setContent(note,noteLinks);
      this.note=note;this.noteLinks=noteLinks;
      this.el("pinNoteEditorText").scrollTop=0;
      this.finishViewport=this.viewport?.watch(bounds=>this.layoutViewport(bounds));
      this.refreshToolbar();
      if(this.surface.isEmpty())this.surface.focus();
      else{
        title.tabIndex=-1;
        title.focus?.({preventScroll:true});
      }
    }
    close(){
      if(!this.open)return;
      this.linkDialog?.close();
      this.open=false;
      this.gallery?.hide();
      this.finishViewport?.();this.finishViewport=null;
      this.viewportHeight=null;
      this.el("pinNoteEditorText").blur();
      const node=this.el("pinMobileNoteEditor");
      node.classList.add("hidden");
      node.style.top="";node.style.height="";node.style.bottom="";node.style.left="";node.style.width="";
      node.classList.remove("is-desktop","is-viewport-constrained","is-keyboard-visible","is-tablet-keyboard","is-short-keyboard");
      this.document.body.classList.remove("pin-note-editor-open");
      this.onClose();
      this.returnFocus?.focus({preventScroll:true});
      this.returnFocus=null;
    }
  }
  root.Pin2MapPinNoteEditor=PinNoteEditor;
  if(typeof module!=="undefined"&&module.exports)module.exports=PinNoteEditor;
})(typeof window!=="undefined"?window:globalThis);
