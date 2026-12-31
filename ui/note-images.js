"use strict";
(function(root){
  const flights=new Map(),queue=[];
  let busy=0;
  function enqueue(operation){
    return new Promise(resolve=>{
      queue.push(async()=>{
        busy++;
        try{resolve(await operation());}catch{resolve(null);}
        finally{busy--;queue.shift()?.();}
      });
      if(busy<3)queue.shift()();
    });
  }
  function message(controller,data){
    if(!controller)return Promise.resolve(null);
    return new Promise(resolve=>{
      const channel=new MessageChannel();
      const done=value=>{clearTimeout(timer);channel.port1.close();resolve(value);};
      const timer=setTimeout(()=>done(null),20000);
      channel.port1.onmessage=event=>done(event.data);
      try{controller.postMessage(data,[channel.port2]);}catch{done(null);}
    });
  }
  async function decode(src){
    const image=new Image();
    image.referrerPolicy="no-referrer";
    image.src=src;
    let timer;
    try{
      await Promise.race([image.decode(),new Promise((_,reject)=>{timer=setTimeout(reject,20000);})]);
      return image.naturalWidth&&image.naturalHeight?{
        src,width:image.naturalWidth,height:image.naturalHeight
      }:null;
    }catch{return null;}
    finally{clearTimeout(timer);}
  }
  async function load(url,refresh){
    const service=navigator.serviceWorker;
    if(service&&!service.controller&&!refresh){
      await new Promise(resolve=>{
        const done=()=>{clearTimeout(timer);service.removeEventListener("controllerchange",done);resolve();};
        const timer=setTimeout(done,1500);
        service.addEventListener("controllerchange",done);
        if(service.controller)done();
      });
    }
    const controller=service?.controller;
    if(!controller){
      const decoded=refresh?null:await decode(url);
      return decoded?{...decoded,direct:true}:null;
    }
    let entry=await message(controller,{type:"NOTE_IMAGE_LOAD",url,refresh});
    for(let n=0;entry?.retry&&n<3;n++){
      await new Promise(resolve=>setTimeout(resolve,200));
      entry=await message(controller,{type:"NOTE_IMAGE_LOAD",url,refresh});
    }
    if(!entry?.src)return null;
    const decoded=await decode(entry.src);
    if(!decoded){
      if(entry.pending)void message(controller,{type:"NOTE_IMAGE_REJECT",src:entry.src});
      return null;
    }
    // Persist only after the actual browser verified the image resource.
    void message(controller,{type:"NOTE_IMAGE_USED",src:entry.src});
    return {...decoded,stale:entry.stale};
  }
  function sharedLoad(url,refresh=false){
    const key=(refresh?"refresh:":"display:")+url;
    if(!flights.has(key))flights.set(key,enqueue(()=>load(url,refresh)).finally(()=>flights.delete(key)));
    return flights.get(key);
  }
  // Bound once per object surface, entirely outside the editable document.
  const slots=root.Pin2MapNoteImageSlots;
  class NoteImages{
    constructor({editor,textarea,getObject,saveImages,closeTransient}){
      this.editor=editor;
      this.getObject=getObject;
      this.saveImages=saveImages;
      this.doc=textarea.ownerDocument;
      this.compact=textarea;
      const makeRow=mini=>{
        const row=this.doc.createElement("div");
        row.className=mini?"note-image-strip":"note-image-indicators";
        row.setAttribute("role","group");
        row.setAttribute("aria-label","Bilder der Notiz");
        for(let i=0;i<3;i++){
          const button=this.doc.createElement("button");
          button.className=mini?"note-image-thumbnail":"note-image-status";
          button.type="button";
          if(!mini)button.append(this.doc.createElement("span"));
          button.setAttribute("aria-haspopup","dialog");
          button.addEventListener("pointerdown",e=>{
            if(mini)this.focusBefore=this.doc.activeElement;
            e.stopPropagation();
          });
          button.addEventListener("mousedown",e=>e.preventDefault());
          button.addEventListener("click",event=>{
            event.stopPropagation();
            if(!this.getObject())return;
            closeTransient();
            const field=mini?editor.el("pinNoteEditorText"):textarea;
            const focus=event.detail&&this.focusBefore===field?field:button;
            this.focusBefore=null;
            root.Pin2MapNoteImageViewer.open(this,i,field,focus);
          });
          row.append(button);
        }
        return row;
      };
      this.strip=makeRow(true);
      this.status=makeRow(false);
      textarea.closest("fieldset").append(this.status);
      editor.el("pinNoteEditorText").before(this.strip);
      this.refresh();
    }
    get rows(){return slots.slots(this.getObject());}
    refresh(){
      for(let i=0;i<3;i++)this.render(i);
    }
    render(i,loaded){
      const row=this.rows[i],full=Boolean(row?.href);
      const label="Bildplatz "+(i+1)+", "+(full?"belegt":"leer")+(row?.label?", "+row.label:"");
      const button=this.status.children[i],thumb=this.strip.children[i];
      for(const node of [button,thumb]){
        node.setAttribute("aria-label",label);
        node.classList.toggle("is-filled",full);
        node.title=label;
      }
      if(!this.editor.open)return;
      thumb.replaceChildren();
      if(!full){thumb.release?.();delete thumb.dataset.imageState;thumb.append(root.Pin2MapIcons.svg("image-plus",this.doc));}
      else this.display(thumb,row,loaded);
    }
    hide(){
      for(const node of this.strip.children){
        node.release?.();
        node.replaceChildren();
      }
    }
    // A view owns only its current image and cancels stale completion callbacks.
    display(node,row,loaded,{onLoad,onError}={}){
      node.release?.();
      let active=true;
      const ready=()=>{if(active)void sharedLoad(row.href);};
      const retry=()=>{if(active)this.display(node,row,null,{onLoad,onError});};
      node.release=()=>{
        active=false;
        root.removeEventListener("online",retry);
        navigator.serviceWorker?.removeEventListener("controllerchange",ready);
        node.decoded=null;
      };
      node.replaceChildren();
      node.dataset.imageState="loading";
      const draw=result=>{
        if(!active)return;
        if(!result){
          node.dataset.imageState="error";
          onError?.(retry);
          root.addEventListener("online",retry,{once:true});
          return;
        }
        node.decoded=result;
        const image=this.doc.createElement("img");
        image.draggable=false;
        image.alt=row.label||"Notizbild";
        image.referrerPolicy="no-referrer";
        image.onload=()=>{if(active&&node.contains(image))onLoad?.(image);};
        image.onerror=()=>{if(active&&node.contains(image)){image.remove();draw(null);}};
        image.src=result.src;
        node.replaceChildren(image);
        node.dataset.imageState="ready";
        if(result.direct){
          if(navigator.serviceWorker?.controller)ready();
          else navigator.serviceWorker?.addEventListener("controllerchange",ready,{once:true});
        }
      };
      // Even if a damaged local snapshot bypassed file validation, never
      // request it or offer it as a navigable external link.
      if(!row.href||root.Pin2MapNoteImageUrl(row.href)!==row.href){
        node.dataset.imageState="error";
        onError?.(null);
        return;
      }
      if(loaded){draw(loaded);return;}
      sharedLoad(row.href).then(async result=>{
        if(!active)return;
        draw(result);
        if(result?.stale){
          const fresh=await sharedLoad(row.href,true);
          if(fresh)draw(fresh);
        }
      });
    }
    async prepare(href,label,previous){
      const value=slots.reference(href,label);
      const loaded=previous?.href===value.href?null:await sharedLoad(value.href);
      if(!loaded&&previous?.href!==value.href)
        throw Error("Bild konnte nicht geladen werden. Adresse und Verbindung prüfen.");
      return {value,loaded};
    }
    commit(id,index,previous,value,loaded){
      const item=this.getObject();
      if(!item||item.id!==id||this.rows[index]!==previous)
        throw Error("Bildplatz wurde geändert. Bitte erneut öffnen.");
      const next=slots.change(item,index,value,new Date().toISOString());
      if(next!==this.rows){
        this.saveImages(next);
        this.render(index,loaded);
      }
    }
  }
  root.Pin2MapNoteImages=NoteImages;
})(window);
