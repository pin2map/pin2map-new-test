"use strict";
/* Mobile note editor. DOM-only; the host injects persistence and pin naming. */
(function(root){
  class PinNoteEditor{
    constructor({getElement,document:doc,onChange,onClose}){
      if(typeof getElement!=="function"||!doc||typeof onChange!=="function"||typeof onClose!=="function")
        throw new TypeError("Note editor ports required");
      this.el=getElement;this.document=doc;this.onChange=onChange;this.onClose=onClose;
      this.open=false;this.selection={start:0,end:0};this.desktop=false;
      this.onViewport=()=>{
        this.layoutViewport();
        if(!this.open||this.desktop||this.viewportFrame)return;
        this.viewportFrame=doc.defaultView.requestAnimationFrame(()=>{
          this.viewportFrame=0;
          this.layoutViewport();
        });
      };
      doc.defaultView?.addEventListener?.("resize",this.onViewport);
      doc.defaultView?.visualViewport?.addEventListener?.("resize",this.onViewport);
      doc.defaultView?.visualViewport?.addEventListener?.("scroll",this.onViewport);
    }
    static insertAtSelection(value,{start,end},insert){
      const a=Math.max(0,Math.min(value.length,start)),b=Math.max(a,Math.min(value.length,end));
      return {text:value.slice(0,a)+insert+value.slice(b),caret:a+insert.length};
    }
    bind(){
      const field=this.el("pinNoteEditorText");
      field.addEventListener("input",()=>this.onChange(field.value));
      for(const event of ["keyup","click","select","touchend"])
        field.addEventListener(event,()=>this.captureSelection());
      this.el("pinNoteInsertDate").addEventListener("pointerdown",()=>this.captureSelection());
      this.el("pinNoteInsertTime").addEventListener("pointerdown",()=>this.captureSelection());
      this.el("pinNoteInsertDate").addEventListener("click",()=>this.insert("date"));
      this.el("pinNoteInsertTime").addEventListener("click",()=>this.insert("time"));
      this.el("pinNoteEditorDone").addEventListener("click",()=>this.close());
      this.document.addEventListener("keydown",event=>{
        if(this.open&&event.key==="Escape"){event.preventDefault();this.close();}
      });
    }
    captureSelection(){
      const field=this.el("pinNoteEditorText");
      if(Number.isInteger(field.selectionStart)&&Number.isInteger(field.selectionEnd))
        this.selection={start:field.selectionStart,end:field.selectionEnd};
    }
    insert(kind){
      const now=new Date();
      const insert=kind==="date"
        ?now.toLocaleDateString("de-DE",{day:"2-digit",month:"2-digit",year:"numeric"})
        :now.toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit"});
      const field=this.el("pinNoteEditorText");
      const result=PinNoteEditor.insertAtSelection(field.value,this.selection,insert+" - ");
      field.value=result.text;
      field.focus({preventScroll:true});
      field.setSelectionRange(result.caret,result.caret);
      this.selection={start:result.caret,end:result.caret};
      this.onChange(result.text);
    }
    layoutViewport(){
      if(!this.open)return;
      const node=this.el("pinMobileNoteEditor");
      if(this.desktop)return;
      const win=this.document.defaultView;
      const vv=win?.visualViewport;
      if(!vv)return;
      // iOS changes the visual viewport when the software keyboard opens.
      // Match its *visible* top and bottom, with no extra home-area padding.
      const keyboard=Math.max(win.innerHeight,this.document.documentElement.clientHeight)-vv.height>90;
      node.classList.toggle("is-keyboard-visible",keyboard);
      node.classList.toggle("is-tablet-keyboard",keyboard&&vv.width>=700);
      node.style.top=(vv.offsetTop||0)+"px";
      node.style.height=vv.height+"px";
      node.style.bottom="auto";
      node.style.left=(vv.offsetLeft||0)+"px";
      node.style.width=vv.width+"px";
    }
    show({name="",note="",desktop=false}={}){
      const field=this.el("pinNoteEditorText");
      this.el("pinNoteEditorTitle").textContent=String(name).trim()||"Pin Notizen";
      field.value=String(note);
      const editor=this.el("pinMobileNoteEditor");
      this.desktop=Boolean(desktop);
      editor.classList.toggle("is-desktop",this.desktop);
      editor.classList.remove("hidden");
      this.document.body.classList.add("pin-note-editor-open");
      this.open=true;
      this.layoutViewport();
      this.selection={start:field.value.length,end:field.value.length};
      field.focus({preventScroll:true});
      field.setSelectionRange(this.selection.start,this.selection.end);
      this.onViewport();
    }
    close(){
      if(!this.open)return;
      this.captureSelection();
      this.onChange(this.el("pinNoteEditorText").value);
      this.open=false;
      this.el("pinNoteEditorText").blur();
      const node=this.el("pinMobileNoteEditor");
      node.classList.add("hidden");
      node.style.top="";node.style.height="";node.style.bottom="";
      node.style.left="";node.style.width="";
      node.classList.remove("is-desktop","is-keyboard-visible","is-tablet-keyboard");
      this.document.body.classList.remove("pin-note-editor-open");
      this.onClose();
    }
  }
  root.Pin2MapPinNoteEditor=PinNoteEditor;
  if(typeof module!=="undefined"&&module.exports)module.exports=PinNoteEditor;
})(typeof window!=="undefined"?window:globalThis);
