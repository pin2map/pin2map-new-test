"use strict";
/* Mobile note editor. DOM-only; the host injects persistence and pin naming. */
(function(root){
  const NOTE_LINKS_CLIPBOARD="application/x-pin2map-note-links";
  class PinNoteEditor{
    constructor({getElement,document:doc,onChange,onClose,inline=false,mobileReadingMode=false}){
      if(typeof getElement!=="function"||!doc||typeof onChange!=="function"||typeof onClose!=="function")
        throw new TypeError("Note editor ports required");
      this.el=getElement;this.document=doc;this.onChange=onChange;this.onClose=onClose;
      this.mobileReadingMode=mobileReadingMode;
      this.open=false;this.selection={start:0,end:0};this.desktop=false;
      this.note="";this.noteLinks=[];
      if(inline)return;
      this.onViewport=()=>this.layoutViewport();
      doc.defaultView?.visualViewport?.addEventListener?.("resize",this.onViewport);
      doc.defaultView?.visualViewport?.addEventListener?.("scroll",this.onViewport);
    }
    static insertAtSelection(value,{start,end},insert){
      const a=Math.max(0,Math.min(value.length,start)),b=Math.max(a,Math.min(value.length,end));
      return {text:value.slice(0,a)+insert+value.slice(b),caret:a+insert.length};
    }
    bind(){
      const doc=this.document;
      const link=this.linkButton=doc.createElement("button");
      link.type="button";link.textContent="Link";link.setAttribute("aria-pressed","false");
      if(root.Pin2MapIcons?.SHAPES?.link)link.prepend(root.Pin2MapIcons.svg("link",doc));
      this.el("pinNoteInsertTime").after(link);
      link.addEventListener("pointerdown",event=>{this.captureSelection();event.preventDefault();});
      link.addEventListener("click",()=>{
        if(this.selection.start!==this.selection.end){
          this.setLinkMode(true);
          this.editLink(this.selection);
        }else this.setLinkMode(!this.linkMode);
      });
      this.bindField();
      this.el("pinNoteInsertDate").addEventListener("pointerdown",()=>this.captureSelection());
      this.el("pinNoteInsertTime").addEventListener("pointerdown",()=>this.captureSelection());
      this.el("pinNoteInsertDate").addEventListener("click",()=>this.insert("date"));
      this.el("pinNoteInsertTime").addEventListener("click",()=>this.insert("time"));
      this.el("pinNoteEditorDone").addEventListener("click",()=>this.close());
      this.modeButton=this.el("pinNoteEditorMode");
      if(this.mobileReadingMode&&this.modeButton){
        this.modeButton.addEventListener("pointerdown",event=>{
          this.captureSelection();event.preventDefault();
        });
        this.modeButton.addEventListener("click",()=>{
          if(this.desktop)return;
          this.captureSelection();
          this.setWriting(this.reading);
        });
      }
      this.document.addEventListener("pointerdown",event=>{
        if(this.open&&!this.el("pinMobileNoteEditor").contains(event.target))this.close();
      });
      this.document.addEventListener("keydown",event=>{
        if(this.open&&!this.linkDialog?.open&&event.key==="Escape"){event.preventDefault();this.close();}
      });
    }
    static bindInline(field,doc,onChange){
      const editor=new PinNoteEditor({
        getElement:()=>field,document:doc,onChange,onClose:()=>{},inline:true
      });
      editor.bindField();
      return editor;
    }
    setContent(note,noteLinks){
      this.note=String(note??"");
      this.noteLinks=noteLinks||[];
      this.selection={start:0,end:0};
      this.render(null);
    }
    bindField(){
      const field=this.el("pinNoteEditorText"),doc=this.document;
      field.addEventListener("input",event=>{if(!event.isComposing)this.readInput();});
      field.addEventListener("compositionend",()=>this.readInput());
      field.addEventListener("keydown",event=>{
        if(event.key!=="Enter"||event.isComposing||field.contentEditable==="false")return;
        event.preventDefault();this.captureSelection();this.insertText("\n");
      });
      field.addEventListener("beforeinput",event=>{
        if(!["insertParagraph","insertLineBreak"].includes(event.inputType)||!event.cancelable)return;
        event.preventDefault();this.captureSelection();this.insertText("\n");
      });
      for(const type of ["copy","cut"]){
        field.addEventListener(type,event=>{
          if(!event.clipboardData)return;
          this.captureSelection();
          const {start,end}=this.selection;
          if(start===end)return;
          const note=this.note.slice(start,end);
          const ranges=root.Pin2MapNoteLinks.normalizeRanges(this.note,this.noteLinks)
            .filter(link=>link.start>=start&&link.end<=end)
            .map(link=>({...link,start:link.start-start,end:link.end-start}));
          event.clipboardData.setData("text/plain",note);
          if(ranges.length)event.clipboardData.setData(NOTE_LINKS_CLIPBOARD,JSON.stringify({note,ranges}));
          event.preventDefault();
          if(type==="cut"&&field.contentEditable!=="false")this.insertText("");
        });
      }
      field.addEventListener("paste",event=>{
        if(!event.clipboardData||field.contentEditable==="false")return;
        event.preventDefault();this.captureSelection();
        const text=event.clipboardData.getData("text/plain");
        let copy;
        try{copy=JSON.parse(event.clipboardData.getData(NOTE_LINKS_CLIPBOARD));}catch{}
        this.insertText(text,copy?.note===text?copy.ranges:[]);
      });
      field.addEventListener("drop",event=>event.preventDefault());
      field.addEventListener("pointerdown",event=>{
        if(event.pointerType==="mouse"&&event.target.closest?.("a")&&this.selection.start===this.selection.end)
          event.preventDefault();
      });
      field.addEventListener("click",event=>{
        const anchor=event.target.closest?.("a");
        if(!anchor||!field.contains(anchor))return;
        event.preventDefault();
        if(this.linkMode)this.editLink({start:Number(anchor.dataset.start),end:Number(anchor.dataset.end),href:anchor.href});
        else doc.defaultView.open(anchor.href,"_blank","noopener,noreferrer");
      });
      field.addEventListener("pointerup",event=>{
        if(event.pointerType==="mouse"&&this.linkMode&&!event.target.closest?.("a")){
          this.captureSelection();
          if(this.selection.start!==this.selection.end)this.editLink(this.selection);
        }
      });
      for(const event of ["keyup","click","select","touchend"])
        field.addEventListener(event,()=>this.captureSelection());
    }
    setLinkMode(active){
      this.linkMode=active;
      this.linkButton.setAttribute("aria-pressed",String(active));
    }
    captureSelection(){
      const field=this.el("pinNoteEditorText");
      const selection=this.document.getSelection?.();
      if(!selection?.rangeCount)return;
      const selected=selection.getRangeAt(0);
      if(!field.contains(selected.commonAncestorContainer))return;
      const prefix=this.document.createRange();
      prefix.selectNodeContents(field);
      prefix.setEnd(selected.startContainer,selected.startOffset);
      const start=prefix.toString().length;
      this.selection={start,end:start+selected.toString().length};
    }
    render(caret=this.note.length){
      const field=this.el("pinNoteEditorText"),doc=this.document;
      const nodes=[];
      let offset=0;
      for(const {start,end,href} of root.Pin2MapNoteLinks.getLinks(this.note,this.noteLinks)){
        nodes.push(doc.createTextNode(this.note.slice(offset,start)));
        const link=doc.createElement("a");
        link.href=href;link.target="_blank";link.rel="noopener noreferrer";
        link.dataset.start=start;link.dataset.end=end;
        link.tabIndex=0;
        link.textContent=this.note.slice(start,end);
        nodes.push(link);offset=end;
      }
      nodes.push(doc.createTextNode(this.note.slice(offset)));
      if(this.note.endsWith("\n")){
        const lineAnchor=doc.createElement("br");
        lineAnchor.setAttribute("data-note-end","");
        nodes.push(lineAnchor);
      }
      field.replaceChildren(...nodes);
      if(caret===null)return;
      this.restoreSelection({start:caret,end:caret});
    }
    restoreSelection({start,end}){
      const field=this.el("pinNoteEditorText"),doc=this.document;
      const selection=doc.getSelection?.();
      if(!selection)return;
      const locate=offset=>{
        const walker=doc.createTreeWalker(field,4);
        let node=walker.nextNode();
        while(node&&offset>node.length){offset-=node.length;node=walker.nextNode();}
        return node?[node,offset]:[field,field.childNodes?.length??0];
      };
      const range=doc.createRange();
      range.setStart(...locate(start));range.setEnd(...locate(end));
      selection.removeAllRanges();selection.addRange(range);
      this.captureSelection();
    }
    setWriting(writing,{focus=true}={}){
      const field=this.el("pinNoteEditorText"),node=this.el("pinMobileNoteEditor");
      const selection={...this.selection},scroll=field.scrollTop;
      this.reading=!writing;
      node.classList.toggle("is-note-reading",this.reading);
      node.classList.toggle("is-note-writing",writing&&!this.desktop&&this.mobileReadingMode);
      field.contentEditable=String(writing);
      field.setAttribute("aria-readonly",String(!writing));
      this.modeButton?.setAttribute("aria-pressed",String(writing));
      if(this.modeButton){
        this.modeButton.textContent=writing?"Fertig":"Ändern";
        this.modeButton.classList.toggle("dialog-confirm",writing);
      }
      if(writing&&focus)field.focus({preventScroll:true});
      if(!writing&&this.document.activeElement===field)field.blur();
      if(focus)this.restoreSelection(selection);
      field.scrollTop=scroll;
    }

    saveEdit(edit,caret){
      this.note=edit.note;this.noteLinks=edit.noteLinks;
      this.render(caret);
      this.onChange(this.note,this.noteLinks);
    }
    readInput(){
      const field=this.el("pinNoteEditorText");
      this.captureSelection();
      const edit={note:this.note,noteLinks:this.noteLinks};
      const value=field.querySelector?.("br:not([data-note-end]),div,p")?field.innerText:field.textContent;
      root.Pin2MapNoteLinks.updateNote(edit,{note:value});
      this.saveEdit(edit,this.selection.end);
    }
    insertText(text,ranges=[]){
      const {start,end}=this.selection;
      const value=String(text).replace(/\r\n?/g,"\n");
      const links=root.Pin2MapNoteLinks;
      const edit=links.replaceText(this.note,this.noteLinks,{start,end,text:value});
      if(value===text&&ranges?.length){
        const pasted=links.normalizeRanges(value,ranges).map(link=>({
          ...link,start:link.start+start,end:link.end+start
        }));
        edit.noteLinks=links.normalizeRanges(edit.note,[...pasted,...edit.noteLinks.filter(link=>
          !pasted.some(added=>link.end>added.start&&link.start<added.end))]);
      }
      this.saveEdit(edit,start+value.length);
    }
    editLink({start,end,href=""}){
      if(this.linkDialog?.open||start===end)return;
      const doc=this.document;
      const dialog=this.linkDialog=doc.createElement("dialog");
      dialog.className="note-link-dialog";
      const form=doc.createElement("form");
      const controls={};
      for(const [key,title,value] of [["label","Anzeigetext",this.note.slice(start,end)],["href","Internetadresse",href]]){
        const label=doc.createElement("label");
        label.textContent=title;
        const input=controls[key]=doc.createElement("input");
        input.value=value;input.required=true;
        input.addEventListener("input",()=>input.setCustomValidity(""));
        label.append(input);form.append(label);
      }
      const target=()=>{
        const url=root.Pin2MapNoteLinks.normalizeHref(controls.href.value);
        controls.href.setCustomValidity(url?"":"Bitte eine gültige Internetadresse eingeben.");
        if(!url)controls.href.reportValidity();
        return url;
      };
      const save=(url,label)=>{
        dialog.close();
        this.el("pinNoteEditorText").focus();
        this.saveEdit(root.Pin2MapNoteLinks.setLink(this.note,this.noteLinks,{start,end,label,href:url}),start+label.length);
      };
      const addButton=(title,callback)=>{
        const button=doc.createElement("button");
        button.type=callback?"button":"submit";button.textContent=title;
        if(callback)button.addEventListener("click",callback);
        form.append(button);
      };
      addButton("URL öffnen",()=>{const url=target();if(url)doc.defaultView.open(url,"_blank","noopener,noreferrer");});
      if(href)addButton("Verknüpfung entfernen",()=>save(null,this.note.slice(start,end)));
      addButton("Abbrechen",()=>dialog.close());
      addButton("OK");
      form.addEventListener("submit",event=>{
        event.preventDefault();
        const label=controls.label.value;
        if(!label.trim()){
          controls.label.setCustomValidity("Bitte einen Anzeigetext eingeben.");
          controls.label.reportValidity();return;
        }
        const url=target();
        if(url)save(url,label);
      });
      dialog.addEventListener("close",()=>dialog.remove(),{once:true});
      dialog.append(form);this.el("pinMobileNoteEditor").append(dialog);
      controls.href.autofocus=true;dialog.showModal();controls.href.focus();
    }
    insert(kind){
      const now=new Date();
      const insert=kind==="date"
        ?now.toLocaleDateString("de-DE",{day:"2-digit",month:"2-digit",year:"numeric"})
        :now.toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit"});
      this.el("pinNoteEditorText").focus();
      this.insertText(insert+" - ");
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
      const keyboard=win.innerHeight-vv.height>90;
      node.classList.toggle("is-keyboard-visible",keyboard);
      node.classList.toggle("is-tablet-keyboard",keyboard&&vv.width>=700);
      node.style.top=(vv.offsetTop||0)+"px";
      node.style.height=vv.height+"px";
      node.style.bottom="auto";
      node.style.left=(vv.offsetLeft||0)+"px";
      node.style.width=vv.width+"px";
    }
    show({name="",fallbackTitle="Pin Notizen",note="",noteLinks=[],desktop=false}={}){
      const field=this.el("pinNoteEditorText");
      this.el("pinNoteEditorTitle").textContent=String(name).trim()||fallbackTitle;
      this.note=String(note);this.noteLinks=noteLinks;
      this.setLinkMode(false);
      const editor=this.el("pinMobileNoteEditor");
      this.desktop=Boolean(desktop);
      if(this.modeButton){
        const header=editor.querySelector(".pin-note-editor-header");
        const actions=editor.querySelector(".pin-note-editor-actions");
        const done=this.el("pinNoteEditorDone");
        if(this.desktop){header.append(this.modeButton);actions.append(done);}
        else{header.append(done);actions.append(this.modeButton);}
      }
      if(this.modeButton)this.modeButton.hidden=this.desktop;
      this.el("pinNoteEditorDone").textContent=this.desktop?"Fertig":"Schließen";
      editor.classList.toggle("is-desktop",this.desktop);
      editor.classList.remove("hidden");
      this.document.body.classList.add("pin-note-editor-open");
      this.open=true;
      this.layoutViewport();
      const writing=this.desktop||!this.mobileReadingMode||!this.note.trim().length;
      this.selection={start:this.note.length,end:this.note.length};
      this.render(null);
      field.scrollTop=0;
      this.setWriting(writing,{focus:writing});
    }
    close(){
      if(!this.open)return;
      this.captureSelection();
      this.linkDialog?.close();
      this.setLinkMode(false);
      this.open=false;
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
